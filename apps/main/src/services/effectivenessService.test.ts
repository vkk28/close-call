import { afterEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createMapService } from './mapService';
import { createViewerAccess } from './viewerAccess';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { PermissionGate } from '../platform/permissions';
import type { DbClient } from '../platform/db';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

describe('Package 9 — MapService protection effectiveness (permissions, revocation, and batched O(1) SQL)', () => {
  it('enforces viewer permissions + mid-session revocation and avoids N+1 queries', async () => {
    handle = await createTestDb();
    let queryCount = 0;
    const countingDb: DbClient = {
      async queryRows(q, p) {
        queryCount += 1;
        return handle!.db.queryRows(q, p);
      },
      async queryOne(q, p) {
        queryCount += 1;
        return handle!.db.queryOne(q, p);
      },
      async execute(q, p) {
        return handle!.db.execute(q, p);
      },
    };

    const now = '2026-12-10 00:00:00.000';
    await countingDb.execute(
      `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
       VALUES ('01AREA_EFF_01', 'EFF', 'payment-client', NULL, '["src/pay/"]', 'acc_a', ?)`,
      [now],
    );

    // Seed 15 confirmed close calls + holes + safeguards (including 1 restricted issue 9000)
    for (let i = 0; i < 15; i += 1) {
      const ccId = `01CC_EFF_${String(i).padStart(17, '0')}`;
      const holeId = `01HL_EFF_${String(i).padStart(17, '0')}`;
      const sgId = `01SG_EFF_${String(i).padStart(17, '0')}`;
      const issueId = String(9000 + i);
      await countingDb.execute(
        `INSERT INTO close_calls
         (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
          path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
          occurred_at, confirmed_at, created_at, updated_at, is_demo)
         VALUES (?, 'EFF', ?, '01AREA_EFF_01', ?, ?, 'money', ?, '[]', 'confirmed', NULL, 'explicit',
                 0, 0, 0.9, NULL, ?, ?, ?, ?, 0)`,
        [
          ccId,
          issueId,
          DEFAULT_FV_IDS['retry_idempotency']!,
          `Consequence ${i}`,
          DEFAULT_LAYER_IDS['human_review']!,
          now,
          now,
          now,
          now,
        ],
      );
      await countingDb.execute(
        `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
         VALUES (?, ?, 'thanks', 'jira', ?, ?, 'acc_a', ?, '{}', ?)`,
        [`01SI_EFF_${String(i).padStart(17, '0')}`, ccId, `jira:issue:${issueId}`, `h_${i}`, now, now],
      );
      await countingDb.execute(
        `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, patched_at, demonstrated_at, created_at, is_demo)
         VALUES (?, ?, ?, '01AREA_EFF_01', ?, 'test_work_item', ?, ?, ?, ?, 0)`,
        [
          holeId,
          ccId,
          DEFAULT_LAYER_IDS['tests']!,
          DEFAULT_FV_IDS['retry_idempotency']!,
          `EFF-${i + 1}`,
          now,
          i === 0 ? now : null,
          now,
        ],
      );
      await countingDb.execute(
        `INSERT INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
         VALUES (?, ?, 'test', ?, 'ws/pay', ?)`,
        [sgId, holeId, `tests.test_pay::test_${i}`, now],
      );
      await countingDb.execute(
        `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
         VALUES (?, ?, 'status', ?, ?, ?, '{}')`,
        [sgId, i === 0 ? 'protection_lost' : 'protected', now, i === 0 ? now : null, now],
      );
    }

    let canSee9000 = true;
    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) =>
        Object.fromEntries(refs.map((r) => [r, r === 'jira:issue:9000' ? canSee9000 : true])),
      isViewerInTeam: async (viewer, proj) => viewer === 'acc_a' && proj === 'EFF',
      canCreateJiraComponent: async () => true,
    };

    // Unauthorized viewer is blocked by viewerAccess.authorize
    await expect(
      createViewerAccess(countingDb, permissions, 'acc_outsider').authorize(
        'getProtectionEffectiveness',
        { projectId: 'EFF' },
      ),
    ).rejects.toThrow(/unavailable/i);

    const mapSvc = createMapService({ db: countingDb, permissions });
    queryCount = 0;
    const before = await mapSvc.getProtectionEffectiveness('acc_a', {
      projectId: 'EFF',
      windowDays: 90,
      nowIso: '2026-12-14T00:00:00Z',
    });
    // Batching check: O(1) constant batched queries regardless of 15 rows (zero per-row N+1 queries)
    const firstQueryCount = queryCount;
    expect(firstQueryCount).toBeLessThanOrEqual(14);
    expect(before.measures.find((m) => m.key === 'confirmed_close_calls')?.count).toBe(15);
    expect(before.measures.find((m) => m.key === 'current_losses')?.count).toBe(1);
    expect(before.restrictedCount).toBe(0);

    // Mid-session access revocation on issue 9000 removes the lost safeguard immediately!
    canSee9000 = false;
    queryCount = 0;
    const after = await mapSvc.getProtectionEffectiveness('acc_a', {
      projectId: 'EFF',
      windowDays: 90,
      nowIso: '2026-12-14T00:00:00Z',
    });
    expect(queryCount).toBe(firstQueryCount);
    expect(after.measures.find((m) => m.key === 'confirmed_close_calls')?.count).toBe(14);
    expect(after.measures.find((m) => m.key === 'current_losses')?.count).toBe(0);
    expect(after.restrictedCount).toBe(1);
    expect(after.rows.some((r) => r.artifactRef === 'EFF-1')).toBe(false);
  });
});
