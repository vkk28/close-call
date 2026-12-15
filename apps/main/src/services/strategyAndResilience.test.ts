import { afterEach, describe, expect, it } from 'vitest';
import {
  aggregateDefenseMap,
  signBridgeRequest,
  type AggregateCloseCallInput,
  type AggregateHoleInput,
} from '@close-call/core';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createStrategyService } from './strategyService';
import { createEvidenceService } from './evidenceService';
import { createMapService } from './mapService';
import { createActionService } from './actionService';
import { createBridgeService } from './bridgeService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';
import type { LlmRunner } from '../platform/llm';
import type { JobManager } from '../platform/jobs';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

function makePerms(): PermissionGate {
  return {
    resolveIssue: async () => ({ id: '101', projectId: '1', projectKey: 'BILL' }),
    visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
    isViewerInTeam: async () => true,
    canCreateJiraComponent: async () => true,
  };
}

function makeProductApi(overrides?: Partial<ProductApiClient>): ProductApiClient {
  return {
    getJiraIssueAsApp: async () => null,
    getJiraCommentAsApp: async () => null,
    getConfluenceCommentAsApp: async () => null,
    getUserDisplayName: async (id) => id,
    createWorkItemAsUser: async () => ({ id: '8001', key: 'BILL-801' }),
    createJiraComponentAsUser: async () => null,
    addJiraCommentAsUser: async () => 'c1',
    addGenericNoticeCommentAsApp: async () => 'c2',
    listProjectVersionsAsApp: async () => [],
    searchJiraIssuesAsApp: async () => [],
    searchJiraIssuesAsUser: async () => [
      {
        id: '9001',
        key: 'BILL-901',
        summary: 'Update billing-retry backoff interval',
        descriptionText: 'Modifies src/billing/retry.ts',
        labels: [],
        components: [],
      },
    ],
    searchConfluencePagesAsUser: async () => [],
    createConfluenceDraftAsApp: async () => null,
    ...overrides,
  };
}

const dummyLlm: LlmRunner = {
  callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'budget_exhausted' }),
};

const dummyJobs: JobManager = {
  createJob: async () => ({ jobId: 'job1', channel: 'ch1', realtimeToken: null }),
  updateJob: async () => undefined,
  enqueue: async () => undefined,
};

async function seedCoreScenario(handle: TestDbHandle) {
  const { db } = handle;
  await db.execute(
    `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
     VALUES ('01AREA_STRAT_1', 'BILL', 'billing-retry', NULL, '["src/billing/"]', 'acc_a', '2026-04-01 00:00:00.000')`,
  );
  await db.execute(
    `INSERT INTO close_calls
     (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
      path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
      occurred_at, confirmed_at, created_at, updated_at, is_demo)
     VALUES ('01CC_STRAT_001', 'BILL', '101', '01AREA_STRAT_1', ?,
             'Duplicate charge when webhook retries', 'money', ?, ?, 'confirmed', NULL, 'explicit',
             0, 0, 0.9, NULL, '2026-12-10 00:00:00.000', '2026-12-10 00:05:00.000',
             '2026-12-10 00:00:00.000', '2026-12-10 00:05:00.000', 0)`,
    [
      DEFAULT_FV_IDS['retry_idempotency']!,
      DEFAULT_LAYER_IDS['human_review']!,
      JSON.stringify([
        { layerId: DEFAULT_LAYER_IDS['tests']!, outcome: 'passed' },
        { layerId: DEFAULT_LAYER_IDS['human_review']!, outcome: 'stopped' },
      ]),
    ],
  );
  await db.execute(
    `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
     VALUES ('01SRC_STRAT_1', '01CC_STRAT_001', 'thanks', 'jira', 'jira:issue:101', 'hash_strat_1', 'acc_a', '2026-04-02 00:00:00.000', '{}', '2026-04-02 00:00:00.000')`,
  );
  await db.execute(
    `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
     VALUES ('01HOLE_STRAT_001', '01CC_STRAT_001', ?, '01AREA_STRAT_1', ?, 'test_work_item', NULL, '2026-04-02 00:10:00.000', 0)`,
    [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!],
  );
  await db.execute(
    `INSERT INTO challenges (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
     VALUES ('01CH_STRAT_001', '01HOLE_STRAT_001', 1, 'acc_a', 'active',
             '[{"label":"Duplicate retry","sequence":["A","A"],"expected":["A"]},{"label":"Split shipment","sequence":["A","B"],"expected":["A","B"]}]',
             '[{"key":"original","expect":"fail","intendedTests":["tests/test_retry.py::test_dup"]},{"key":"overcorrection","expect":"fail","intendedTests":["tests/test_retry.py::test_split"]},{"key":"corrected","expect":"pass","intendedTests":[]}]',
             '{"repoRef":"ws/billing","paths":["src/billing/"]}', '{}',
             '2026-04-02 00:15:00.000', '2026-04-02 00:15:00.000', 0)`,
  );
  await db.execute(
    `INSERT INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
     VALUES ('01SG_STRAT_001', '01HOLE_STRAT_001', 'test', 'tests/test_retry.py::test_dup', 'ws/billing', '2026-04-02 00:15:00.000')`,
  );
  await db.execute(
    `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
     VALUES ('01SG_STRAT_001', 'protected', 'Baseline pass', '2026-04-02 01:00:00.000', NULL, '2026-04-02 01:00:00.000', '{}')`,
  );
  await db.execute(
    `INSERT INTO citation_refs (owner_kind, owner_id, source_ref, source_version)
     VALUES ('challenge', '01CH_STRAT_001', 'confluence:page:7001', 1)`,
  );
}

