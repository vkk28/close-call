import { DatabaseSync } from 'node:sqlite';
import type { DbClient, SqlParam } from '../platform/db';
import { getAllMigrations, markMigratedForTest, seedDefaults } from '../platform/migrations';

/**
 * Translates our Forge SQL (MySQL/TiDB) DDL and DML subset to SQLite for fast,
 * realistic in-memory integration testing with node:sqlite.
 */
function translateMysqlDdlToSqlite(ddl: string): string {
  // Strip inline INDEX / UNIQUE KEY definitions from CREATE TABLE (convert UNIQUE KEY to UNIQUE(...))
  const lines = ddl.split('\n');
  const out: string[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^INDEX\s+/i.test(trimmed)) {
      continue;
    }
    if (/^UNIQUE\s+KEY\s+\w+\s*\(/i.test(trimmed)) {
      out.push(rawLine.replace(/UNIQUE\s+KEY\s+\w+\s*\(/i, 'UNIQUE ('));
      continue;
    }
    out.push(
      rawLine
        .replace(/DATETIME\(\d+\)/gi, 'TEXT')
        .replace(/DECIMAL\(\d+,\s*\d+\)/gi, 'REAL')
        .replace(/BIGINT/gi, 'INTEGER')
        .replace(/BOOLEAN/gi, 'INTEGER')
        .replace(/\bDEFAULT\s+TRUE\b/gi, 'DEFAULT 1')
        .replace(/\bDEFAULT\s+FALSE\b/gi, 'DEFAULT 0')
        .replace(/\bJSON\b/gi, 'TEXT'),
    );
  }
  // Remove trailing comma before closing paren
  return out.join('\n').replace(/,(\s*)\)/g, '$1)');
}

function translateMysqlDmlToSqlite(query: string): string {
  let q = query
    .replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, 'INSERT OR IGNORE INTO')
    .replace(/\bTRUE\b/g, '1')
    .replace(/\bFALSE\b/g, '0');

  // Translate `ON DUPLICATE KEY UPDATE ...` to SQLite `ON CONFLICT DO UPDATE SET ...`
  // Note: SQLite requires conflict target unless using INSERT OR REPLACE or explicit conflict columns.
  const onDupIdx = q.search(/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i);
  if (onDupIdx !== -1) {
    const before = q.slice(0, onDupIdx).trim();
    const after = q.slice(onDupIdx).replace(/^ON\s+DUPLICATE\s+KEY\s+UPDATE\s+/i, '');
    const setClause = after.replace(/VALUES\((\w+)\)/gi, 'excluded.$1');

    // Determine conflict target from table name
    const tableMatch = before.match(/INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+(\w+)/i);
    const table = tableMatch?.[1]?.toLowerCase() ?? '';
    const conflictTargets: Record<string, string> = {
      settings: '(scope_key, key_name)',
      llm_usage: '(day, tier)',
      clue_stats: '(clue)',
      safeguard_status: '(safeguard_id)',
      graph_health: '(job_key)',
      graph_cache: '(cache_key)',
      citation_refs: '(owner_kind, owner_id, source_ref)',
      foreshadowing: '(incident_ref, method)',
      accounts: '(account_id, project_id)',
      layers: '(project_id, key_name)',
      fault_vectors: '(project_id, key_name)',
      demo_records: '(batch_id, kind, record_ref)',
      team_verifications: '(challenge_id, challenge_revision, project_id, example_index)',
    };
    const target = conflictTargets[table] ?? '';
    q = `${before} ON CONFLICT ${target} DO UPDATE SET ${setClause}`;
  }

  return q;
}

function normalizeParam(p: SqlParam): string | number | null {
  if (typeof p === 'boolean') return p ? 1 : 0;
  return p;
}

export interface TestDbHandle {
  db: DbClient;
  raw: DatabaseSync;
  dumpAllRowsText(): string;
  close(): void;
}

export async function createTestDb(extraDdls: string[] = []): Promise<TestDbHandle> {
  markMigratedForTest();
  const raw = new DatabaseSync(':memory:');

  for (const mig of getAllMigrations()) {
    raw.exec(translateMysqlDdlToSqlite(mig.statement));
  }
  // Ensure demo columns used in LEFT JOIN queries (M6 migration) exist when requested
  const hasDemoCol = (() => {
    const cols = raw.prepare('PRAGMA table_info(close_calls)').all() as Array<{ name: string }>;
    return cols.some((c) => c.name === 'is_demo');
  })();
  if (!hasDemoCol) {
    const demoAlterStmts = [
      'CREATE TABLE IF NOT EXISTS demo_records (batch_id TEXT, kind TEXT, table_name TEXT, record_ref TEXT, created_at TEXT, PRIMARY KEY(batch_id, kind, record_ref))',
      'ALTER TABLE close_calls ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE escapes ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE holes ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE challenges ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE replays ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE callbacks ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE guardrails ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE reports ADD COLUMN demo_catcher_name TEXT NULL',
    ];
    for (const s of demoAlterStmts) {
      raw.exec(s);
    }
  }
  for (const ddl of extraDdls) {
    raw.exec(translateMysqlDdlToSqlite(ddl));
  }

  function assertPlaceholderCount(query: string, params: SqlParam[]): void {
    const withoutStrings = query.replace(/'(?:''|[^'])*'/g, '');
    const placeholders = (withoutStrings.match(/\?/g) ?? []).length;
    if (placeholders !== params.length) {
      throw new Error(
        `SQL placeholder mismatch (TiDB would reject): expected ${placeholders} params, received ${params.length}`,
      );
    }
  }

  const db: DbClient = {
    async queryRows<T extends Record<string, unknown>>(
      query: string,
      params: SqlParam[] = [],
    ): Promise<T[]> {
      const translated = translateMysqlDmlToSqlite(query);
      assertPlaceholderCount(translated, params);
      const stmt = raw.prepare(translated);
      return stmt.all(...params.map(normalizeParam)) as unknown as T[];
    },

    async queryOne<T extends Record<string, unknown>>(
      query: string,
      params: SqlParam[] = [],
    ): Promise<T | null> {
      const rows = await this.queryRows<T>(query, params);
      return rows[0] ?? null;
    },

    async execute(query: string, params: SqlParam[] = []): Promise<{ affectedRows: number }> {
      const translated = translateMysqlDmlToSqlite(query);
      assertPlaceholderCount(translated, params);
      const stmt = raw.prepare(translated);
      const res = stmt.run(...params.map(normalizeParam));
      return { affectedRows: Number(res.changes ?? 0) };
    },
  };

  await seedDefaults(db);

  return {
    db,
    raw,
    dumpAllRowsText(): string {
      const tables = raw
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>;
      const dump: Record<string, unknown[]> = {};
      for (const t of tables) {
        dump[t.name] = raw.prepare(`SELECT * FROM "${t.name}"`).all();
      }
      return JSON.stringify(dump);
    },
    close(): void {
      raw.close();
    },
  };
}
