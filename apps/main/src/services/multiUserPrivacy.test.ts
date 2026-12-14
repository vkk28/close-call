import { afterEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createStrategyService } from './strategyService';
import { createActionService } from './actionService';
import { createMapService } from './mapService';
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

/**
 * Multi-User & Revoked-Access Privacy Regression Suite (#13, Section 6.13):
 * Proves all 5 steps:
 *   1. User A (authorized) accesses restricted Jira close call, Confluence drift, Rovo, MCP, and matrix details.
 *   2. User B (unauthorized for BILL / Confluence page) cannot see restricted quotes, drift events, or unshared team details,
 *      while still seeing explicitly approved shared cross-team outcomes (with commitSha redacted).
 *   3. Revoke User A's Confluence & BILL permissions mid-session.
 *   4. Repeat UI, Rovo `investigate_change_risk`, MCP `query_org_memory`, and `getDecisionDriftEvents` checks as User A.
 *   5. Confirm previously visible quotes, drift citations, and dependent conclusions disappear immediately.
 */
describe('Multi-user and revoked-access read-time privacy enforcement (#13)', () => {
  it('enforces read-time permissions across UI, Rovo, MCP, drift, and cross-team matrix — including immediate mid-session revocation', async () => {
    handle = await createTestDb();
    const { db, dumpAllRowsText } = handle;

    // Dynamic permission matrix that can be revoked mid-test!
    const allowedRefsByUser: Record<string, Set<string>> = {
      user_a: new Set([
        'jira:project:BILL',
        'jira:project:REFUND',
        'jira:issue:1001',
        'jira:issue:2001',
        'confluence:page:9001',
      ]),
      user_b: new Set(['jira:project:REFUND', 'jira:issue:2001']),
    };
    const teamMembership: Record<string, Set<string>> = {
      user_a: new Set(['BILL', 'REFUND']),
      user_b: new Set(['REFUND']),
    };

    const permissions: PermissionGate = {
      resolveIssue: async () => ({ id: '1001', projectId: '1', projectKey: 'BILL' }),
      visibleTo: async (viewer, refs) => {
        const set = allowedRefsByUser[viewer] ?? new Set<string>();
        return Object.fromEntries(refs.map((r) => [r, set.has(r)]));
      },
      isViewerInTeam: async (viewer, projectId) =>
        (teamMembership[viewer] ?? new Set<string>()).has(projectId),
      canCreateJiraComponent: async () => true,
    };

    const productApi: ProductApiClient = {
      getJiraIssueAsApp: async () => null,
      getJiraCommentAsApp: async () => null,
      getConfluenceCommentAsApp: async () => null,
      getUserDisplayName: async (id) => (id === 'user_a' ? 'Alice' : 'Bob'),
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

    const llm: LlmRunner = {
      callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'budget_exhausted' }),
    };
    const jobs: JobManager = {
      createJob: async () => ({ jobId: 'j1', channel: 'c1', realtimeToken: null }),
      updateJob: async () => undefined,
      enqueue: async () => undefined,
    };

    const strategy = createStrategyService({ db, permissions, productApi });
    const actions = createActionService({ db, permissions, llm, jobs, productApi });
    const mapService = createMapService({ db, permissions });

    // Seed Billing area, close call, hole, active challenge, safeguard, Confluence citation, and cross-team verifications
    await db.execute(
      `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
       VALUES ('01AREA_PRIV_BILL', 'BILL', 'billing-retry', NULL, '["src/billing/"]', 'user_a', '2026-04-01 00:00:00.000')`,
    );
    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES ('01CC_PRIV_0001', 'BILL', '1001', '01AREA_PRIV_BILL', ?,
               'Duplicate capture when webhook retries', 'money', ?, '[]', 'confirmed', NULL, 'explicit',
               0, 0, 0.9, NULL, '2026-04-02 00:00:00.000', '2026-04-02 00:05:00.000',
               '2026-04-02 00:00:00.000', '2026-04-02 00:05:00.000', 0)`,
      [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!],
    );
    await db.execute(
      `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
       VALUES ('01SRC_PRIV_1', '01CC_PRIV_0001', 'thanks', 'jira', 'jira:issue:1001', 'hash_priv_1', 'user_a', '2026-04-02 00:00:00.000', '{}', '2026-04-02 00:00:00.000')`,
    );
    await db.execute(
      `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
       VALUES ('01HOLE_PRIV_0001', '01CC_PRIV_0001', ?, '01AREA_PRIV_BILL', ?, 'test_work_item', 'BILL-42', '2026-04-02 00:10:00.000', 0)`,
      [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!],
    );
    await db.execute(
      `INSERT INTO challenges (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
       VALUES ('01CH_PRIV_0001', '01HOLE_PRIV_0001', 1, 'user_a', 'active',
               '[{"label":"Reject duplicate retry","sequence":["A","A"],"expected":["A"]},{"label":"Allow split shipment","sequence":["A","B"],"expected":["A","B"]}]',
               '[]', '{"repoRef":"ws/billing","paths":["src/billing/"]}', '{}',
               '2026-04-02 00:15:00.000', '2026-04-02 00:15:00.000', 0)`,
    );
    // Link restricted Confluence decision page 9001 to the challenge and trigger a decision drift event
    await db.execute(
      `INSERT INTO citation_refs (owner_kind, owner_id, source_ref, source_version)
       VALUES ('challenge', '01CH_PRIV_0001', 'confluence:page:9001', 1)`,
    );
    const SECRET_CONFLUENCE_QUOTE = 'CONFIDENTIAL_SPLIT_SETTLEMENT_CLAUSE_7741';
    const driftRes = await strategy.recordDecisionDriftOnPageUpdate({
      pageId: '9001',
      pageVersion: 2,
      previousText: `Orders allow only a single capture. ${SECRET_CONFLUENCE_QUOTE}`,
      currentText: `Orders allow multiple independent split shipment captures. ${SECRET_CONFLUENCE_QUOTE}`,
    });
    expect(driftRes.eventsCreated).toBe(1);
    // Verify zero raw Confluence quote text ever landed in SQL!
    expect(dumpAllRowsText()).not.toContain(SECRET_CONFLUENCE_QUOTE);

    // Record cross-team verifications:
    // - BILL row 0: sharedApproved = true (explicitly shared!)
    // - BILL row 1: sharedApproved = false (private to BILL!)
    await strategy.recordTeamVerification('user_a', {
      challengeId: '01CH_PRIV_0001',
      projectId: 'BILL',
      teamLabel: 'Billing',
      exampleIndex: 0,
      outcome: 'passed',
      provenance: 'ci_confirmed',
      sharedApproved: true,
      commitSha: 'billsha_secret_01',
    });
    await strategy.recordTeamVerification('user_a', {
      challengeId: '01CH_PRIV_0001',
      projectId: 'BILL',
      teamLabel: 'Billing',
      exampleIndex: 1,
      outcome: 'failed',
      provenance: 'ci_confirmed',
      sharedApproved: false,
      commitSha: 'billsha_secret_02',
    });
    await strategy.recordTeamVerification('user_b', {
      challengeId: '01CH_PRIV_0001',
      projectId: 'REFUND',
      teamLabel: 'Refunds',
      exampleIndex: 0,
      outcome: 'passed',
      provenance: 'ci_confirmed',
      sharedApproved: true,
      commitSha: 'refsha_01',
    });
    // Third inaccessible team with ONLY private (sharedApproved: false) verification rows
    await strategy.recordTeamVerification('user_secret', {
      challengeId: '01CH_PRIV_0001',
      projectId: 'SECRET_PROJ',
      teamLabel: 'SecretProj',
      exampleIndex: 0,
      outcome: 'failed',
      provenance: 'ci_confirmed',
      sharedApproved: false,
      commitSha: 'secretsha_99',
    });

    // ── STEP 1: User A (authorized) sees everything ──
    const driftA = await strategy.getDecisionDriftEvents('user_a', 'BILL');
    expect(driftA).toHaveLength(1);
    expect(driftA[0]!.sourceRef).toBe('confluence:page:9001');

    const rovoA = await actions.investigateChangeRisk('user_a', {
      query: 'Check retry billing risk',
      projectKey: 'BILL',
      area: 'billing-retry',
    });
    expect(rovoA.insufficientEvidence).toBe(false);
    expect(rovoA.restrictedCount).toBe(0);
    expect(rovoA.findings.some((f) => f.sources.includes('close_call:01CC_PRIV_0001'))).toBe(true);

    const mcpA = await actions.queryOrgMemory('user_a', {
      projectKey: 'BILL',
      area: 'billing-retry',
    });
    expect(mcpA.confirmedLessons).toHaveLength(1);
    expect(mcpA.activeChallengeId).toBe('01CH_PRIV_0001');
    expect(mcpA.restrictedCount).toBe(0);

    const matrixA = await strategy.getCrossTeamVerificationMatrix('user_a', 'BILL', '01CH_PRIV_0001');
    expect(matrixA?.rows[0]?.cells.find((c) => c.projectId === 'BILL')?.commitSha).toBe('billsha_secret_01');
    expect(matrixA?.rows[1]?.cells.find((c) => c.projectId === 'BILL')?.outcome).toBe('failed');

    const privA = await mapService.getPrivacyInspection('user_a', 'BILL');
    expect(privA.viewerInTeam).toBe(true);
    expect(privA.accessibleSourcesCount).toBe(1);
    expect(privA.restrictedSourcesCount).toBe(0);

    // ── STEP 2: User B (unauthorized for BILL & Confluence 9001) ──
    const driftB = await strategy.getDecisionDriftEvents('user_b', 'BILL');
    expect(driftB).toEqual([]); // Restricted Confluence page 9001 hidden at read time

    const rovoB = await actions.investigateChangeRisk('user_b', {
      query: 'Check retry billing risk',
      area: 'billing-retry',
    });
    expect(rovoB.insufficientEvidence).toBe(true);
    expect(rovoB.restrictedCount).toBe(1);
    expect(rovoB.findings).toEqual([]);

    const mcpB = await actions.queryOrgMemory('user_b', { area: 'billing-retry' });
    expect(mcpB.confirmedLessons).toEqual([]);
    expect(mcpB.behavioralConstraints).toEqual([]);
    expect(mcpB.restrictedCount).toBe(1);

    // Cross-team verification matrix for User B:
    // - BILL row 0 (sharedApproved: true) is visible as 'pass' BUT commitSha is redacted (null)!
    // - BILL row 1 (sharedApproved: false) is hidden as 'unverified'!
    const matrixB = await strategy.getCrossTeamVerificationMatrix('user_b', 'REFUND', '01CH_PRIV_0001');
    const billRow0ForB = matrixB?.rows[0]?.cells.find((c) => c.projectId === 'BILL');
    const billRow1ForB = matrixB?.rows[1]?.cells.find((c) => c.projectId === 'BILL');
    expect(billRow0ForB).toMatchObject({
      outcome: 'passed',
      sharedApproved: true,
      viewerCanInspectDetails: false,
      commitSha: null,
    });
    expect(billRow1ForB).toMatchObject({
      outcome: 'unverified',
      sharedApproved: false,
      viewerCanInspectDetails: false,
      commitSha: null,
    });
    // Inaccessible project with ONLY private (sharedApproved: false) rows is omitted from matrix columns entirely
    expect(matrixB?.teams.some((t) => t.projectId === 'SECRET_PROJ')).toBe(false);

    const privB = await mapService.getPrivacyInspection('user_b', 'BILL');
    expect(privB.viewerInTeam).toBe(false);
    expect(privB.accessibleSourcesCount).toBe(0);
    expect(privB.restrictedSourcesCount).toBe(1);

    // ── STEP 3: Revoke User A's Confluence page 9001 & BILL issue/project access mid-session ──
    allowedRefsByUser['user_a'] = new Set(['jira:project:REFUND', 'jira:issue:2001']);
    teamMembership['user_a'] = new Set(['REFUND']);

    // ── STEPS 4 & 5: Repeat checks as User A -> restricted quotes, drift, and conclusions disappear immediately ──
    const driftARevoked = await strategy.getDecisionDriftEvents('user_a', 'BILL');
    expect(driftARevoked).toEqual([]);

    const rovoARevoked = await actions.investigateChangeRisk('user_a', {
      query: 'Check retry billing risk',
      area: 'billing-retry',
    });
    expect(rovoARevoked.insufficientEvidence).toBe(true);
    expect(rovoARevoked.restrictedCount).toBe(1);
    expect(rovoARevoked.findings).toEqual([]);

    const mcpARevoked = await actions.queryOrgMemory('user_a', { area: 'billing-retry' });
    expect(mcpARevoked.confirmedLessons).toEqual([]);
    expect(mcpARevoked.restrictedCount).toBe(1);
    expect(mcpARevoked.activeChallengeId).toBeNull();

    // Even direct project-scoped queryOrgMemory rejects revoked BILL access
    await expect(
      actions.queryOrgMemory('user_a', { projectKey: 'BILL', area: 'billing-retry' }),
    ).rejects.toThrow();

    const matrixARevoked = await strategy.getCrossTeamVerificationMatrix(
      'user_a',
      'REFUND',
      '01CH_PRIV_0001',
    );
    expect(matrixARevoked?.rows[0]?.cells.find((c) => c.projectId === 'BILL')?.commitSha).toBeNull();
    expect(matrixARevoked?.rows[1]?.cells.find((c) => c.projectId === 'BILL')?.outcome).toBe('unverified');

    const privARevoked = await mapService.getPrivacyInspection('user_a', 'BILL');
    expect(privARevoked.viewerInTeam).toBe(false);
    expect(privARevoked.restrictedSourcesCount).toBe(1);
  });
});
