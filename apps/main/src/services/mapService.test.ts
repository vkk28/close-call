import { afterEach, describe, expect, it } from 'vitest';
import {
  GadgetSummarySchema,
  GetCellResponseSchema,
  GetSettingsResponseSchema,
  MapModelSchema,
} from '@close-call/contracts';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createMapService } from './mapService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { PermissionGate } from '../platform/permissions';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

describe('M2 defense map service, advisories, evidence, and team-only access', () => {
  it('refuses Exclude this person view to outsiders and computes advisories with Protection lost first', async () => {
    handle = await createTestDb();
    const { db } = handle;

    await db.execute(
      `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
       VALUES ('01AREA_PAY0000000000000001', 'BILL', 'payment-client', NULL, '["src/payment-client/"]', 'acc_admin', '2026-12-01 00:00:00.000')`,
    );

    const pathJson = JSON.stringify([
      { layerId: DEFAULT_LAYER_IDS['tests'], outcome: 'passed' },
      { layerId: DEFAULT_LAYER_IDS['ci'], outcome: 'passed' },
      { layerId: DEFAULT_LAYER_IDS['ai_review'], outcome: 'passed' },
      { layerId: DEFAULT_LAYER_IDS['human_review'], outcome: 'stopped' },
    ]);

    for (let i = 1; i <= 5; i += 1) {
      const ccId = `01CC_BILL_000000000000000${i}`;
      await db.execute(
        `INSERT INTO close_calls
         (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
          path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
          occurred_at, confirmed_at, created_at, updated_at, is_demo)
         VALUES (?, 'BILL', ?, '01AREA_PAY0000000000000001', ?, 'Duplicate charge on renewal retry', 'money', ?,
                 ?, 'confirmed', NULL, 'explicit', 1, 1, 0.9, NULL,
                 '2026-12-10 00:00:00.000', '2026-12-10 00:05:00.000', '2026-12-10 00:00:00.000', '2026-12-10 00:05:00.000', 0)`,
        [
          ccId,
          `100${i}`,
          DEFAULT_FV_IDS['retry_idempotency']!,
          DEFAULT_LAYER_IDS['human_review']!,
          pathJson,
        ],
      );
      await db.execute(
        `INSERT INTO reports (id, close_call_id, catcher_account_id, catcher_hidden, confidential, reporter_account_id,
          caught_by_layer_id, should_have_layer_ids, note, created_at)
         VALUES (?, ?, 'acc_priya', 0, 0, 'acc_priya', ?, '[]', NULL, '2026-12-10 00:05:00.000')`,
        [`01REP_0000000000000000000${i}`, ccId, DEFAULT_LAYER_IDS['human_review']!],
      );
      await db.execute(
        `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
         VALUES (?, ?, 'thanks', 'jira', ?, ?, 'acc_author', '2026-12-10 00:00:00.000', '{}', '2026-12-10 00:00:00.000')`,
        [`01SIG_0000000000000000000${i}`, ccId, `jira:comment:100${i}:1`, `hash${i}`],
      );
    }

    // Add hole & lost-protection safeguard
    await db.execute(
      `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
       VALUES ('01HOLE_0000000000000000001', '01CC_BILL_0000000000000001', ?, '01AREA_PAY0000000000000001', ?, 'test_work_item', 'BILL-312', '2026-12-10 00:06:00.000', 0)`,
      [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!],
    );

    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async (viewer) => viewer === 'acc_team_member',
      canCreateJiraComponent: async () => true,
    };

    const service = createMapService({ db, permissions });
    const sgId = await service.evidence.registerSafeguard({
      holeId: '01HOLE_0000000000000000001',
      kind: 'test',
      identifier: 'tests.test_operations.Operations::test_retry',
      repoRef: 'ws/demo-billing',
    });

    await service.evidence.applySafeguardTransition({
      safeguardId: sgId,
      event: {
        type: 'test_report',
        checkedAt: '2026-12-11T00:00:00.000Z',
        totalCases: 4,
        previousTotalCases: null,
        present: true,
        passed: true,
        hasActiveChallenge: false,
      },
      actorAccountId: null,
    });
    await service.evidence.applySafeguardTransition({
      safeguardId: sgId,
      event: {
        type: 'test_report',
        checkedAt: '2026-12-12T00:00:00.000Z',
        totalCases: 4,
        previousTotalCases: 4,
        present: false,
        passed: false,
        hasActiveChallenge: true,
      },
      actorAccountId: null,
    });

    const map = await service.getDefenseMap('acc_team_member', { projectId: 'BILL' });
    expect(MapModelSchema.safeParse(map).success).toBe(true);
    expect(map.protectionLostCards).toHaveLength(1);
    expect(map.protectionLostCards[0]?.headline).toContain('protection lost in the normal build');

    const cell = await service.getCell('acc_team_member', {
      projectId: 'BILL',
      layerId: DEFAULT_LAYER_IDS['tests']!,
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
    });
    expect(GetCellResponseSchema.safeParse(cell).success).toBe(true);
    expect(cell.cases).toHaveLength(5);

    const gadget = await service.getGadgetSummary('acc_team_member', 'BILL');
    expect(GadgetSummarySchema.safeParse(gadget).success).toBe(true);
    expect(gadget.protectionLostCount).toBe(1);

    // Outsider MUST be refused Exclude this person view
    await expect(
      service.getExcludePersonView('acc_outsider', {
        projectId: 'BILL',
        catcherKey: 'acc_priya',
      }),
    ).rejects.toThrow(/restricted to members/);

    // Team member succeeds
    const excludeView = await service.getExcludePersonView('acc_team_member', {
      projectId: 'BILL',
      catcherKey: 'acc_priya',
    });
    expect(excludeView.totalSavesByCatcher).toBe(5);

    // Advisory puts Protection lost first and never names a person
    const advisories = await service.computeAdvisories({
      viewerAccountId: 'acc_team_member',
      projectId: 'BILL',
      areaIds: [],
      clueList: ['src/payment-client/retry.ts'],
    });
    expect(advisories).toHaveLength(1);
    expect(advisories[0]?.protectionLost).toBe(true);
    expect(advisories[0]?.message).toContain('Protection lost');
    expect(advisories[0]?.message).not.toContain('Priya');

    // Settings round-trip & audit entry
    const updated = await service.updateSettings('acc_team_member', {
      scopeKey: 'site',
      values: { mapWindowDays: 60 },
      accountDecision: {
        accountId: 'bot_coderabbit',
        projectId: 'BILL',
        role: 'ai_reviewer',
        state: 'confirmed',
      },
    });
    expect(GetSettingsResponseSchema.safeParse(updated).success).toBe(true);
    expect(updated.values.mapWindowDays).toBe(60);
  });
});
