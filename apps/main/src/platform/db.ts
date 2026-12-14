import { sql } from '@forge/sql';

export type SqlParam = string | number | boolean | null;

export class DbError extends Error {
  readonly code: string;
  readonly transient: boolean;

  constructor(message: string, code = 'DB_ERROR', transient = false) {
    super(message);
    this.name = 'DbError';
    this.code = code;
    this.transient = transient;
  }
}

export interface DbClient {
  queryRows<T extends Record<string, unknown>>(query: string, params?: SqlParam[]): Promise<T[]>;
  queryOne<T extends Record<string, unknown>>(
    query: string,
    params?: SqlParam[],
  ): Promise<T | null>;
  execute(query: string, params?: SqlParam[]): Promise<{ affectedRows: number }>;
}

function isTransientSqlError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('timeout') ||
    msg.includes('temporarily') ||
    msg.includes('deadlock') ||
    msg.includes('connection') ||
    msg.includes('429') ||
    msg.includes('503')
  );
}

async function runWithTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isTransientSqlError(err)) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      try {
        return await fn();
      } catch {
        throw new DbError('SQL execution failed after retry', 'SQL_TRANSIENT', true);
      }
    }
    throw new DbError('SQL execution failed', 'SQL_ERROR', false);
  }
}

export const forgeDb: DbClient = {
  async queryRows<T extends Record<string, unknown>>(
    query: string,
    params: SqlParam[] = [],
  ): Promise<T[]> {
    return runWithTransientRetry(async () => {
      const stmt = sql.prepare<T>(query);
      if (params.length > 0) {
        stmt.bindParams(...params);
      }
      const res = await stmt.execute();
      return (Array.isArray(res.rows) ? res.rows : []) as T[];
    });
  },

  async queryOne<T extends Record<string, unknown>>(
    query: string,
    params: SqlParam[] = [],
  ): Promise<T | null> {
    const rows = await this.queryRows<T>(query, params);
    return rows[0] ?? null;
  },

  async execute(query: string, params: SqlParam[] = []): Promise<{ affectedRows: number }> {
    return runWithTransientRetry(async () => {
      const stmt = sql.prepare(query);
      if (params.length > 0) {
        stmt.bindParams(...params);
      }
      const res = await stmt.execute();
      const rowsObj = res.rows as unknown as { affectedRows?: number } | unknown[];
      const affectedRows =
        !Array.isArray(rowsObj) && typeof rowsObj?.affectedRows === 'number'
          ? rowsObj.affectedRows
          : 0;
      return { affectedRows };
    });
  },
};

export function nowUtcSql(date: Date = new Date()): string {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

export function toIsoUtc(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') {
    if (val.includes('T') && val.endsWith('Z')) return val;
    const normalized = val.includes('T') ? val : val.replace(' ', 'T');
    return normalized.endsWith('Z') ? normalized : `${normalized}Z`;
  }
  return new Date().toISOString();
}

export function toIsoUtcNullable(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  return toIsoUtc(val);
}

export function parseJsonCol<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

export function todayDateUtc(): string {
  return new Date().toISOString().slice(0, 10);
}