describe('Strategy services: decision drift, dependency intelligence, readiness, and abandoned job recovery', () => {
  it('distinguishes editorial Confluence edits from substantive policy revisions', async () => {
    handle = await createTestDb();
    await seedCoreScenario(handle);
    const { db } = handle;
    const strategy = createStrategyService({
      db,
      permissions: makePerms(),
      productApi: makeProductApi(),
    });

    // 1. Editorial edit -> confirm_editorial preserves prior verified protection!
    await db.execute(
      "UPDATE safeguard_status SET status = 'needs_recheck' WHERE safeguard_id = '01SG_STRAT_001'",
    );
    await db.execute(
      "UPDATE challenges SET status = 'needs_owner_review' WHERE id = '01CH_STRAT_001'",
    );
    const ed = await strategy.recordDecisionDriftOnPageUpdate({
      pageId: '7001',
      pageVersion: 2,
      previousText: 'Orders must never duplicate captures.',
      currentText: 'Customer orders must never duplicate captures in billing.',
    });
    expect(ed.eventsCreated).toBe(1);
    const events1 = await strategy.getDecisionDriftEvents('acc_a', 'BILL');
    expect(events1[0]!.classification).toBe('editorial');

    const resEd = await strategy.reviewDecisionDrift('acc_a', {
      driftId: events1[0]!.id,
      action: 'confirm_editorial',
    });
    expect(resEd.status).toBe('editorial_dismissed');
    expect(resEd.newChallengeRevision).toBeNull();
    const sgAfterEd = await db.queryOne<{ status: string }>(
      "SELECT status FROM safeguard_status WHERE safeguard_id = '01SG_STRAT_001'",
    );
    expect(sgAfterEd?.status).toBe('protected');

    // 2. Substantive policy edit -> approve_revision creates revision 2 & marks safeguards needs_recheck
    const sub = await strategy.recordDecisionDriftOnPageUpdate({
      pageId: '7001',
      pageVersion: 3,
      previousText: 'Orders allow only a single capture per order.',
      currentText: 'Orders allow multiple independent split shipment captures per order.',
    });
    expect(sub.eventsCreated).toBe(1);
    const events2 = await strategy.getDecisionDriftEvents('acc_a', 'BILL');
    const pendingSub = events2.find((e) => e.status === 'pending_review')!;
    expect(pendingSub.classification).toBe('substantive');
    expect(pendingSub.proposedExamples).toHaveLength(2);

    const resSub = await strategy.reviewDecisionDrift('acc_a', {
      driftId: pendingSub.id,
      action: 'approve_revision',
    });
    expect(resSub.status).toBe('revision_approved');
    expect(resSub.newChallengeRevision).toBe(2);
    expect(resSub.revalidationQueued).toBe(false);

    const sgAfterSub = await db.queryOne<{ status: string }>(
      "SELECT status FROM safeguard_status WHERE safeguard_id = '01SG_STRAT_001'",
    );
    expect(sgAfterSub?.status).toBe('needs_recheck');
    const oldCh = await db.queryOne<{ status: string }>(
      "SELECT status FROM challenges WHERE id = '01CH_STRAT_001'",
    );
    expect(oldCh?.status).toBe('retired');
  });

  it('builds dependency intelligence with open Jira work at risk and truthful readiness status', async () => {
    handle = await createTestDb();
    await seedCoreScenario(handle);
    const { db } = handle;
    // Mark safeguard protection_lost so open Jira issue BILL-901 surfaces as openWorkAtRisk
    await db.execute(
      "UPDATE safeguard_status SET status = 'protection_lost', reason = 'Tests dropped' WHERE safeguard_id = '01SG_STRAT_001'",
    );

    const strategy = createStrategyService({
      db,
      permissions: makePerms(),
      productApi: makeProductApi(),
      graphTransport: {
        execute: async () => ({ status: 200, body: { errors: [{ message: 'scope_missing' }] } }),
      },
      secrets: {
        getSecret: async () => undefined,
        setSecret: async () => undefined,
        getWebTriggerUrl: async () => null,
      },
    });

    const dep = await strategy.getDependencyIntelligence('acc_a', 'BILL');
    expect(dep.graphAvailable).toBe(false);
    expect(dep.graphFallbackNotice).toBeTruthy();
    expect(dep.openWorkAtRisk).toHaveLength(1);
    expect(dep.openWorkAtRisk[0]!).toMatchObject({
      issueKey: 'BILL-901',
      safeguardStatus: 'protection_lost',
    });

    const readiness = await strategy.getReadinessStatus();
    expect(readiness.hasRealRecords).toBe(true);
    expect(readiness.capabilities.find((c) => c.key === 'bitbucket_verification')?.status).toBe(
      'setup_required',
    );
    expect(readiness.capabilities.find((c) => c.key === 'sample_challenges')?.status).toBe('ready');
    expect(readiness.capabilities.find((c) => c.key === 'teamwork_graph')?.status).toBe(
      'available',
    );
    // Once a Graph probe records unhealthy status, readiness flips to fallback_active
    await db.execute(
      `INSERT INTO graph_health (job_key, healthy, checked_at, details)
       VALUES ('owning_teams', 0, '2026-04-10 10:00:00.000', '{"error":"scope_missing"}')`,
    );
    const readinessFallback = await strategy.getReadinessStatus();
    expect(
      readinessFallback.capabilities.find((c) => c.key === 'teamwork_graph')?.status,
    ).toBe('fallback_active');

    // Saved bridge secret + URL WITHOUT any CI replay/test report must report 'configured' (not 'ready' or 'verified')
    const strategyConfigured = createStrategyService({
      db,
      permissions: makePerms(),
      productApi: makeProductApi(),
      secrets: {
        getSecret: async () => 'k'.repeat(43),
        setSecret: async () => undefined,
        getWebTriggerUrl: async () => 'https://example.webtrigger.atlassian.app/public/x',
      },
    });
    const rConfigured = await strategyConfigured.getReadinessStatus();
    const bbConfigured = rConfigured.capabilities.find((c) => c.key === 'bitbucket_verification');
    expect(bbConfigured?.status).toBe('configured');
    expect(bbConfigured?.docsPath).toBe('snippets/README.md');
    expect(bbConfigured?.owner).toBeTruthy();

    // Once an actual normal-build test report arrives, Bitbucket verification upgrades to 'verified'
    await db.execute(
      `INSERT INTO test_report_checks
       (id, repo_ref, branch, commit_sha, pipeline_uuid, total_cases, present, missing, failed, checked_at)
       VALUES ('01TRC_RDY_1', 'ws/billing', 'main', 'sha_rdy', '{pipe-rdy}', 2, '[]', '[]', '[]', '2026-12-10 05:00:00.000')`,
    );
    const rVerified = await strategyConfigured.getReadinessStatus();
    expect(
      rVerified.capabilities.find((c) => c.key === 'bitbucket_verification')?.status,
    ).toBe('verified');
  });

  it('recovers abandoned jobs, rule checks, exposure checks, and stale queued replays without harming fresh active rows', async () => {
    handle = await createTestDb();
    await seedCoreScenario(handle);
    const { db } = handle;

    const strategy = createStrategyService({
      db,
      permissions: makePerms(),
      productApi: makeProductApi(),
    });

    const nowMs = Date.parse('2026-04-10T12:00:00Z');
    // Insert 1 stale + 1 fresh job
    await db.execute(
      `INSERT INTO jobs (id, kind, status, progress, cursor_state, requested_by, error, created_at, updated_at, finished_at)
       VALUES ('01JOB_STALE', 'backfill', 'running', '{}', NULL, 'acc_a', NULL, '2026-04-10 10:00:00.000', '2026-04-10 10:00:00.000', NULL),
              ('01JOB_FRESH', 'backfill', 'running', '{}', NULL, 'acc_a', NULL, '2026-04-10 11:55:00.000', '2026-04-10 11:55:00.000', NULL)`,
    );
    // Insert 1 stale + 1 fresh queued replay
    await db.execute(
      `INSERT INTO replays (id, challenge_id, challenge_revision, repo_ref, commit_sha, path, provenance, result, reason, per_version, created_at, finished_at)
       VALUES ('01RP_STALE', '01CH_STRAT_001', 1, 'ws/billing', 'oldsha', 'normal', 'ci_confirmed', 'queued', NULL, '{}', '2026-04-10 08:00:00.000', NULL),
              ('01RP_FRESH', '01CH_STRAT_001', 1, 'ws/billing', 'newsha', 'normal', 'ci_confirmed', 'queued', NULL, '{}', '2026-04-10 11:50:00.000', NULL)`,
    );
    // Insert 1 stale + 1 fresh exposure_check (using explicit checked_at / fresh ULID-free test)
    await db.execute(
      `INSERT INTO callbacks (id, source_close_call_id, source_project_id, lesson, proposed_fix, status, is_demo, created_at)
       VALUES ('01CB_REC_1', '01CC_STRAT_001', 'BILL', 'Lesson', NULL, 'sent', 0, '2026-04-02 00:00:00.000')`,
    );
    await db.execute(
      `INSERT INTO callback_recipients (id, callback_id, project_id, match_info, delivered_at)
       VALUES ('01CR_REC_1', '01CB_REC_1', 'REFUND', '{}', '2026-04-02 00:00:00.000')`,
    );
    await db.execute(
      `INSERT INTO exposure_checks (id, recipient_id, status, requested_by, checked_at)
       VALUES ('01EC_STALE', '01CR_REC_1', 'running', 'acc_a', '2026-04-10 09:00:00.000'),
              ('01EC_FRESH', '01CR_REC_1', 'running', 'acc_a', '2026-04-10 11:58:00.000')`,
    );

    const swept = await strategy.recoverAbandonedJobs({ nowMs });
    expect(swept).toEqual({
      recoveredJobs: 1,
      recoveredRuleChecks: 0,
      recoveredExposureChecks: 1,
      recoveredReplays: 1,
    });

    expect(
      (await db.queryOne<{ status: string }>("SELECT status FROM jobs WHERE id = '01JOB_STALE'"))
        ?.status,
    ).toBe('failed');
    expect(
      (await db.queryOne<{ status: string }>("SELECT status FROM jobs WHERE id = '01JOB_FRESH'"))
        ?.status,
    ).toBe('running');
    expect(
      (await db.queryOne<{ result: string }>("SELECT result FROM replays WHERE id = '01RP_STALE'"))
        ?.result,
    ).toBe('inconclusive');
    expect(
      (await db.queryOne<{ result: string }>("SELECT result FROM replays WHERE id = '01RP_FRESH'"))
        ?.result,
    ).toBe('queued');
    expect(
      (
        await db.queryOne<{ status: string }>(
          "SELECT status FROM safeguard_status WHERE safeguard_id = '01SG_STRAT_001'",
        )
      )?.status,
    ).toBe('inconclusive');
  });

  it('prioritizes active challenges with verification evidence in matrix selection and enforces TiDB placeholder parity', async () => {
    handle = await createTestDb();
    await seedCoreScenario(handle);
    const { db } = handle;
    const strategy = createStrategyService({
      db,
      permissions: makePerms(),
      productApi: makeProductApi(),
    });

    // Add a newer active challenge with ZERO verification rows, while older 01CH_STRAT_001 has a verification row
    await db.execute(
      `INSERT INTO challenges (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
       VALUES ('01CH_NEWER_EMPTY', '01HOLE_STRAT_001', 1, 'acc_a', 'active',
               '[{"label":"Empty case","sequence":["X"],"expected":["X"]}]',
               '[]', '{"repoRef":"ws/billing","paths":["src/billing/"]}', '{}',
               '2026-12-12 00:00:00.000', '2026-12-12 00:00:00.000', 0)`,
    );
    await strategy.recordTeamVerification('acc_a', {
      challengeId: '01CH_STRAT_001',
      projectId: 'BILL',
      teamLabel: 'Billing',
      exampleIndex: 0,
      outcome: 'passed',
      provenance: 'ci_confirmed',
      sharedApproved: true,
      commitSha: 'sha_matrix_1',
    });

    const matrix = await strategy.getCrossTeamVerificationMatrix('acc_a', 'BILL');
    expect(matrix?.challengeId).toBe('01CH_STRAT_001');

    // Guard against TiDB placeholder count mismatches
    await expect(
      db.execute('DELETE FROM areas WHERE id = ? OR project_id = ?', ['only-one-param']),
    ).rejects.toThrow(/placeholder mismatch/i);
  });
});

