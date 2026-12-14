import { describe, expect, it } from 'vitest';
import { createTestDb } from '../test-utils/sqliteTestDb';
import { createDemoService } from './demoService';
import type { JobManager } from '../platform/jobs';

/**
 * Reproducible regression case study for a real Close Call development defect
 * discovered during live Forge SQL (TiDB) integration verification (commit 62f4724,
 * fixing a regression introduced in 5abae50).
 *
 * Historical note: This defect was discovered during integration testing on the
 * development site — NOT originally detected by Close Call, and reconstructing it
 * here demonstrates the safeguard without claiming Observed credit or a prevented
 * customer incident.
 */
describe('Self case study — TiDB SQL placeholder mismatch in demo cleanup (62f4724)', () => {
  const BATCH_ID = '01SELFCASESTUDYBATCH000001';
  const CALL_ID = '01SELFCASESTUDYCALL0000001';
  const HOLE_ID = '01SELFCASESTUDYHOLE0000001';
  const CHALLENGE_ID = '01SELFCASESTUDYCHAL0000001';

  const tracked = (table: string) =>
    `SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'sql_row' AND table_name = '${table}'`;
  const callsSubquery = `SELECT id FROM close_calls WHERE id IN (${tracked('close_calls')}) OR issue_id IN (
    SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'jira_issue'
  )`;
  const holesSubquery = `SELECT id FROM holes WHERE close_call_id IN (${callsSubquery})`;
  const challengesSubquery = `SELECT id FROM challenges WHERE hole_id IN (${holesSubquery})`;

  // Exact pre-62f4724 query from demoService.ts deleteTrackedSqlRows:
  // embeds ${challenges} (2 '?') OR ${holes} (2 '?') = 4 '?' placeholders total.
  const HISTORICAL_FOUR_PLACEHOLDER_DELETE =
    `DELETE FROM decision_drift_events WHERE challenge_id IN (${challengesSubquery}) OR hole_id IN (${holesSubquery})`;

  async function seedDisposableDriftBatch() {
    const handle = await createTestDb();
    const { db } = handle;
    const now = '2026-12-14 12:00:00.000';

    const progressJson = JSON.stringify({
      projectIdByKey: { CCBILL: 'pid_CCBILL', CCREF: 'pid_CCREF', CCCHK: 'pid_CCCHK', CCANL: 'pid_CCANL' },
      spaceId: 'sid_CCDEMO',
      pageIdByRefKey: { 'partial-capture': 'pg_1', 'retry-rules': 'pg_2', 'analytics-events': 'pg_3' },
      issueIdByRefKey: {},
    });
    await db.execute(
      `INSERT INTO demo_batches (id, status, definition_version, created_by, progress, created_at, updated_at)
       VALUES (?, 'ready', 'v2026.1', 'admin-1', ?, ?, ?)`,
      [BATCH_ID, progressJson, now, now],
    );
    await db.execute(
      `INSERT INTO close_calls (id, project_id, issue_id, consequence, impact_class, path, status, origin, occurred_at, created_at, updated_at, is_demo)
       VALUES (?, 'CCBILL', '10001', 'Duplicate capture on retry?', 'money', '[]', 'confirmed', 'manual', ?, ?, ?, TRUE)`,
      [CALL_ID, now, now, now],
    );
    await db.execute(
      `INSERT INTO holes (id, close_call_id, layer_id, artifact_kind, created_at, is_demo)
       VALUES (?, ?, '01DEFAULT_LAYER_TESTS00002', 'test_work_item', ?, TRUE)`,
      [HOLE_ID, CALL_ID, now],
    );
    await db.execute(
      `INSERT INTO challenges (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
       VALUES (?, ?, 1, 'admin-1', 'active', '[]', '[]', '{}', '[]', ?, ?, TRUE)`,
      [CHALLENGE_ID, HOLE_ID, now, now],
    );
    await db.execute(
      `INSERT INTO demo_records (batch_id, kind, table_name, record_ref, created_at)
       VALUES (?, 'sql_row', 'close_calls', ?, ?)`,
      [BATCH_ID, CALL_ID, now],
    );
    // One drift event linked via challenge_id, and one linked ONLY via hole_id (challenge_id = NULL)
    await db.execute(
      `INSERT INTO decision_drift_events (id, source_ref, page_version, challenge_id, hole_id, project_id, classification, proposed_summary, proposed_examples, status, reviewed_by, reviewed_at, created_at)
       VALUES ('01DRIFT_CHAL_0000000000001', 'confluence:page:101', 2, ?, ?, 'CCBILL', 'substantive_change', 'Linked by challenge', NULL, 'pending_review', NULL, NULL, ?)`,
      [CHALLENGE_ID, HOLE_ID, now],
    );
    await db.execute(
      `INSERT INTO decision_drift_events (id, source_ref, page_version, challenge_id, hole_id, project_id, classification, proposed_summary, proposed_examples, status, reviewed_by, reviewed_at, created_at)
       VALUES ('01DRIFT_HOLE_ONLY000000002', 'confluence:page:101', 2, NULL, ?, 'CCBILL', 'substantive_change', 'Linked by hole only', NULL, 'pending_review', NULL, NULL, ?)`,
      [HOLE_ID, now],
    );
    return handle;
  }

  it('reproduces why the earlier SQLite test adapter missed the 4-vs-2 placeholder mismatch', async () => {
    const handle = await seedDisposableDriftBatch();
    try {
      // Unprotected node:sqlite execution (pre-62f4724 behavior):
      // Silently binds missing 3rd & 4th '?' parameters to NULL without throwing!
      const rawStmt = handle.raw.prepare(HISTORICAL_FOUR_PLACEHOLDER_DELETE);
      const result = rawStmt.run(BATCH_ID, BATCH_ID);

      // SQLite did NOT throw even though the query expected 4 placeholders and got 2!
      expect(Number(result.changes)).toBe(1);

      // Worse: the OR hole_id branch received NULL parameters and silently leaked the hole-only row.
      const remaining = handle.raw
        .prepare('SELECT id FROM decision_drift_events')
        .all() as Array<{ id: string }>;
      expect(remaining.map((r) => r.id)).toEqual(['01DRIFT_HOLE_ONLY000000002']);
    } finally {
      handle.close();
    }
  });

  it('proves the strengthened test adapter rejects the mismatch for the intended reason', async () => {
    const handle = await seedDisposableDriftBatch();
    try {
      await expect(
        handle.db.execute(HISTORICAL_FOUR_PLACEHOLDER_DELETE, [BATCH_ID, BATCH_ID]),
      ).rejects.toThrow(/SQL placeholder mismatch \(TiDB would reject\): expected 4 params, received 2/);
    } finally {
      handle.close();
    }
  });

  it('proves the corrected cleanup succeeds and deletes both challenge-linked and hole-only drift rows', async () => {
    const handle = await seedDisposableDriftBatch();
    try {
      // Corrected split queries (post-62f4724 demoService.ts pattern)
      const q1 = `DELETE FROM decision_drift_events WHERE challenge_id IN (${challengesSubquery})`;
      const q2 = `DELETE FROM decision_drift_events WHERE hole_id IN (${holesSubquery})`;

      await handle.db.execute(q1, [BATCH_ID, BATCH_ID]);
      await handle.db.execute(q2, [BATCH_ID, BATCH_ID]);

      const remaining = await handle.db.queryRows<{ id: string }>(
        'SELECT id FROM decision_drift_events',
      );
      expect(remaining).toHaveLength(0);

      // Also verify the real DemoService removeDemo path runs deleteTrackedSqlRows cleanly
      // through the strict TiDB placeholder-count adapter on a fresh batch containing both drift rows
      const handle2 = await seedDisposableDriftBatch();
      try {
        const jobsStub: JobManager = {
          enqueue: async () => undefined,
          createJob: async () => ({ jobId: '01JOB_SELF', channel: 'cc-job-01JOB_SELF', realtimeToken: null }),
          updateJob: async () => undefined,
        };
        const demoService = createDemoService({
          db: handle2.db,
          jobs: jobsStub,
          provisioner: {
            createJiraProjectAsUser: async () => null,
            createJiraIssueAsUser: async () => null,
            addJiraCommentAsUser: async () => null,
            deleteJiraProjectAsUser: async () => undefined,
            createConfluenceSpaceAsUser: async () => null,
            createConfluencePageAsUser: async () => null,
            deleteConfluenceSpaceAsUser: async () => undefined,
          },
        });
        const removed = await demoService.removeDemo('admin-1', {
          batchId: BATCH_ID,
          confirmBatchName: 'Close Call demo',
        });
        expect(removed.status).toBe('removed');
        const driftLeft = await handle2.db.queryRows<{ id: string }>(
          'SELECT id FROM decision_drift_events',
        );
        expect(driftLeft).toHaveLength(0);
      } finally {
        handle2.close();
      }
    } finally {
      handle.close();
    }
  });

  it('valid control: allows legitimate queries containing literal question marks inside SQL string literals', async () => {
    const handle = await seedDisposableDriftBatch();
    try {
      // Control query has a literal '?' inside a single-quoted SQL string AND 1 real '?' parameter.
      // An indiscriminate regex counting every '?' without stripping quoted strings would falsely reject this.
      const rows = await handle.db.queryRows<{ id: string; consequence: string }>(
        `SELECT id, consequence FROM close_calls WHERE consequence = 'Duplicate capture on retry?' AND id = ?`,
        [CALL_ID],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.consequence).toBe('Duplicate capture on retry?');

      // Escaped single quotes with '?' inside string literal also pass cleanly
      const escaped = await handle.db.queryRows<{ id: string }>(
        `SELECT id FROM close_calls WHERE consequence <> 'Can''t retry safely?' AND id = ?`,
        [CALL_ID],
      );
      expect(escaped).toHaveLength(1);
    } finally {
      handle.close();
    }
  });
});
