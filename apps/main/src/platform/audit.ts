import { ulid } from 'ulid';
import { nowUtcSql, type DbClient } from './db';

export interface AuditEntryInput {
  actorAccountId: string | null;
  action: string;
  entity: string;
  entityId: string;
  details?: Record<string, string | number | boolean | string[] | null>;
}

/**
 * Audit log writer (section 5.6).
 * Stores IDs and field names ONLY — never source text, comment text, diffs, prompts, or secrets.
 */
export async function recordAudit(db: DbClient, entry: AuditEntryInput): Promise<string> {
  const id = ulid();
  await db.execute(
    `INSERT INTO audit_log (id, actor_account_id, action, entity, entity_id, details, at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      entry.actorAccountId,
      entry.action.slice(0, 48),
      entry.entity.slice(0, 32),
      entry.entityId.slice(0, 64),
      entry.details ? JSON.stringify(entry.details) : null,
      nowUtcSql(),
    ],
  );
  return id;
}
