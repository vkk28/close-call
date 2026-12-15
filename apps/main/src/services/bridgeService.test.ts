import { afterEach, describe, expect, it } from 'vitest';
import { hasNoGraphData, signBridgeRequest } from '@close-call/core';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createBridgeService, type SecretStore } from './bridgeService';
import { createDrillService } from './drillService';
import { createEvidenceService } from './evidenceService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

describe('M5 signed Bitbucket bridge, test-report watch, replay lifecycle, and guardrail files', () => {
  it('enforces HMAC, timestamp window, nonce replay rejection, no graph data, and full protection-lost/recovery lifecycle', async () => {
    handle = await createTestDb();
    const { db } = handle;

    const secretMap = new Map<string, string>();
    const secrets: SecretStore = {
      getSecret: async (k) => secretMap.get(k),
      setSecret: async (k, v) => {
        secretMap.set(k, v);
      },
      getWebTriggerUrl: async () => 'https://example.webtrigger.atlassian.app/public/test',
    };

    const mockLlm: LlmRunner = {
      callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'unused' }),
    };
    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };
    const productApi: ProductApiClient = {
      getJiraIssueAsApp: async () => null,
      getJiraCommentAsApp: async () => null,
      getConfluenceCommentAsApp: async () => null,
      getUserDisplayName: async () => 'Priya',
      createWorkItemAsUser: async () => null,
      createJiraComponentAsUser: async () => null,
      addJiraCommentAsUser: async () => null,
      addGenericNoticeCommentAsApp: async () => null,
      listProjectVersionsAsApp: async () => [],
      searchJiraIssuesAsApp: async () => [],
      searchJiraIssuesAsUser: async () => [],
      searchConfluencePagesAsUser: async () => [],
      createConfluenceDraftAsApp: async () => null,
    };

    const bridge = createBridgeService({ db, llm: mockLlm, permissions, productApi, secrets });
    const drills = createDrillService(db);
    const evidence = createEvidenceService(db);

    const rotated = await bridge.rotateBridgeSecret('acc_admin');
    const secret = rotated.secret;
    expect(secret.length).toBeGreaterThan(20);

    // Seed close call, hole, safeguard, and active challenge
    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES ('01CC_M5_000000000000000001', 'BILL', '10101', NULL, ?,
               'Duplicate charge on renewal retry', 'money', ?, '[]', 'confirmed', NULL, 'explicit',
               1, 1, 0.9, NULL, '2026-12-10 00:00:00.000', '2026-12-10 00:01:00.000',
               '2026-12-10 00:00:00.000', '2026-12-10 00:01:00.000', 0)`,
      [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!],
    );
    await db.execute(
      `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
       VALUES ('01HOLE_M5_0000000000000001', '01CC_M5_000000000000000001', ?, NULL, ?, 'test_work_item', 'BILL-312', '2026-12-10 00:02:00.000', 0)`,
      [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!],
    );

    const T_TOTAL = 'tests.test_total.Totals::test_total';
    const T_RETRY = 'tests.test_operations.Operations::test_retry';
    const T_SECOND = 'tests.test_operations.Operations::test_second';
    const T_BOTH = 'tests.test_operations.Operations::test_both';

    await drills.proposeChallenge('acc_admin', {
      holeId: '01HOLE_M5_0000000000000001',
      examples: [
        { label: 'Retry A', sequence: ['A', 'A'], expected: ['A'] },
        { label: 'Split B', sequence: ['A', 'B'], expected: ['A', 'B'] },
      ],
      versions: [
        { key: 'original', expect: 'fail', intendedTests: [T_RETRY, T_BOTH] },
        { key: 'overcorrection', expect: 'fail', intendedTests: [T_TOTAL, T_SECOND, T_BOTH] },
        { key: 'corrected', expect: 'pass', intendedTests: [] },
      ],
      scope: { repoRef: 'ws/demo-billing', paths: ['ledger.py', 'tests/'] },
    });

    const postSigned = async (
      envelope: Record<string, unknown>,
      override?: { secret?: string; ts?: number; nonce?: string },
    ) => {
      const body = JSON.stringify(envelope);
      const headers = signBridgeRequest(
        body,
        override?.secret ?? secret,
        override?.ts,
        override?.nonce,
      );
      return bridge.handleWebTriggerRequest({ body, headers });
    };

    // Security 1: Bad signature -> 401
    const badSig = await postSigned(
      { type: 'lookup.safeguards', sentAt: new Date().toISOString(), payload: { repo: 'ws/demo-billing' } },
      { secret: 'wrong-secret' },
    );
    expect(badSig.statusCode).toBe(401);

    // Security 2: Old timestamp (>300s) -> 401
    const oldTs = await postSigned(
      { type: 'lookup.safeguards', sentAt: new Date().toISOString(), payload: { repo: 'ws/demo-billing' } },
      { ts: Math.floor(Date.now() / 1000) - 600 },
    );
    expect(oldTs.statusCode).toBe(401);

    // Security 3: Reused nonce -> first succeeds, second 401
    const reuseNonce = 'deadbeef1234567890abcdef';
    const firstLookup = await postSigned(
      { type: 'lookup.safeguards', sentAt: new Date().toISOString(), payload: { repo: 'ws/demo-billing' } },
      { nonce: reuseNonce },
    );
    expect(firstLookup.statusCode).toBe(200);
    expect(hasNoGraphData(JSON.parse(firstLookup.body))).toBe(true);

    const replayLookup = await postSigned(
      { type: 'lookup.safeguards', sentAt: new Date().toISOString(), payload: { repo: 'ws/demo-billing' } },
      { nonce: reuseNonce },
    );
    expect(replayLookup.statusCode).toBe(401);

    const race = await Promise.all([1, 2].map(() => postSigned(
      { type: 'lookup.safeguards', sentAt: new Date().toISOString(), payload: { repo: 'ws/demo-billing' } },
      { nonce: 'concurrent-nonce' },
    )));
    expect(race.map((res) => res.statusCode).sort()).toEqual([200, 401]);

    const duplicateReport = await postSigned({
      type: 'report.test_report',
      sentAt: new Date().toISOString(),
      payload: {
        repo: 'ws/demo-billing', branch: 'main', commit: 'sha1000', pipelineUuid: 'ambiguous',
        totalCases: 2, cases: [{ id: T_TOTAL, status: 'failed' }, { id: T_TOTAL, status: 'passed' }],
      },
    });
    expect(JSON.parse(duplicateReport.body).accepted).toBe(false);
    expect(await db.queryRows('SELECT id FROM test_report_checks')).toHaveLength(0);

    // Step 1: Safeguard tests appear and pass in main-branch report -> Patched (ci_confirmed) & protected
    const reportPass = await postSigned({
      type: 'report.test_report',
      sentAt: new Date().toISOString(),
      payload: {
        repo: 'ws/demo-billing',
        branch: 'main',
        commit: 'sha1000',
        pipelineUuid: 'pipe-1',
        totalCases: 4,
        cases: [
          { id: T_TOTAL, status: 'passed' },
          { id: T_RETRY, status: 'passed' },
          { id: T_SECOND, status: 'passed' },
          { id: T_BOTH, status: 'passed' },
        ],
      },
    });
    expect(reportPass.statusCode).toBe(200);
    const hole1 = await evidence.getHoleDetail('01HOLE_M5_0000000000000001');
    expect(hole1?.patchedAt).toBeTruthy();
    expect(hole1?.evidence.some((e) => e.label === 'patched' && e.provenance === 'ci_confirmed')).toBe(true);

    // Step 2: Rename test file out of discovery -> relevance triggers replay -> normal misses, direct catches -> protection_lost!
    const rel1 = await postSigned({
      type: 'lookup.relevance',
      sentAt: new Date().toISOString(),
      payload: {
        repo: 'ws/demo-billing',
        commit: 'sha2000',
        changedPaths: ['tests/operations_check.py'],
      },
    });
    const rel1Data = JSON.parse(rel1.body) as { challengesToReplay: Array<{ runId: string }> };
    expect(rel1Data.challengesToReplay).toHaveLength(1);

    const sendReplay = (repo: string, commit: string) => postSigned({
      type: 'report.replay_result', sentAt: new Date().toISOString(),
      payload: { runId: rel1Data.challengesToReplay[0]!.runId, repo, commit, pipelineUuid: 'bad', steps: [] },
    });
    expect(JSON.parse((await sendReplay('ws/other', 'sha2000')).body).accepted).toBe(false);
    expect(JSON.parse((await sendReplay('ws/demo-billing', 'sha2001')).body).accepted).toBe(false);
    const missReplay = await postSigned({
      type: 'report.replay_result',
      sentAt: new Date().toISOString(),
      payload: {
        runId: rel1Data.challengesToReplay[0]!.runId,
        repo: 'ws/demo-billing',
        commit: 'sha2000',
        pipelineUuid: 'pipe-2',
        steps: [
          { versionKey: 'original', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [] },
          { versionKey: 'overcorrection', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [T_TOTAL] },
          { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [] },
          { versionKey: 'original', path: 'direct', patchDidNotApply: false, testsSelected: [T_RETRY, T_SECOND, T_BOTH], failedTests: [T_RETRY, T_BOTH] },
          { versionKey: 'overcorrection', path: 'direct', patchDidNotApply: false, testsSelected: [T_RETRY, T_SECOND, T_BOTH], failedTests: [T_SECOND, T_BOTH] },
          { versionKey: 'corrected', path: 'direct', patchDidNotApply: false, testsSelected: [T_RETRY, T_SECOND, T_BOTH], failedTests: [] },
        ],
      },
    });
    expect(JSON.parse(missReplay.body)).toMatchObject({
      accepted: true,
      result: 'miss',
      reason: 'tests not selected in the normal build',
    });

    // P0-1 Case 1: Investigation separates 1 normal test from 3 direct tests and diagnoses discovery_gap
    const invDiscovery = await evidence.investigateProtectionLoss('01HOLE_M5_0000000000000001');
    const normalDiscovery = invDiscovery?.revisions.find(
      (r) => r.path === 'normal' && r.commitSha === 'sha2000',
    );
    const directDiscovery = invDiscovery?.revisions.find(
      (r) => r.path === 'direct' && r.commitSha === 'sha2000',
    );
    expect(normalDiscovery?.testsSelected).toEqual([T_TOTAL]);
    expect(directDiscovery?.testsSelected).toEqual([T_BOTH, T_RETRY, T_SECOND].sort());
    expect(directDiscovery?.originalOutcome).toBe('fail');
    expect(invDiscovery?.mechanism).toBe('discovery_gap');
    const detailDiscovery = await evidence.getHoleDetail('01HOLE_M5_0000000000000001');
    expect(detailDiscovery?.claimCard?.originalDefect).toBe('survived');

    // Reversing step order in report.replay_result produces the exact same diagnosis & test separation
    const relRev = await postSigned({
      type: 'lookup.relevance',
      sentAt: new Date().toISOString(),
      payload: { repo: 'ws/demo-billing', commit: 'sha2002', changedPaths: ['tests/operations_check.py'] },
    });
    const relRevData = JSON.parse(relRev.body) as { challengesToReplay: Array<{ runId: string }> };
    const reversedReplay = await postSigned({
      type: 'report.replay_result',
      sentAt: new Date().toISOString(),
      payload: {
        runId: relRevData.challengesToReplay[0]!.runId,
        repo: 'ws/demo-billing',
        commit: 'sha2002',
        pipelineUuid: 'pipe-2-rev',
        steps: [
          { versionKey: 'corrected', path: 'direct', patchDidNotApply: false, testsSelected: [T_RETRY, T_SECOND, T_BOTH], failedTests: [] },
          { versionKey: 'overcorrection', path: 'direct', patchDidNotApply: false, testsSelected: [T_RETRY, T_SECOND, T_BOTH], failedTests: [T_SECOND, T_BOTH] },
          { versionKey: 'original', path: 'direct', patchDidNotApply: false, testsSelected: [T_RETRY, T_SECOND, T_BOTH], failedTests: [T_RETRY, T_BOTH] },
          { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [] },
          { versionKey: 'overcorrection', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [T_TOTAL] },
          { versionKey: 'original', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [] },
        ],
      },
    });
    expect(JSON.parse(reversedReplay.body)).toMatchObject({
      accepted: true,
      result: 'miss',
      reason: 'tests not selected in the normal build',
    });
    const invReversed = await evidence.investigateProtectionLoss('01HOLE_M5_0000000000000001');
    const normalRev = invReversed?.revisions.find((r) => r.path === 'normal' && r.commitSha === 'sha2002');
    const directRev = invReversed?.revisions.find((r) => r.path === 'direct' && r.commitSha === 'sha2002');
    expect(normalRev?.testsSelected).toEqual([T_TOTAL]);
    expect(normalRev?.originalOutcome).toBe('pass');
    expect(directRev?.testsSelected).toEqual([T_BOTH, T_RETRY, T_SECOND].sort());
    expect(directRev?.originalOutcome).toBe('fail');
    expect(invReversed?.mechanism).toBe('discovery_gap');

    expect(JSON.parse((await sendReplay('ws/demo-billing', 'sha2000')).body).accepted).toBe(false);

    // Step 3: Patch no longer applies -> inconclusive, and original variant MUST be unchecked (never pass!)
    const rel2 = await postSigned({
      type: 'lookup.relevance',
      sentAt: new Date().toISOString(),
      payload: { repo: 'ws/demo-billing', commit: 'sha2500', changedPaths: ['ledger.py'] },
    });
    const rel2Data = JSON.parse(rel2.body) as { challengesToReplay: Array<{ runId: string }> };
    const staleReplay = await postSigned({
      type: 'report.replay_result',
      sentAt: new Date().toISOString(),
      payload: {
        runId: rel2Data.challengesToReplay[0]!.runId,
        repo: 'ws/demo-billing',
        commit: 'sha2500',
        pipelineUuid: 'pipe-2b',
        steps: [
          { versionKey: 'original', path: 'normal', patchDidNotApply: true, testsSelected: [], failedTests: [] },
          { versionKey: 'overcorrection', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [T_TOTAL] },
          { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [] },
        ],
      },
    });
    expect(JSON.parse(staleReplay.body).result).toBe('inconclusive');
    const invPatchFail = await evidence.investigateProtectionLoss('01HOLE_M5_0000000000000001');
    const patchFailRev = invPatchFail?.revisions.find(
      (r) => r.path === 'normal' && r.commitSha === 'sha2500',
    );
    expect(patchFailRev?.challengeResult).toBe('inconclusive');
    expect(patchFailRev?.originalOutcome).toBe('unchecked');
    const detailPatchFail = await evidence.getHoleDetail('01HOLE_M5_0000000000000001');
    expect(detailPatchFail?.claimCard?.originalDefect).toBe('unchecked');
    expect(detailPatchFail?.claimCard?.evidenceCompleteness).toBe('partial');

    // Step 3b: Timeout and incomplete reports also mark affected/missing variants unchecked
    const relTimeout = await postSigned({
      type: 'lookup.relevance',
      sentAt: new Date().toISOString(),
      payload: { repo: 'ws/demo-billing', commit: 'sha2501', changedPaths: ['ledger.py'] },
    });
    const relTimeoutData = JSON.parse(relTimeout.body) as { challengesToReplay: Array<{ runId: string }> };
    const timeoutReplay = await postSigned({
      type: 'report.replay_result',
      sentAt: new Date().toISOString(),
      payload: {
        runId: relTimeoutData.challengesToReplay[0]!.runId,
        repo: 'ws/demo-billing',
        commit: 'sha2501',
        pipelineUuid: 'pipe-2c',
        steps: [
          { versionKey: 'original', path: 'normal', patchDidNotApply: false, errorOrTimeout: true, testsSelected: [], failedTests: [] },
          { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL], failedTests: [] },
        ],
      },
    });
    expect(JSON.parse(timeoutReplay.body).result).toBe('inconclusive');
    const invTimeout = await evidence.investigateProtectionLoss('01HOLE_M5_0000000000000001');
    const timeoutRev = invTimeout?.revisions.find((r) => r.path === 'normal' && r.commitSha === 'sha2501');
    expect(timeoutRev?.originalOutcome).toBe('unchecked');
    expect(timeoutRev?.overcorrectionOutcome).toBe('unchecked');

    // P0-1 Case 3: Four watched tests pass and a 5th unwatched test fails -> ordinary build MUST NOT report passed
    await postSigned({
      type: 'report.test_report',
      sentAt: new Date().toISOString(),
      payload: {
        repo: 'ws/demo-billing',
        branch: 'main',
        commit: 'sha2000',
        pipelineUuid: 'pipe-ord-partial-fail',
        totalCases: 5,
        cases: [
          { id: T_TOTAL, status: 'passed' },
          { id: T_RETRY, status: 'passed' },
          { id: T_SECOND, status: 'passed' },
          { id: T_BOTH, status: 'passed' },
        ],
        // Partial report without buildState/unwatchedFailureCount leaves ordinary build unknown
      },
    });
    const invOrdUnknown = await evidence.investigateProtectionLoss('01HOLE_M5_0000000000000001');
    expect(
      invOrdUnknown?.revisions.find((r) => r.path === 'normal' && r.commitSha === 'sha2000')
        ?.normalBuildPassed,
    ).toBeNull();

    // Explicit unwatched failure / FAILED buildState marks ordinary build failed (false)
    await postSigned({
      type: 'report.test_report',
      sentAt: new Date().toISOString(),
      payload: {
        repo: 'ws/demo-billing',
        branch: 'main',
        commit: 'sha2000',
        pipelineUuid: 'pipe-ord-explicit-fail',
        totalCases: 5,
        cases: [
          { id: T_TOTAL, status: 'passed' },
          { id: T_RETRY, status: 'passed' },
          { id: T_SECOND, status: 'passed' },
          { id: T_BOTH, status: 'passed' },
        ],
        unwatchedFailureCount: 1,
        buildState: 'FAILED',
      },
    });
    const invOrdFailed = await evidence.investigateProtectionLoss('01HOLE_M5_0000000000000001');
    expect(
      invOrdFailed?.revisions.find((r) => r.path === 'normal' && r.commitSha === 'sha2000')
        ?.normalBuildPassed,
    ).toBe(false);

    // Step 4: Restore discovery & passing replay -> clears to protected, adds Demonstrated (ci_confirmed), ZERO Observed!
    const rel3 = await postSigned({
      type: 'lookup.relevance',
      sentAt: new Date().toISOString(),
      payload: { repo: 'ws/demo-billing', commit: 'sha3000', changedPaths: ['tests/test_operations.py'] },
    });
    const rel3Data = JSON.parse(rel3.body) as { challengesToReplay: Array<{ runId: string }> };
    const unrelated = await evidence.registerSafeguard({
      holeId: '01HOLE_M5_0000000000000001', kind: 'test', identifier: 'Other::test', repoRef: 'ws/other',
    });
    const passReplay = await postSigned({
      type: 'report.replay_result',
      sentAt: new Date().toISOString(),
      payload: {
        runId: rel3Data.challengesToReplay[0]!.runId,
        repo: 'ws/demo-billing',
        commit: 'sha3000',
        pipelineUuid: 'pipe-3',
        steps: [
          { versionKey: 'original', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL, T_RETRY, T_SECOND, T_BOTH], failedTests: [T_RETRY, T_BOTH] },
          { versionKey: 'overcorrection', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL, T_RETRY, T_SECOND, T_BOTH], failedTests: [T_TOTAL, T_SECOND, T_BOTH] },
          { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: [T_TOTAL, T_RETRY, T_SECOND, T_BOTH], failedTests: [] },
        ],
      },
    });
    expect(JSON.parse(passReplay.body).result).toBe('pass');

    const holeAfter = await evidence.getHoleDetail('01HOLE_M5_0000000000000001');
    expect(holeAfter?.safeguards.filter((s) => s.status === 'protected')).toHaveLength(4);
    expect(await db.queryOne('SELECT status FROM safeguard_status WHERE safeguard_id = ?', [unrelated]))
      .toMatchObject({ status: 'unverified' });
    expect(holeAfter?.demonstratedAt).toBeTruthy();
    expect(holeAfter?.observedAt).toBeNull(); // Clearing warning NEVER adds Observed!

    // A tag absent from an unrelated repository must never register or downgrade a safeguard.
    await db.execute(`INSERT INTO guardrails
      (id, tag, hole_id, text, text_hash, paths, revision, status, created_at)
      VALUES ('gr1', 'CC-R4', '01HOLE_M5_0000000000000001', 'A test rule', 'hash', '[]', 1, 'approved', '2026-12-10 00:00:00.000')`);
    const reportTags = (repo: string, tagsByFile: Record<string, string[]>) => postSigned({
      type: 'report.guardrail_files', sentAt: new Date().toISOString(),
      payload: { repo, commit: 'sha4000', tagsByFile },
    });
    await reportTags('ws/other', { 'unrelated.md': ['CC-R4'] });
    expect(await db.queryRows("SELECT id FROM safeguards WHERE kind = 'rule'")).toHaveLength(0);
    await evidence.registerSafeguard({
      holeId: '01HOLE_M5_0000000000000001', kind: 'rule', identifier: 'CC-R4', repoRef: null,
    });
    await reportTags('ws/demo-billing', { 'AGENTS.md': ['CC-R4'] });
    await reportTags('ws/other', {});
    const ruleState = () => db.queryOne(`SELECT sg.repo_ref, ss.status FROM safeguards sg
      JOIN safeguard_status ss ON ss.safeguard_id = sg.id WHERE sg.kind = 'rule'`);
    expect(await ruleState()).toEqual({ repo_ref: 'ws/demo-billing', status: 'protected' });
    await reportTags('ws/demo-billing', {});
    expect(await ruleState()).toEqual({ repo_ref: 'ws/demo-billing', status: 'needs_recheck' });

    // PR card lookup returns zero graph data
    const prCard = await postSigned({
      type: 'lookup.pr_card',
      sentAt: new Date().toISOString(),
      payload: { repo: 'ws/demo-billing', changedFiles: ['ledger.py'] },
    });
    expect(prCard.statusCode).toBe(200);
    expect(hasNoGraphData(JSON.parse(prCard.body))).toBe(true);
    expect(JSON.parse(prCard.body)).toEqual({
      closeCallCount: 1, openHoleCount: 0, protectionLostCount: 0, matchingChallengeCount: 1,
    });
    await db.execute("UPDATE close_calls SET visible_to = 'private'");
    const restricted = await postSigned({
      type: 'lookup.pr_card', sentAt: new Date().toISOString(),
      payload: { repo: 'ws/demo-billing', changedFiles: ['ledger.py'] },
    });
    expect(JSON.parse(restricted.body)).toEqual({
      closeCallCount: 0, openHoleCount: 0, protectionLostCount: 0, matchingChallengeCount: 0,
    });
  });
});
