import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_FAULT_VECTORS, DEFAULT_LAYERS } from '@close-call/contracts';
import type { DbClient, SqlParam } from './db';
import {
  CORE_MIGRATIONS,
  DEFAULT_FV_IDS,
  DEFAULT_LAYER_IDS,
  STRATEGY_MIGRATIONS,
  ensureMigrated,
  extractInstallationScope,
  getAllMigrations,
  isInstallationMigratedForTest,
  resetMigrationStateForTest,
  type MigrationRunnerLike,
} from './migrations';
// Ensure DEMO_MIGRATIONS (v034..v043) are registered just as in apps/main/src/index.ts.
import { DEMO_MIGRATIONS } from '../services/demoService';

function translateMysqlDdlToSqlite(ddl: string): string {
  const lines = ddl.split('\n');
  const out: string[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^INDEX\s+/i.test(trimmed)) continue;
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
  return out.join('\n').replace(/,(\s*)\)/g, '$1)');
}

function translateMysqlDmlToSqlite(query: string): string {
  return query
    .replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, 'INSERT OR IGNORE INTO')
    .replace(/\bTRUE\b/g, '1')
    .replace(/\bFALSE\b/g, '0');
}

function normalizeParam(p: SqlParam): string | number | null {
  return typeof p === 'boolean' ? (p ? 1 : 0) : p;
}

class SimulatedInstallationDb {
  readonly raw: DatabaseSync;
  readonly db: DbClient;
  readonly appliedNames: string[] = [];
  runCalls = 0;
  seedExecuteCount = 0;
  failAfterExecuteCount: number | null = null;

  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec(
      'CREATE TABLE IF NOT EXISTS __migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)',
    );
    this.db = {
      queryRows: async <T extends Record<string, unknown>>(query: string, params: SqlParam[] = []) => {
        const stmt = this.raw.prepare(translateMysqlDmlToSqlite(query));
        return stmt.all(...params.map(normalizeParam)) as unknown as T[];
      },
      queryOne: async <T extends Record<string, unknown>>(query: string, params: SqlParam[] = []) => {
        const stmt = this.raw.prepare(translateMysqlDmlToSqlite(query));
        const rows = stmt.all(...params.map(normalizeParam)) as unknown as T[];
        return rows[0] ?? null;
      },
      execute: async (query: string, params: SqlParam[] = []) => {
        this.seedExecuteCount += 1;
        if (
          this.failAfterExecuteCount !== null &&
          this.seedExecuteCount === this.failAfterExecuteCount
        ) {
          throw new Error('Simulated transient failure while seeding defaults');
        }
        const stmt = this.raw.prepare(translateMysqlDmlToSqlite(query));
        const res = stmt.run(...params.map(normalizeParam));
        return { affectedRows: Number(res.changes ?? 0) };
      },
    };
  }

  createRunner(options?: {
    failAtAppliedCount?: number;
    beforeApply?: () => Promise<void>;
  }): MigrationRunnerLike {
    const queue: Array<{ name: string; statement: string }> = [];
    const runner: MigrationRunnerLike = {
      enqueue: (name, statement) => {
        if (!queue.some((m) => m.name === name)) {
          queue.push({ name, statement });
        }
        return runner;
      },
      run: async () => {
        this.runCalls += 1;
        if (options?.beforeApply) {
          await options.beforeApply();
        }
        const rows = this.raw.prepare('SELECT name FROM __migrations').all() as Array<{
          name: string;
        }>;
        const already = new Set(rows.map((r) => r.name));
        const pending = queue.filter((m) => !already.has(m.name));
        const newlyApplied: string[] = [];
        for (const mig of pending) {
          if (
            options?.failAtAppliedCount !== undefined &&
            newlyApplied.length >= options.failAtAppliedCount
          ) {
            throw new Error(`Simulated 25s timeout before ${mig.name}`);
          }
          this.raw.exec(translateMysqlDdlToSqlite(mig.statement));
          this.raw.prepare('INSERT INTO __migrations (name) VALUES (?)').run(mig.name);
          newlyApplied.push(mig.name);
          this.appliedNames.push(mig.name);
        }
        return newlyApplied;
      },
    };
    return runner;
  }

  hasTable(name: string): boolean {
    const row = this.raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?")
      .get(name) as { name?: string } | undefined;
    return row?.name === name;
  }

  countRows(table: string): number {
    const row = this.raw.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
    return Number(row.cnt);
  }

  close(): void {
    this.raw.close();
  }
}

