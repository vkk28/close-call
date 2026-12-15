import { afterEach, describe, expect, it } from 'vitest';
import { signBridgeRequest } from '@close-call/core';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createBridgeService } from './bridgeService';
import { createEvidenceService } from './evidenceService';
import { createMapService } from './mapService';
import { createStrategyService } from './strategyService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';
import type { LlmRunner } from '../platform/llm';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

const SECRET = 's'.repeat(48);
const FOUR_TESTS = [
  'tests.test_total::test_total_amount',
  'tests.test_operations::test_retry_deduplicates_duplicate_capture',
  'tests.test_operations::test_split_shipment_second_capture_allowed',
  'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
];

const perms: PermissionGate = {
  resolveIssue: async () => ({ id: '501', projectId: '10', projectKey: 'PAYLIVE' }),
  visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
  isViewerInTeam: async () => true,
  canCreateJiraComponent: async () => true,
};

const dummyLlm: LlmRunner = {
  callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'rules_only' }),
};

function makeProductApi(onCreate?: () => void): ProductApiClient {
  return {
    getJiraIssueAsApp: async () => null,
    getJiraCommentAsApp: async () => null,
    getConfluenceCommentAsApp: async () => null,
    getUserDisplayName: async (id) => id,
    createWorkItemAsUser: async () => {
      onCreate?.();
      return { id: '9901', key: 'PAYLIVE-42' };
    },
    createJiraComponentAsUser: async () => null,
    addJiraCommentAsUser: async () => 'cmt-1',
    addGenericNoticeCommentAsApp: async () => 'cmt-2',
    listProjectVersionsAsApp: async () => [],
    searchJiraIssuesAsApp: async () => [],
    searchJiraIssuesAsUser: async () => [],
    searchConfluencePagesAsUser: async () => [],
    createConfluenceDraftAsApp: async () => null,
  };
}

async function seedDedicatedChallenge(dbHandle: TestDbHandle) {
  const { db } = dbHandle;
  const t = '2026-12-14 08:00:00.000';
  await db.execute(
    `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
     VALUES ('01AREA_LIVE_01', 'PAYLIVE', 'payment-client', NULL, '["ledger.py","tests/"]', 'acc_owner', ?)`,
    [t],
  );
  await db.execute(
    `INSERT INTO close_calls
     (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
      path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
      occurred_at, confirmed_at, created_at, updated_at, is_demo)
     VALUES ('01CC_LIVE_0001', 'PAYLIVE', '501', '01AREA_LIVE_01', ?,
             'Duplicate payment capture on retry A, A, B', 'money', ?, ?, 'confirmed', NULL, 'explicit',
             0, 0, 0.95, NULL, ?, ?, ?, ?, 0)`,
    [
      DEFAULT_FV_IDS['retry_idempotency']!,
      DEFAULT_LAYER_IDS['human_review']!,
      JSON.stringify([
        { layerId: DEFAULT_LAYER_IDS['tests']!, outcome: 'passed' },
        { layerId: DEFAULT_LAYER_IDS['human_review']!, outcome: 'stopped' },
      ]),
      t,
      t,
      t,
      t,
    ],
  );
  await db.execute(
    `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
     VALUES ('01SIG_LIVE_001', '01CC_LIVE_0001', 'thanks', 'jira', 'jira:issue:501', 'hash_live_1', 'acc_owner', ?, '{}', ?)`,
    [t, t],
  );
  await db.execute(
    `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
     VALUES ('01HOLE_LIVE_01', '01CC_LIVE_0001', ?, '01AREA_LIVE_01', ?, 'test_work_item', NULL, ?, 0)`,
    [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!, t],
  );
  await db.execute(
    `INSERT INTO challenges (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
     VALUES ('01CH_LIVE_0001', '01HOLE_LIVE_01', 1, 'acc_owner', 'active',
             '[{"label":"Retry A,A,B","sequence":["A","A","B"],"expected":["A","B"]}]',
             '[{"key":"original","expect":"fail","intendedTests":["tests.test_operations::test_retry_deduplicates_duplicate_capture","tests.test_operations::test_retry_and_second_shipment_ledger_entries"]},{"key":"overcorrection","expect":"fail","intendedTests":["tests.test_operations::test_split_shipment_second_capture_allowed","tests.test_operations::test_retry_and_second_shipment_ledger_entries"]},{"key":"corrected","expect":"pass","intendedTests":[]}]',
             '{"repoRef":"ws/close-call-demo","paths":["ledger.py","tests/"]}', '{}', ?, ?, 0)`,
    [t, t],
  );
  await db.execute(
    `INSERT INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
     VALUES ('01SG_LIVE_0001', '01HOLE_LIVE_01', 'test', 'tests.test_operations::test_retry_and_second_shipment_ledger_entries', 'ws/close-call-demo', ?)`,
    [t],
  );
  await db.execute(
    `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
     VALUES ('01SG_LIVE_0001', 'unverified', 'Awaiting first replay', NULL, NULL, ?, '{}')`,
    [t],
  );
}