describe('Bridge replay recovery, weakened assertions, investigation, timeline, MCP round-trip, and scale benchmark', () => {
  it('handles lookup.pending_replays, report.replay_started, weakened assertion replay, protection loss investigation, and idempotent repair work item creation', async () => {
    handle = await createTestDb();
    await seedCoreScenario(handle);
    const { db } = handle;
    const secret = 'k'.repeat(48);

    const bridge = createBridgeService({
      db,
      llm: dummyLlm,
      permissions: makePerms(),
      productApi: makeProductApi(),
      secrets: {
        getSecret: async () => secret,
        setSecret: async () => undefined,
        getWebTriggerUrl: async () => 'https://example.webtrigger.atlassian.app/public/x',
      },
    });

    const signedPost = async (type: string, payload: unknown, nonce: string) => {
      const body = JSON.stringify({
        type,
        sentAt: new Date().toISOString(),
        payload,
      });
      const headers = signBridgeRequest(body, secret, undefined, nonce);
      const res = await bridge.handleWebTriggerRequest({ body, headers });
      return { statusCode: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> };
    };

    // 1. Trigger baseline replay via lookup.relevance, then report passing result
    const rel1 = await signedPost(
      'lookup.relevance',
      { repo: 'ws/billing', commit: 'sha_pass_01', changedPaths: ['src/billing/retry.ts'] },
      'nonce-rel-1',
    );
    expect(rel1.statusCode).toBe(200);
    const runId1 = (rel1.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;

    const rPass = await signedPost(
      'report.replay_result',
      {
        runId: runId1,
        repo: 'ws/billing',
        commit: 'sha_pass_01',
        pipelineUuid: '{pipe-pass-01}',
        steps: [
          {
            versionKey: 'original',
            path: 'normal',
            patchDidNotApply: false,
            testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
            failedTests: ['tests/test_retry.py::test_dup'],
          },
          {
            versionKey: 'overcorrection',
            path: 'normal',
            patchDidNotApply: false,
            testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
            failedTests: ['tests/test_retry.py::test_split'],
          },
          {
            versionKey: 'corrected',
            path: 'normal',
            patchDidNotApply: false,
            testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
            failedTests: [],
          },
        ],
      },
      'nonce-pass-1',
    );
    expect(rPass.statusCode).toBe(200);
    expect(rPass.body['result']).toBe('pass');

    // 2. Trigger second replay, report.replay_started, and verify lookup.pending_replays finds it
    const rel2 = await signedPost(
      'lookup.relevance',
      { repo: 'ws/billing', commit: 'sha_weak_02', changedPaths: ['tests/test_retry.py'] },
      'nonce-rel-2',
    );
    const runId2 = (rel2.body['challengesToReplay'] as Array<{ runId: string }>)[0]!.runId;

    const rStarted = await signedPost(
      'report.replay_started',
      {
        runId: runId2,
        repo: 'ws/billing',
        commit: 'sha_weak_02',
        pipelineUuid: '{pipe-weak-02}',
      },
      'nonce-start-2',
    );
    expect(rStarted.statusCode).toBe(200);
    expect(rStarted.body['accepted']).toBe(true);

    const pending = await signedPost(
      'lookup.pending_replays',
      { repo: 'ws/billing' },
      'nonce-pending-3',
    );
    expect(pending.statusCode).toBe(200);
    const pendingList = pending.body['pendingReplays'] as Array<{
      runId: string;
      pipelineUuid: string;
    }>;
    expect(pendingList).toHaveLength(1);
    expect(pendingList[0]).toMatchObject({ runId: runId2, pipelineUuid: '{pipe-weak-02}' });

    // 3. Report weakened-assertion miss (ALL expected tests STILL selected, yet original passed!)
    const weakPayload = {
      runId: runId2,
      repo: 'ws/billing',
      commit: 'sha_weak_02',
      pipelineUuid: '{pipe-weak-02}',
      steps: [
        {
          versionKey: 'original',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
          failedTests: [],
        },
        {
          versionKey: 'overcorrection',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
          failedTests: ['tests/test_retry.py::test_split'],
        },
        {
          versionKey: 'corrected',
          path: 'normal',
          patchDidNotApply: false,
          testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
          failedTests: [],
        },
      ],
    };
    const rWeak = await signedPost('report.replay_result', weakPayload, 'nonce-weak-4');
    expect(rWeak.statusCode).toBe(200);
    expect(rWeak.body['result']).toBe('miss');
    expect(String(rWeak.body['reason'])).toContain('assertion weakened');

    // Duplicate delivery for already-completed replay is rejected cleanly
    const rDup = await signedPost('report.replay_result', weakPayload, 'nonce-weak-dup-5');
    expect(rDup.statusCode).toBe(200);
    expect(rDup.body['accepted']).toBe(false);

    // 4. Investigation pinpoints assertion_weakened transition between sha_pass_01 -> sha_weak_02
    // Without independent test_report_checks rows, normalBuildPassed must be null (Ordinary build unknown)
    const evidence = createEvidenceService(db);
    const invUnknown = await evidence.investigateProtectionLoss('01HOLE_STRAT_001');
    expect(invUnknown?.challengeRevision).toBe(1);
    expect(invUnknown?.revisions.every((r) => r.normalBuildPassed === null)).toBe(true);
    expect(invUnknown?.transitions[0]?.summary).not.toContain('between two successful builds');

    // Partial watched-only test_report_checks with no explicit ordinary build status must leave normalBuildPassed null
    await db.execute(
      `INSERT INTO test_report_checks
       (id, repo_ref, branch, commit_sha, pipeline_uuid, total_cases, present, missing, failed, checked_at)
       VALUES ('01TRC_PARTIAL', 'ws/billing', 'main', 'sha_pass_01', '{pipe-partial-01}', 5, '["tests/test_retry.py::test_dup"]', '[]', '[]', '2026-12-10 00:30:00.000')`,
    );
    const invPartial = await evidence.investigateProtectionLoss('01HOLE_STRAT_001');
    expect(invPartial?.revisions.every((r) => r.normalBuildPassed === null)).toBe(true);

    // Once complete verified ordinary test reports exist for both commits (distinct from replay pipelines), normalBuildPassed becomes true
    await db.execute(
      `INSERT INTO test_report_checks
       (id, repo_ref, branch, commit_sha, pipeline_uuid, total_cases, present, missing, failed, checked_at)
       VALUES ('01TRC_1', 'ws/billing', 'main', 'sha_pass_01', '{pipe-ord-pass-01}', 2, '["tests/test_retry.py::test_dup","tests/test_retry.py::test_split"]', '[]', '[]', '2026-12-10 01:00:00.000'),
              ('01TRC_2', 'ws/billing', 'main', 'sha_weak_02', '{pipe-ord-weak-02}', 2, '["tests/test_retry.py::test_dup","tests/test_retry.py::test_split"]', '[]', '[]', '2026-12-10 02:00:00.000')`,
    );
    const inv = await evidence.investigateProtectionLoss('01HOLE_STRAT_001');
    expect(inv?.mechanism).toBe('assertion_weakened');
    expect(inv?.revisions.every((r) => r.normalBuildPassed === true)).toBe(true);
    expect(inv?.transitions).toHaveLength(1);
    expect(inv?.transitions[0]).toMatchObject({
      kind: 'lost',
      fromCommit: 'sha_pass_01',
      toCommit: 'sha_weak_02',
      mechanism: 'assertion_weakened',
    });

    // 5. HoleDetail includes claimCard showing Lost state
    const detail = await evidence.getHoleDetail('01HOLE_STRAT_001');
    expect(detail?.claimCard?.currentState).toBe('lost');
    expect(detail?.claimCard?.originalDefect).toBe('survived');

    // 6. Create Jira repair work item (human-triggered) & verify idempotency on second click
    let createCalls = 0;
    const api = makeProductApi({
      createWorkItemAsUser: async () => {
        createCalls += 1;
        return { id: '8001', key: 'BILL-801' };
      },
    });
    const rep1 = await evidence.createRepairWorkItem('acc_a', '01HOLE_STRAT_001', api);
    expect(rep1).toEqual({ holeId: '01HOLE_STRAT_001', issueKey: 'BILL-801', created: true });
    const rep2 = await evidence.createRepairWorkItem('acc_a', '01HOLE_STRAT_001', api);
    expect(rep2).toEqual({ holeId: '01HOLE_STRAT_001', issueKey: 'BILL-801', created: false });
    expect(createCalls).toBe(1);

    // 7. Map service returns traceableCloseCalls + pattern timeline
    const mapSvc = createMapService({ db, permissions: makePerms() });
    const map = await mapSvc.getDefenseMap('acc_a', { projectId: 'BILL', windowDays: 90 });
    expect(map.traceableCloseCalls).toHaveLength(1);

    const timeline = await mapSvc.getPatternTimeline('acc_a', { projectId: 'BILL' });
    expect(timeline.events.length).toBeGreaterThanOrEqual(2);
    expect(timeline.currentStatus).toBe('protection_lost');
  });

  it('completes the full IDE MCP round-trip (query_org_memory -> preflight -> fire drill -> confirm) and handles scale cleanly', async () => {
    handle = await createTestDb();
    await seedCoreScenario(handle);
    const { db } = handle;
    const actions = createActionService({
      db,
      permissions: makePerms(),
      llm: dummyLlm,
      jobs: dummyJobs,
      productApi: makeProductApi(),
    });

    // 1. IDE MCP query_org_memory
    const mem = await actions.queryOrgMemory('acc_dev', {
      projectKey: 'BILL',
      area: 'billing-retry',
      file: 'src/billing/retry.ts',
      question: 'Why did duplicate payment retry happen?',
    });
    expect(mem.confirmedLessons).toHaveLength(1);
    expect(mem.behavioralConstraints).toHaveLength(1);
    expect(mem.smallestCounterexample?.sequence).toEqual(['A', 'A', 'B']);
    expect(mem.activeChallengeId).toBe('01CH_STRAT_001');

    // 2. Rovo investigate_change_risk with rich findings vs unknown area (insufficient evidence)
    const rich = await actions.investigateChangeRisk('acc_dev', {
      query: 'Investigate billing-retry change',
      projectKey: 'BILL',
      area: 'billing-retry',
    });
    expect(rich.insufficientEvidence).toBe(false);
    expect(rich.findings.length).toBeGreaterThanOrEqual(1);

    const emptyScope = await actions.investigateChangeRisk('acc_dev', {
      query: 'Investigate nonexistent-service',
      area: 'nonexistent-service',
    });
    expect(emptyScope.insufficientEvidence).toBe(true);
    expect(emptyScope.insufficientEvidenceReason).toContain("don't establish enough evidence");

    // 3. Fire drill start -> complete -> confirm round-trip
    const started = await actions.startFireDrill('acc_dev', {
      challengeId: mem.activeChallengeId!,
      repo: 'ws/billing',
      baseRevision: 'abc9999',
    });
    const receipt = await actions.completeFireDrill('acc_dev', {
      token: started.token,
      path: 'local',
      commit: 'abc9999',
      results: JSON.stringify({
        original: {
          testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
          outcome: 'fail',
          failedTests: ['tests/test_retry.py::test_dup'],
          excerpt: 'AA != A',
        },
        overcorrection: {
          testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
          outcome: 'fail',
          failedTests: ['tests/test_retry.py::test_split'],
          excerpt: 'A != AB',
        },
        corrected: {
          testsSelected: ['tests/test_retry.py::test_dup', 'tests/test_retry.py::test_split'],
          outcome: 'pass',
          failedTests: [],
          excerpt: '2 passed',
        },
      }),
    });
    expect(receipt.outcome).toBe('demonstrated');
    await actions.drillService.confirmDrill('acc_lead', receipt.drillId);

    const explained = await actions.explainHole('acc_dev', { holeId: '01HOLE_STRAT_001' });
    expect(explained.claimCard?.historicalMilestones.some((m) => m.label === 'demonstrated')).toBe(
      true,
    );

    // 4. Scale & performance test: 500 close calls and 200 holes aggregated cleanly (< 500ms)
    const layers = [
      { id: 'L1', keyName: 'tests', name: 'Tests', kind: 'automated' as const, ordinal: 1, active: true },
      { id: 'L2', keyName: 'human_review', name: 'Review', kind: 'human' as const, ordinal: 2, active: true },
      { id: 'L3', keyName: 'staging', name: 'Staging', kind: 'operational' as const, ordinal: 3, active: true },
    ];
    const vectors = [
      { id: 'V1', keyName: 'retry', name: 'Retry', description: 'Retry', active: true },
      { id: 'V2', keyName: 'boundary', name: 'Boundary', description: 'Boundary', active: true },
      { id: 'V3', keyName: 'dst', name: 'DST', description: 'DST', active: true },
      { id: 'V4', keyName: 'auth', name: 'Auth', description: 'Auth', active: true },
    ];
    const closeCalls: AggregateCloseCallInput[] = [];
    for (let i = 0; i < 500; i += 1) {
      closeCalls.push({
        id: `CC_${i}`,
        areaId: null,
        faultVectorId: vectors[i % vectors.length]!.id,
        impactClass: 'money',
        saveLayerId: i % 3 === 0 ? 'L1' : 'L2',
        path: [
          { layerId: 'L1', outcome: i % 3 === 0 ? 'stopped' : 'passed' },
          { layerId: 'L2', outcome: i % 3 === 0 ? 'not_applicable' : 'stopped' },
        ],
        agentAuthored: false,
        aiReviewPassed: null,
        catcherKey: null,
        catcherName: null,
        catcherHidden: false,
        confidential: false,
        isDemo: false,
        demoCatcherName: null,
      });
    }
    const holes: AggregateHoleInput[] = Array.from({ length: 200 }, (_, i) => ({
      id: `H_${i}`,
      closeCallId: `CC_${i}`,
      areaId: null,
      faultVectorId: vectors[i % vectors.length]!.id,
      layerId: 'L1',
      patchedAt: i % 2 === 0 ? '2026-04-01T00:00:00Z' : null,
      demonstratedAt: i % 4 === 0 ? '2026-04-02T00:00:00Z' : null,
      observedAt: null,
      safeguardStatuses: [i % 5 === 0 ? ('protection_lost' as const) : ('protected' as const)],
      isDemo: false,
    }));

    const t0 = performance.now();
    const aggregated = aggregateDefenseMap({
      projectId: 'SCALE',
      areaId: null,
      areaName: null,
      windowDays: 90,
      minCellCount: 3,
      minMapCount: 10,
      concentrationThreshold: 0.6,
      layers,
      faultVectors: vectors,
      closeCalls,
      escapes: [],
      holes,
      protectionLostCards: [],
      restrictedCount: 0,
      viewerInTeam: true,
    });
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(500);
    expect(aggregated.totals.recordedCloseCalls).toBe(500);
    expect(aggregated.cells.length).toBeGreaterThanOrEqual(12);
    expect(aggregated.cells.some((c) => c.protectionStatus === 'protection_lost')).toBe(true);
  });
});