const openDbs: SimulatedInstallationDb[] = [];
function makeDb(): SimulatedInstallationDb {
  const sim = new SimulatedInstallationDb();
  openDbs.push(sim);
  return sim;
}

afterEach(() => {
  resetMigrationStateForTest(false);
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('Package 5 — Cold-install migration recovery, coalescing, and installation scoping', () => {
  it('preserves all 45 migration definitions (v001-v045) and deterministic default IDs unchanged', () => {
    const all = getAllMigrations();
    expect(CORE_MIGRATIONS).toHaveLength(33);
    expect(DEMO_MIGRATIONS).toHaveLength(10);
    expect(STRATEGY_MIGRATIONS).toHaveLength(2);
    expect(all).toHaveLength(45);

    const names = all.map((m) => m.name);
    expect(new Set(names).size).toBe(45);
    for (let i = 0; i < 45; i += 1) {
      const prefix = `v${String(i + 1).padStart(3, '0')}_`;
      expect(names[i]?.startsWith(prefix), `expected ${names[i]} to start with ${prefix}`).toBe(
        true,
      );
    }
    expect(names[0]).toBe('v001_create_close_calls');
    expect(names[33]).toBe('v034_demo_col_close_calls');
    expect(names[44]).toBe('v045_create_decision_drift_events');

    expect(Object.keys(DEFAULT_LAYER_IDS)).toHaveLength(DEFAULT_LAYERS.length);
    expect(Object.keys(DEFAULT_FV_IDS)).toHaveLength(DEFAULT_FAULT_VECTORS.length);
  });

  it('extracts installation scope from Forge context and nested event payloads', () => {
    expect(
      extractInstallationScope({ installContext: 'ari:cloud:jira::site/site-1' }),
    ).toBe('ari:cloud:jira::site/site-1');
    expect(extractInstallationScope({ cloudId: 'cloud-123' })).toBe('cloud-123');
    expect(
      extractInstallationScope(undefined, { context: { installContext: 'site-nested' } }),
    ).toBe('site-nested');
    expect(extractInstallationScope({}, {})).toBeUndefined();
  });

  it('recovers cleanly after interruption during schema application without premature success or incomplete-table use', async () => {
    const sim = makeDb();
    const scope = 'ari:cloud:jira::site/cold-site-1';

    // Attempt 1: interrupted after applying 20 of 45 migrations (simulating 25s onLifecycle timeout)
    await expect(
      ensureMigrated(sim.db, {
        force: true,
        installationScope: scope,
        runner: sim.createRunner({ failAtAppliedCount: 20 }),
      }),
    ).rejects.toThrow(/timeout/i);

    expect(isInstallationMigratedForTest(scope)).toBe(false);
    expect(sim.appliedNames).toHaveLength(20);
    expect(sim.hasTable('decision_drift_events')).toBe(false);
    expect(sim.countRows('layers')).toBe(0);

    // Attempt 2 in a fresh process: resumes remaining 25 migrations and seeds defaults once
    resetMigrationStateForTest(false);
    const resumed = await ensureMigrated(sim.db, {
      installationScope: scope,
      runner: sim.createRunner(),
    });
    expect(resumed).toHaveLength(25);
    expect(resumed[0]).toBe('v021_create_rule_checks');
    expect(resumed[24]).toBe('v045_create_decision_drift_events');
    expect(isInstallationMigratedForTest(scope)).toBe(true);
    expect(sim.hasTable('team_verifications')).toBe(true);
    expect(sim.hasTable('decision_drift_events')).toBe(true);
    expect(sim.countRows('layers')).toBe(DEFAULT_LAYERS.length);
    expect(sim.countRows('fault_vectors')).toBe(DEFAULT_FAULT_VECTORS.length);
  });

  it('recovers cleanly after failure while seeding defaults without duplicating any default rows', async () => {
    const sim = makeDb();
    const scope = 'ari:cloud:jira::site/cold-site-seed-fail';
    sim.failAfterExecuteCount = 4; // Fail after 3 layers inserted

    await expect(
      ensureMigrated(sim.db, {
        installationScope: scope,
        runner: sim.createRunner(),
      }),
    ).rejects.toThrow(/seeding defaults/i);

    expect(isInstallationMigratedForTest(scope)).toBe(false);
    expect(sim.countRows('layers')).toBe(3);
    expect(sim.countRows('fault_vectors')).toBe(0);

    // Retry succeeds cleanly and produces exactly one copy of every default layer & fault vector
    sim.failAfterExecuteCount = null;
    const retryApplied = await ensureMigrated(sim.db, {
      installationScope: scope,
      runner: sim.createRunner(),
    });
    expect(retryApplied).toEqual([]);
    expect(isInstallationMigratedForTest(scope)).toBe(true);
    expect(sim.countRows('layers')).toBe(DEFAULT_LAYERS.length);
    expect(sim.countRows('fault_vectors')).toBe(DEFAULT_FAULT_VECTORS.length);
  });

  it('coalesces overlapping initial requests on the same installation and blocks both until schema+defaults complete (or both fail safely)', async () => {
    const sim = makeDb();
    const scope = 'ari:cloud:jira::site/cold-overlap';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const p1 = ensureMigrated(sim.db, {
      installationScope: scope,
      runner: sim.createRunner({ beforeApply: () => gate }),
    });
    const p2 = ensureMigrated(sim.db, {
      installationScope: scope,
      runner: sim.createRunner(),
    });

    // Neither caller has resolved while migration is still paused
    let p2Done = false;
    void p2.then(() => {
      p2Done = true;
    });
    await Promise.resolve();
    expect(p2Done).toBe(false);
    expect(sim.hasTable('decision_drift_events')).toBe(false);

    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toHaveLength(45);
    expect(r2).toHaveLength(45);
    expect(sim.runCalls).toBe(1);
    expect(sim.countRows('layers')).toBe(DEFAULT_LAYERS.length);
    expect(sim.countRows('fault_vectors')).toBe(DEFAULT_FAULT_VECTORS.length);

    // Overlapping failure case: both callers reject and next retry succeeds
    const failSim = makeDb();
    const failScope = 'ari:cloud:jira::site/cold-overlap-fail';
    let releaseFail!: () => void;
    const failGate = new Promise<void>((resolve) => {
      releaseFail = resolve;
    });
    const fp1 = ensureMigrated(failSim.db, {
      installationScope: failScope,
      runner: failSim.createRunner({ beforeApply: () => failGate, failAtAppliedCount: 10 }),
    });
    const fp2 = ensureMigrated(failSim.db, {
      installationScope: failScope,
      runner: failSim.createRunner(),
    });
    releaseFail();
    await expect(fp1).rejects.toThrow(/timeout/i);
    await expect(fp2).rejects.toThrow(/timeout/i);
    expect(isInstallationMigratedForTest(failScope)).toBe(false);

    // Next attempt recovers completely
    const recovered = await ensureMigrated(failSim.db, {
      installationScope: failScope,
      runner: failSim.createRunner(),
    });
    expect(recovered).toHaveLength(35);
    expect(isInstallationMigratedForTest(failScope)).toBe(true);
    expect(failSim.countRows('layers')).toBe(DEFAULT_LAYERS.length);
  });

  it('scopes completion per installation so initializing site-A skips repeat work on site-A without skipping cold site-B', async () => {
    const siteA = makeDb();
    const siteB = makeDb();
    const scopeA = 'ari:cloud:jira::site/site-a';
    const scopeB = 'ari:cloud:jira::site/site-b';

    const firstA = await ensureMigrated(siteA.db, {
      installationScope: scopeA,
      runner: siteA.createRunner(),
    });
    expect(firstA).toHaveLength(45);
    expect(siteA.runCalls).toBe(1);

    // Already initialized site-A skips redundant runner execution
    const secondA = await ensureMigrated(siteA.db, {
      installationScope: scopeA,
      runner: siteA.createRunner(),
    });
    expect(secondA).toEqual([]);
    expect(siteA.runCalls).toBe(1);

    // Cold site-B in the same warm process MUST still migrate & seed defaults
    const firstB = await ensureMigrated(siteB.db, {
      installationScope: scopeB,
      runner: siteB.createRunner(),
    });
    expect(firstB).toHaveLength(45);
    expect(siteB.runCalls).toBe(1);
    expect(siteB.countRows('layers')).toBe(DEFAULT_LAYERS.length);
    expect(siteB.countRows('fault_vectors')).toBe(DEFAULT_FAULT_VECTORS.length);
  });
});