function makeSignedPost(bridge: ReturnType<typeof createBridgeService>) {
  let seq = 0;
  return async (type: string, payload: unknown, nonceOverride?: string) => {
    seq += 1;
    const body = JSON.stringify({ type, sentAt: new Date().toISOString(), payload });
    const headers = signBridgeRequest(
      body,
      SECRET,
      undefined,
      nonceOverride ?? `nonce-resilience-${seq}`,
    );
    const res = await bridge.handleWebTriggerRequest({ body, headers });
    return { statusCode: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> };
  };
}

describe('Package 2 — Signed replay loss, restoration, and delivery resilience', () => {
  it('proves the 3-stage weakened-assertion lifecycle (same 4 tests pass on both builds) -> Jira loss -> idempotent repair -> restoration without Observed credit', async () => {
    handle = await createTestDb();
    await seedDedicatedChallenge(handle);
    const { db } = handle;

    let createdJiraIssues = 0;
    const productApi = makeProductApi(() => {
      createdJiraIssues += 1;
    });
    const bridge = createBridgeService({
      db,
      llm: dummyLlm,
      permissions: perms,
      productApi,
      secrets: {
        getSecret: async () => SECRET,
        setSecret: async () => undefined,
        getWebTriggerUrl: async () => 'https://example.webtrigger.atlassian.app/cc',
      },
    });
    const post = makeSignedPost(bridge);
    const evidence = createEvidenceService(db);
    const mapSvc = createMapService({ db, permissions: perms });

    // STAGE 1 (Initial): 4/4 ordinary build passes, replay rejects original + overcorrection & passes corrected
    const tr1 = await post('report.test_report', {
      repo: 'ws/close-call-demo',
      branch: 'main',
      commit: 'c100001',
      pipelineUuid: '{pipe-main-1}',
      totalCases: 4,
      cases: FOUR_TESTS.map((id) => ({ id, status: 'passed' })),
    });
    expect(tr1.statusCode).toBe(200);
    // Duplicate delivery of the same normal test report is idempotent
    const tr1Dup = await post('report.test_report', {
      repo: 'ws/close-call-demo',
      branch: 'main',
      commit: 'c100001',
      pipelineUuid: '{pipe-main-1}',
      totalCases: 4,
      cases: FOUR_TESTS.map((id) => ({ id, status: 'passed' })),
    });
    expect(tr1Dup.body['duplicate']).toBe(true);

    const rel1 = await post('lookup.relevance', {
      repo: 'ws/close-call-demo',
      commit: 'c100001',
      changedPaths: ['tests/test_operations.py'],
    });
    const run1 = (rel1.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
    const rep1 = await post('report.replay_result', {
      runId: run1,
      repo: 'ws/close-call-demo',
      commit: 'c100001',
      pipelineUuid: '{pipe-replay-1}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [
            'tests.test_operations::test_retry_deduplicates_duplicate_capture',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        {
          versionKey: 'overcorrection',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [
            'tests.test_operations::test_split_shipment_second_capture_allowed',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(rep1.body).toMatchObject({ accepted: true, result: 'pass' });

    const detail1 = await evidence.getHoleDetail('01HOLE_LIVE_01');
    expect(detail1?.demonstratedAt).not.toBeNull();
    expect(detail1?.observedAt).toBeNull();
    expect(detail1?.safeguards[0]?.status).toBe('protected');
    expect(detail1?.claimCard?.currentState).toBe('demonstrated');

    // STAGE 2 (Weaken assertion only): same 4/4 tests STILL pass ordinary build, yet original defect survives!
    const tr2 = await post('report.test_report', {
      repo: 'ws/close-call-demo',
      branch: 'main',
      commit: 'c200002',
      pipelineUuid: '{pipe-main-2}',
      totalCases: 4,
      cases: FOUR_TESTS.map((id) => ({ id, status: 'passed' })),
    });
    expect(tr2.statusCode).toBe(200);

    const rel2 = await post('lookup.relevance', {
      repo: 'ws/close-call-demo',
      commit: 'c200002',
      changedPaths: ['tests/test_operations.py'],
    });
    const run2 = (rel2.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
    const rep2 = await post('report.replay_result', {
      runId: run2,
      repo: 'ws/close-call-demo',
      commit: 'c200002',
      pipelineUuid: '{pipe-replay-2}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [], // Weakened assertion checks total == $60 so AA passes!
        },
        {
          versionKey: 'overcorrection',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: ['tests.test_operations::test_split_shipment_second_capture_allowed'],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(rep2.body).toMatchObject({ accepted: true, result: 'miss' });
    expect(String(rep2.body['reason'])).toContain('assertion weakened');

    const mapAfterLoss = await mapSvc.getDefenseMap('acc_owner', {
      projectId: 'PAYLIVE',
      windowDays: 90,
    });
    expect(mapAfterLoss.protectionLostCards).toHaveLength(1);
    expect(mapAfterLoss.protectionLostCards[0]!.reason).toContain('assertion weakened');

    const detail2 = await evidence.getHoleDetail('01HOLE_LIVE_01');
    expect(detail2?.claimCard?.currentState).toBe('lost');
    expect(detail2?.claimCard?.originalDefect).toBe('survived');
    expect(detail2?.demonstratedAt).not.toBeNull(); // Historical milestone preserved!

    // Repair issue created on explicit human action; retries are idempotent (never duplicate)
    const repair1 = await evidence.createRepairWorkItem('acc_owner', '01HOLE_LIVE_01', productApi);
    const repair2 = await evidence.createRepairWorkItem('acc_owner', '01HOLE_LIVE_01', productApi);
    expect(repair1).toEqual({ holeId: '01HOLE_LIVE_01', issueKey: 'PAYLIVE-42', created: true });
    expect(repair2).toEqual({ holeId: '01HOLE_LIVE_01', issueKey: 'PAYLIVE-42', created: false });
    expect(createdJiraIssues).toBe(1);

    // Direct-only replay or normal passing test report CANNOT clear protection_lost!
    const relDirectOnly = await post('lookup.relevance', {
      repo: 'ws/close-call-demo',
      commit: 'c200003',
      changedPaths: ['tests/test_operations.py'],
    });
    const runDirectOnly = (relDirectOnly.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
    const repDirectOnly = await post('report.replay_result', {
      runId: runDirectOnly,
      repo: 'ws/close-call-demo',
      commit: 'c200003',
      pipelineUuid: '{pipe-direct-only}',
      steps: [
        {
          versionKey: 'original',
          path: 'direct',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: ['tests.test_operations::test_retry_deduplicates_duplicate_capture'],
        },
        {
          versionKey: 'overcorrection',
          path: 'direct',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: ['tests.test_operations::test_split_shipment_second_capture_allowed'],
        },
        {
          versionKey: 'corrected',
          path: 'direct',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(repDirectOnly.body).toMatchObject({ accepted: true, result: 'inconclusive' });
    expect((await evidence.getHoleDetail('01HOLE_LIVE_01'))?.claimCard?.currentState).toBe('lost');

    // STAGE 3 (Restore assertion): complete normal-path pass clears warning WITHOUT adding Observed credit
    const rel3 = await post('lookup.relevance', {
      repo: 'ws/close-call-demo',
      commit: 'c300003',
      changedPaths: ['tests/test_operations.py'],
    });
    const run3 = (rel3.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
    const rep3 = await post('report.replay_result', {
      runId: run3,
      repo: 'ws/close-call-demo',
      commit: 'c300003',
      pipelineUuid: '{pipe-replay-3}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [
            'tests.test_operations::test_retry_deduplicates_duplicate_capture',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        {
          versionKey: 'overcorrection',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [
            'tests.test_operations::test_split_shipment_second_capture_allowed',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(rep3.body).toMatchObject({ accepted: true, result: 'pass' });

    const detail3 = await evidence.getHoleDetail('01HOLE_LIVE_01');
    expect(detail3?.safeguards[0]?.status).toBe('protected');
    expect(detail3?.claimCard?.currentState).toBe('demonstrated');
    expect(detail3?.observedAt).toBeNull(); // Replay restoration NEVER adds Observed credit!
    const mapRestored = await mapSvc.getDefenseMap('acc_owner', {
      projectId: 'PAYLIVE',
      windowDays: 90,
    });
    expect(mapRestored.protectionLostCards).toHaveLength(0);
  });

  it('prevents out-of-order older passing replays from overwriting a newer loss, and rejects wrong commits, stale revisions, partial results, and expired replays cleanly', async () => {
    handle = await createTestDb();
    await seedDedicatedChallenge(handle);
    const { db } = handle;

    const bridge = createBridgeService({
      db,
      llm: dummyLlm,
      permissions: perms,
      productApi: makeProductApi(),
      secrets: {
        getSecret: async () => SECRET,
        setSecret: async () => undefined,
        getWebTriggerUrl: async () => 'https://example.webtrigger.atlassian.app/cc',
      },
    });
    const post = makeSignedPost(bridge);
    const evidence = createEvidenceService(db);
    const strategy = createStrategyService({
      db,
      permissions: perms,
      productApi: makeProductApi(),
    });

    // Queue an OLDER replay (T1) and a NEWER replay (T2)
    await db.execute(
      `INSERT INTO replays
       (id, challenge_id, challenge_revision, path, repo_ref, commit_sha, pipeline_uuid,
        per_version, provenance, result, reason, created_at, finished_at)
       VALUES
       ('01RP_OLDER_PASS', '01CH_LIVE_0001', 1, 'normal', 'ws/close-call-demo', 'sha_old', '{p-old}', NULL, 'ci_confirmed', 'queued', NULL, '2026-12-14 09:00:00.000', NULL),
       ('01RP_NEWER_MISS', '01CH_LIVE_0001', 1, 'normal', 'ws/close-call-demo', 'sha_new', '{p-new}', NULL, 'ci_confirmed', 'queued', NULL, '2026-12-14 09:10:00.000', NULL),
       ('01RP_EXPIRED_OLD', '01CH_LIVE_0001', 1, 'normal', 'ws/close-call-demo', 'sha_ancient', '{p-anc}', NULL, 'ci_confirmed', 'queued', NULL, '2026-12-14 06:00:00.000', NULL)`,
    );

    // 1. Wrong commit SHA is rejected
    const wrongCommit = await post('report.replay_result', {
      runId: '01RP_NEWER_MISS',
      repo: 'ws/close-call-demo',
      commit: 'sha_wrong_commit',
      pipelineUuid: '{p-new}',
      steps: [],
    });
    expect(wrongCommit.body['accepted']).toBe(false);

    // 2. Newer replay delivers a MISS first -> safeguard becomes protection_lost
    const newerMiss = await post('report.replay_result', {
      runId: '01RP_NEWER_MISS',
      repo: 'ws/close-call-demo',
      commit: 'sha_new',
      pipelineUuid: '{p-new}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
        {
          versionKey: 'overcorrection',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: ['tests.test_operations::test_split_shipment_second_capture_allowed'],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(newerMiss.body).toMatchObject({ accepted: true, result: 'miss' });
    expect((await evidence.getHoleDetail('01HOLE_LIVE_01'))?.claimCard?.currentState).toBe('lost');

    // 3. Out-of-order: OLDER passing replay finishes LATE -> recorded in history, NEVER overwrites newer loss!
    const latePass = await post('report.replay_result', {
      runId: '01RP_OLDER_PASS',
      repo: 'ws/close-call-demo',
      commit: 'sha_old',
      pipelineUuid: '{p-old}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [
            'tests.test_operations::test_retry_deduplicates_duplicate_capture',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        {
          versionKey: 'overcorrection',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [
            'tests.test_operations::test_split_shipment_second_capture_allowed',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(latePass.body).toMatchObject({ accepted: true, result: 'pass', staleOrder: true });
    // Crucial assertion: protection_lost MUST remain active AND investigation MUST order by
    // creation time + ID (so the late-finishing older pass does NOT fabricate a restoration)!
    expect((await evidence.getHoleDetail('01HOLE_LIVE_01'))?.claimCard?.currentState).toBe('lost');
    const invOutOfOrder = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
    expect(invOutOfOrder?.transitions.some((t) => t.kind === 'restored')).toBe(false);
    expect(invOutOfOrder?.transitions.some((t) => t.kind === 'lost')).toBe(true);
    const evaluatedNormal = invOutOfOrder?.revisions.filter(
      (r) => r.path === 'normal' && (r.challengeResult === 'pass' || r.challengeResult === 'miss'),
    );
    expect(evaluatedNormal?.map((r) => r.commitSha)).toEqual(['sha_old', 'sha_new']);
    expect(evaluatedNormal?.at(-1)?.challengeResult).toBe('miss');

    // 4. Expired older queued replay recovered by sweep also MUST NOT overwrite newer protection_lost!
    const swept = await strategy.recoverAbandonedJobs({
      nowMs: Date.parse('2026-12-14T10:00:00Z'),
    });
    expect(swept.recoveredReplays).toBe(1);
    expect((await evidence.getHoleDetail('01HOLE_LIVE_01'))?.claimCard?.currentState).toBe('lost');

    // 5. Partial / patch-did-not-apply result on a fresh run stays inconclusive and preserves protection_lost
    const relPartial = await post('lookup.relevance', {
      repo: 'ws/close-call-demo',
      commit: 'sha_partial',
      changedPaths: ['ledger.py'],
    });
    const runPartial = (relPartial.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
    const repPartial = await post('report.replay_result', {
      runId: runPartial,
      repo: 'ws/close-call-demo',
      commit: 'sha_partial',
      pipelineUuid: '{p-partial}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: true,
          testsSelected: [],
          failedTests: [],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(repPartial.body).toMatchObject({ accepted: true, result: 'inconclusive' });
    expect((await evidence.getHoleDetail('01HOLE_LIVE_01'))?.claimCard?.currentState).toBe('lost');

    // 6. Stale challenge revision: bump challenge to revision 2, then rev-1 queued replay is rejected,
    // AND revision 2 starts cleanly unverified with rev-1 rows separated into priorRevisionRevisions!
    const relStale = await post('lookup.relevance', {
      repo: 'ws/close-call-demo',
      commit: 'sha_stale_rev',
      changedPaths: ['ledger.py'],
    });
    const runStale = (relStale.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
    await db.execute("UPDATE challenges SET revision = 2 WHERE id = '01CH_LIVE_0001'");
    const repStale = await post('report.replay_result', {
      runId: runStale,
      repo: 'ws/close-call-demo',
      commit: 'sha_stale_rev',
      pipelineUuid: '{p-stale}',
      steps: [
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: FOUR_TESTS,
          failedTests: [],
        },
      ],
    });
    expect(repStale.body['accepted']).toBe(false);
    expect(String(repStale.body['error'])).toContain('does not match an active queued run');

    const invRev2 = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
    expect(invRev2?.challengeRevision).toBe(2);
    expect(invRev2?.revisions).toHaveLength(0);
    expect(invRev2?.transitions).toHaveLength(0);
    expect((invRev2?.priorRevisionRevisions?.length ?? 0)).toBeGreaterThan(0);
    expect(invRev2?.priorRevisionRevisions?.every((r) => r.challengeRevision === 1)).toBe(true);

    // 7. Reused HMAC nonce is rejected at bridge authentication layer
    const replayedNonce = await post(
      'lookup.pending_replays',
      { repo: 'ws/close-call-demo' },
      'nonce-resilience-1',
    );
    expect(replayedNonce.statusCode).toBe(401);
  });

  it('refuses createRepairWorkItem for queued or direct-only runs while allowing already-linked repairs', async () => {
    handle = await createTestDb();
    await seedDedicatedChallenge(handle);
    const { db } = handle;
    const evidence = createEvidenceService(db);

    // Insert only a queued normal replay and a direct-only pass (no normal loss!)
    await db.execute(
      `INSERT INTO replays
       (id, challenge_id, challenge_revision, path, repo_ref, commit_sha, pipeline_uuid,
        per_version, provenance, result, reason, created_at, finished_at)
       VALUES
       ('01RP_QUEUED_ONLY', '01CH_LIVE_0001', 1, 'normal', 'ws/close-call-demo', 'sha_q1', NULL, NULL, 'ci_confirmed', 'queued', NULL, '2026-12-14 09:00:00.000', NULL),
       ('01RP_DIRECT_ONLY', '01CH_LIVE_0001', 1, 'direct', 'ws/close-call-demo', 'sha_d1', '{p-d1}', '{"original":{"outcome":"fail"},"overcorrection":{"outcome":"fail"},"corrected":{"outcome":"pass"}}', 'ci_confirmed', 'pass', 'direct pass', '2026-12-14 09:05:00.000', '2026-12-14 09:06:00.000')`,
    );

    const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
    expect(inv?.headline).not.toContain('No protection loss observed');
    expect(inv?.revisions.find((r) => r.id === '01RP_QUEUED_ONLY')?.challengeResult).toBe('unevaluated');
    expect(inv?.revisions.find((r) => r.id === '01RP_DIRECT_ONLY')?.path).toBe('direct');

    let createCalls = 0;
    const api = makeProductApi({
      createWorkItemAsUser: async () => {
        createCalls += 1;
        return { id: '9001', key: 'PAYLIVE-901' };
      },
    });
    await expect(
      evidence.createRepairWorkItem('acc_owner', '01HOLE_LIVE_01', api),
    ).rejects.toThrow(/active normal-build protection loss/i);
    expect(createCalls).toBe(0);

    // A previously linked repair work item remains accessible even after status is no longer lost
    await db.execute("UPDATE holes SET artifact_ref = 'PAYLIVE-500' WHERE id = '01HOLE_LIVE_01'");
    const linked = await evidence.createRepairWorkItem('acc_owner', '01HOLE_LIVE_01', api);
    expect(linked).toEqual({ holeId: '01HOLE_LIVE_01', issueKey: 'PAYLIVE-500', created: false });
    expect(createCalls).toBe(0);
  });

  it('Pre-freeze #2: separates pipeline success from verified all-pass tests across replay status, raw key, feature branch, stopped, skipped, and verified ordinary builds', async () => {
    const setupStageOneWithoutOrdinaryReport = async (commit: string, replayPipeUuid: string) => {
      handle?.close();
      handle = await createTestDb();
      await seedDedicatedChallenge(handle);
      const { db } = handle;
      const bridge = createBridgeService({
        db,
        llm: dummyLlm,
        permissions: perms,
        productApi: makeProductApi(),
        secrets: {
          getSecret: async () => SECRET,
          setSecret: async () => undefined,
          getWebTriggerUrl: async () => 'https://example.webtrigger.atlassian.app/cc',
        },
      });
      const post = makeSignedPost(bridge);
      const evidence = createEvidenceService(db);

      const rel = await post('lookup.relevance', {
        repo: 'ws/close-call-demo',
        commit,
        changedPaths: ['tests/test_operations.py'],
      });
      const runId = (rel.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;
      await post('report.replay_result', {
        runId,
        repo: 'ws/close-call-demo',
        commit,
        pipelineUuid: replayPipeUuid,
        steps: [
          {
            versionKey: 'original',
            path: 'normal',
            patchDidNotApply: false,
            testsSelected: FOUR_TESTS,
            failedTests: ['tests.test_operations::test_retry_and_second_shipment_ledger_entries'],
          },
          {
            versionKey: 'overcorrection',
            path: 'normal',
            patchDidNotApply: false,
            testsSelected: FOUR_TESTS,
            failedTests: ['tests.test_operations::test_retry_and_second_shipment_ledger_entries'],
          },
          {
            versionKey: 'corrected',
            path: 'normal',
            patchDidNotApply: false,
            testsSelected: FOUR_TESTS,
            failedTests: [],
          },
        ],
      });
      return { post, evidence };
    };

    // Case 1 (control): Only a replay status with its resolved UUID -> Unknown
    {
      const { post, evidence } = await setupStageOneWithoutOrdinaryReport('c_case_1', '{pipe-replay-c1}');
      await post('signal.build_status', {
        repo: 'ws/close-call-demo',
        branch: 'main',
        commit: 'c_case_1',
        state: 'SUCCESSFUL',
        pipelineUuid: '{pipe-replay-c1}',
      });
      const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
      const rev = inv?.revisions.find((r) => r.commitSha === 'c_case_1');
      expect(rev?.normalBuildPassed).toBeNull();
      expect(rev?.ordinaryBuildState).toBeNull();
    }

    // Case 2a: Only the raw build key "-12345" before replay identification -> Unknown
    {
      const { post, evidence } = await setupStageOneWithoutOrdinaryReport('c_case_2a', '{pipe-replay-c2a}');
      await post('signal.build_status', {
        repo: 'ws/close-call-demo',
        branch: 'main',
        commit: 'c_case_2a',
        state: 'SUCCESSFUL',
        pipelineUuid: '-12345',
      });
      const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
      const rev = inv?.revisions.find((r) => r.commitSha === 'c_case_2a');
      expect(rev?.normalBuildPassed).toBeNull();
      expect(rev?.ordinaryTotalCases).toBeNull();
    }

    // Case 2b: Successful feature branch on the same commit -> Unknown
    {
      const { post, evidence } = await setupStageOneWithoutOrdinaryReport('c_case_2b', '{pipe-replay-c2b}');
      await post('signal.build_status', {
        repo: 'ws/close-call-demo',
        branch: 'feature/experimental-retry',
        commit: 'c_case_2b',
        state: 'SUCCESSFUL',
        pipelineUuid: '{pipe-feature-c2b}',
        isConfiguredMainBranch: false,
      });
      await post('report.test_report', {
        repo: 'ws/close-call-demo',
        branch: 'feature/experimental-retry',
        commit: 'c_case_2b',
        pipelineUuid: '{pipe-feature-c2b}',
        totalCases: 1,
        cases: [
          {
            id: 'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
            status: 'passed',
          },
        ],
        passedCases: 1,
        skippedCases: 0,
        buildState: 'SUCCESSFUL',
        isConfiguredMainBranch: false,
      });
      const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
      const rev = inv?.revisions.find((r) => r.commitSha === 'c_case_2b');
      expect(rev?.normalBuildPassed).toBeNull();
      expect(rev?.ordinaryBuildState).toBeNull();
    }

    // Case 3: Stopped pipeline with one passing case -> Stopped (normalBuildPassed null, NEVER 1 of 1 passed)
    {
      const { post, evidence } = await setupStageOneWithoutOrdinaryReport('c_case_3', '{pipe-replay-c3}');
      await post('report.test_report', {
        repo: 'ws/close-call-demo',
        branch: 'main',
        commit: 'c_case_3',
        pipelineUuid: '{pipe-stopped-c3}',
        totalCases: 1,
        cases: [
          {
            id: 'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
            status: 'passed',
          },
        ],
        passedCases: 1,
        skippedCases: 0,
        buildState: 'STOPPED',
        isConfiguredMainBranch: true,
      });
      const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
      const rev = inv?.revisions.find((r) => r.commitSha === 'c_case_3');
      expect(rev?.normalBuildPassed).toBeNull();
      expect(rev?.ordinaryBuildState).toBe('STOPPED');
    }

    // Case 4: Successful pipeline with its only test skipped -> succeeded, 1 skipped, 0 confirmed passes
    {
      const { post, evidence } = await setupStageOneWithoutOrdinaryReport('c_case_4', '{pipe-replay-c4}');
      await post('report.test_report', {
        repo: 'ws/close-call-demo',
        branch: 'main',
        commit: 'c_case_4',
        pipelineUuid: '{pipe-skipped-c4}',
        totalCases: 1,
        cases: [
          {
            id: 'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
            status: 'skipped',
          },
        ],
        passedCases: 0,
        skippedCases: 1,
        buildState: 'SUCCESSFUL',
        isConfiguredMainBranch: true,
      });
      const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
      const rev = inv?.revisions.find((r) => r.commitSha === 'c_case_4');
      expect(rev?.normalBuildPassed).toBe(true);
      expect(rev?.ordinaryBuildState).toBe('SUCCESSFUL');
      expect(rev?.ordinaryTotalCases).toBe(1);
      expect(rev?.ordinaryPassedCases).toBe(0);
      expect(rev?.ordinarySkippedCases).toBe(1);
    }

    // Case 5 (control): Verified ordinary build with one passing test -> complete all-pass evidence (1 of 1 passed)
    {
      const { post, evidence } = await setupStageOneWithoutOrdinaryReport('c_case_5', '{pipe-replay-c5}');
      await post('report.test_report', {
        repo: 'ws/close-call-demo',
        branch: 'main',
        commit: 'c_case_5',
        pipelineUuid: '{pipe-ok-c5}',
        totalCases: 1,
        cases: [
          {
            id: 'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
            status: 'passed',
          },
        ],
        passedCases: 1,
        skippedCases: 0,
        buildState: 'SUCCESSFUL',
        isConfiguredMainBranch: true,
      });
      const inv = await evidence.investigateProtectionLoss('01HOLE_LIVE_01');
      const rev = inv?.revisions.find((r) => r.commitSha === 'c_case_5');
      expect(rev?.normalBuildPassed).toBe(true);
      expect(rev?.ordinaryBuildState).toBe('SUCCESSFUL');
      expect(rev?.ordinaryTotalCases).toBe(1);
      expect(rev?.ordinaryPassedCases).toBe(1);
      expect(rev?.ordinarySkippedCases).toBe(0);
    }
  });
});
