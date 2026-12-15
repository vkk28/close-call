import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createActionService } from './actionService';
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

const dummyLlm: LlmRunner = {
  callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'rules_only' }),
};
const dummyJobs: JobManager = {
  createJob: async () => ({ jobId: 'job1', channel: 'ch1', realtimeToken: null }),
  updateJob: async () => undefined,
  enqueue: async () => undefined,
};
const productApi: ProductApiClient = {
  getJiraIssueAsApp: async () => null,
  getJiraCommentAsApp: async () => null,
  getConfluenceCommentAsApp: async () => null,
  getUserDisplayName: async (id) => id,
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

async function seedPaymentOrgMemory(dbHandle: TestDbHandle) {
  const { db } = dbHandle;
  const t = '2026-12-10 00:00:00.000';
  await db.execute(
    `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
     VALUES ('01AREA_MCP_001', 'BILL', 'payment-client', NULL, '["src/payment-client/"]', 'acc_dev', ?)`,
    [t],
  );
  await db.execute(
    `INSERT INTO close_calls
     (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
      path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
      occurred_at, confirmed_at, created_at, updated_at, is_demo)
     VALUES ('01CC_MCP_00001', 'BILL', '2001', '01AREA_MCP_001', ?,
             'Duplicate payment capture on retry A, A, B ($60 total masked dropped shipment B)',
             'money', ?, '[]', 'confirmed', NULL, 'explicit', 0, 0, 0.95, NULL, ?, ?, ?, ?, 0)`,
    [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!, t, t, t, t],
  );
  await db.execute(
    `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
     VALUES ('01SIG_MCP_0001', '01CC_MCP_00001', 'thanks', 'jira', 'jira:issue:2001', 'h_mcp_1', 'acc_dev', ?, '{}', ?)`,
    [t, t],
  );
  await db.execute(
    `INSERT INTO holes (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, patched_at, created_at, is_demo)
     VALUES ('01HL_MCP_00001', '01CC_MCP_00001', ?, '01AREA_MCP_001', ?, 'test_work_item', 'BILL-204', ?, ?, 0)`,
    [DEFAULT_LAYER_IDS['tests']!, DEFAULT_FV_IDS['retry_idempotency']!, t, t],
  );
  await db.execute(
    `INSERT INTO challenges (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
     VALUES ('01CH_MCP_00001', '01HL_MCP_00001', 1, 'acc_dev', 'active',
             '[{"label":"Retry A leaves one A","sequence":["A","A"],"expected":["A"]},{"label":"Authorized second shipment B succeeds","sequence":["A","B"],"expected":["A","B"]}]',
             '[{"key":"original","expect":"fail","intendedTests":["tests/test_ops.py::test_retry"]},{"key":"overcorrection","expect":"fail","intendedTests":["tests/test_ops.py::test_second_shipment"]},{"key":"corrected","expect":"pass","intendedTests":[]}]',
             '{"repoRef":"ws/payment-client","paths":["src/payment-client/"]}', '{}', ?, ?, 0)`,
    [t, t],
  );
  await db.execute(
    `INSERT INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
     VALUES ('01SG_MCP_00001', '01HL_MCP_00001', 'test', 'tests/test_ops.py::test_retry', 'ws/payment-client', ?)`,
    [t],
  );
  await db.execute(
    `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
     VALUES ('01SG_MCP_00001', 'protection_lost', 'Weakened assertion checked only $60 total', ?, ?, ?, '{}')`,
    [t, t, t],
  );
  await db.execute(
    `INSERT INTO guardrails (id, hole_id, tag, area_id, paths, text, text_hash, revision, status, approved_by, approved_at, is_demo, created_at)
     VALUES ('01GR_MCP_00001', '01HL_MCP_00001', 'CC-R1', '01AREA_MCP_001', '["src/payment-client/"]',
             'Deduplicate payment captures per distinct operation ID; never limit an order to one capture. When you flag this, cite [CC-R1].',
             'hash_gr1', 1, 'approved', 'acc_lead', ?, 0, ?)`,
    [t, t],
  );
  await db.execute(
    `INSERT INTO callbacks (id, source_close_call_id, source_project_id, lesson, proposed_fix, status, is_demo, created_at)
     VALUES ('01CB_MCP_00001', '01CC_MCP_00001', 'BILL', 'Deduplicate per capture operation', 'Allow at most one capture per order', 'sent', 0, ?)`,
    [t],
  );
  await db.execute(
    `INSERT INTO callback_recipients (id, callback_id, project_id, match_info, delivered_at)
     VALUES ('01CR_MCP_00001', '01CB_MCP_00001', 'REFUND', '{}', ?)`,
    [t],
  );
  await db.execute(
    `INSERT INTO contrast_pairs (id, recipient_id, callback_id, examples, rationale_shared, receiver_evidence, status, target_issue_id, receiver_approved_by, source_accepted_by, created_at, updated_at)
     VALUES ('01CP_MCP_00001', '01CR_MCP_00001', '01CB_MCP_00001',
             '[{"label":"Duplicate retry of A","sequence":["A","A"],"expected":["A"]},{"label":"Valid second shipment B (Refunds split settlement)","sequence":["A","B"],"expected":["A","B"]}]',
             'Refunds split-shipment policy authorizes separate captures per shipment on one order; deduplicate per capture operation.',
             NULL, 'source_accepted', 'BILL-101', 'acc_ref', 'acc_lead', ?, ?)`,
    [t, t],
  );
}

describe('Package 7 — MCP client workflow, Refunds exception conflict evaluation, privacy, and local Attested drill', () => {
  it('verifies all 10 manifest MCP tools exist and runs the full payment-client retry workflow end to end', async () => {
    const manifestYaml = parseYaml(
      fs.readFileSync(path.resolve('apps/main/manifest.yml'), 'utf8'),
    ) as {
      app: { id: string; rovo: { tag: string } };
      modules: {
        'rovo:mcp': Array<{ tools: string[] }>;
        'rovo:agent': Array<{ description: string; conversationStarters: string[] }>;
        action: Array<{ key: string; actionVerb: string }>;
      };
    };
    expect(manifestYaml.modules['rovo:agent'][0]!.description).toBe(
      'Check whether a past near miss could happen again before you change code.',
    );
    expect(manifestYaml.modules['rovo:agent'][0]!.conversationStarters).toContain(
      'Would one charge per order break split shipments?',
    );
    const mcpTools = manifestYaml.modules['rovo:mcp'][0]!.tools;
    const expectedMcpTools = [
      'complete_fire_drill',
      'get_agent_guardrails',
      'get_close_calls',
      'get_defense_map',
      'get_protection_status',
      'investigate_change_risk',
      'preflight_audit_diff',
      'query_org_memory',
      'report_close_call',
      'start_fire_drill',
    ];
    expect(new Set(mcpTools).size).toBe(mcpTools.length);
    expect([...mcpTools].sort()).toEqual(expectedMcpTools);
    expect(mcpTools).not.toContain('get_safeguard_evidence');
    expect(mcpTools).not.toContain('get_fire_drill_status');
    const actionVerbs = new Map(manifestYaml.modules.action.map((a) => [a.key, a.actionVerb]));
    for (const toolKey of mcpTools) {
      expect(actionVerbs.has(toolKey), `undeclared MCP action ${toolKey}`).toBe(true);
    }
    expect(actionVerbs.get('query_org_memory')).toBe('GET');
    expect(actionVerbs.get('investigate_change_risk')).toBe('GET');
    expect(actionVerbs.get('get_defense_map')).toBe('GET');
    expect(actionVerbs.get('report_close_call')).toBe('CREATE');
    expect(manifestYaml.app.rovo.tag).toBe('closecal');

    handle = await createTestDb();
    await seedPaymentOrgMemory(handle);
    const { db } = handle;

    let allowIssue2001 = true;
    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) =>
        Object.fromEntries(refs.map((r) => [r, r === 'jira:issue:2001' ? allowIssue2001 : true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };

    const actions = createActionService({
      db,
      permissions,
      llm: dummyLlm,
      jobs: dummyJobs,
      productApi,
    });

    // 1. Prompt: "I'm changing retry behavior in payment-client. Check our organizational knowledge before I start."
    const memory = await actions.queryOrgMemory('acc_dev', {
      projectKey: 'BILL',
      area: 'payment-client',
      file: 'src/payment-client/retry.ts',
      question: "I'm changing retry behavior in payment-client. Check our organizational knowledge before I start.",
    });
    expect(memory.confirmedLessons).toHaveLength(1);
    expect(memory.smallestCounterexample?.sequence).toEqual(['A', 'A', 'B']);
    expect(memory.guardrails.rules.map((r) => r.tag)).toContain('CC-R1');
    expect(memory.legitimateExceptions).toHaveLength(1);
    expect(memory.legitimateExceptions[0]!.rationale).toContain('Refunds split-shipment');
    expect(memory.currentVerificationStatus[0]?.status).toBe('protection_lost');
    expect(memory.activeChallengeId).toBe('01CH_MCP_00001');

    // 2. Evaluate the one-capture-per-order proposal -> Refunds requirement explicitly changes recommendation!
    const risk = await actions.investigateChangeRisk('acc_dev', {
      projectKey: 'BILL',
      area: 'payment-client',
      query: 'Check retry change in payment-client',
      proposedChange: 'Allow at most one capture per order',
    });
    expect(risk.insufficientEvidence).toBe(false);
    expect(risk.headlineFinding).toBeTruthy();
    expect(risk.nextCheck).toBeTruthy();
    const conflictFinding = risk.findings.find((f) => f.severity === 'exception_conflict');
    expect(conflictFinding).toBeDefined();
    expect(conflictFinding!.topic).toContain('Proposed change conflicts');
    expect(conflictFinding!.summary).toContain('Refunds split-shipment');

    // Ambiguous scope (no projectKey or area) asks for scope and reports unavailable evidence explicitly
    const broadRisk = await actions.investigateChangeRisk('acc_dev', {
      query: 'Would one charge per order break split shipments?',
    });
    expect(broadRisk.scopePrompt).toContain('Specify a Jira project key');
    expect(broadRisk.unavailableEvidence.length).toBeGreaterThan(0);
    expect(conflictFinding!.recommendedNextStep).toContain('per-operation deduplication');

    // 3. Repeat with restricted access -> ZERO hidden Refunds/lesson/challenge information revealed!
    allowIssue2001 = false;
    const restrictedMemory = await actions.queryOrgMemory('acc_dev', {
      projectKey: 'BILL',
      area: 'payment-client',
      file: 'src/payment-client/retry.ts',
      question: "I'm changing retry behavior in payment-client.",
    });
    expect(restrictedMemory.confirmedLessons).toHaveLength(0);
    expect(restrictedMemory.legitimateExceptions).toHaveLength(0);
    expect(restrictedMemory.behavioralConstraints).toHaveLength(0);
    expect(restrictedMemory.activeChallengeId).toBeNull();
    expect(restrictedMemory.restrictedCount).toBe(1);
    expect(JSON.stringify(restrictedMemory)).not.toContain('Refunds');

    const restrictedRisk = await actions.investigateChangeRisk('acc_dev', {
      projectKey: 'BILL',
      area: 'payment-client',
      query: 'Check retry change in payment-client',
      proposedChange: 'Allow at most one capture per order',
    });
    expect(restrictedRisk.insufficientEvidence).toBe(true);
    expect(JSON.stringify(restrictedRisk)).not.toContain('Refunds');
    expect(JSON.stringify(restrictedRisk)).not.toContain('Duplicate payment capture');

    // 4. Local fire drill with single-use token, human confirmation, and Attested provenance (distinct from CI!)
    allowIssue2001 = true;
    const started = await actions.startFireDrill('acc_dev', {
      challengeId: '01CH_MCP_00001',
      repo: 'ws/payment-client',
      baseRevision: 'abc1234',
    });
    expect(started.token).toBeTruthy();

    const drillResults = JSON.stringify({
      original: {
        testsSelected: ['tests/test_ops.py::test_retry', 'tests/test_ops.py::test_second_shipment'],
        outcome: 'fail',
        failedTests: ['tests/test_ops.py::test_retry'],
        excerpt: 'AA != A',
      },
      overcorrection: {
        testsSelected: ['tests/test_ops.py::test_retry', 'tests/test_ops.py::test_second_shipment'],
        outcome: 'fail',
        failedTests: ['tests/test_ops.py::test_second_shipment'],
        excerpt: 'A != AB',
      },
      corrected: {
        testsSelected: ['tests/test_ops.py::test_retry', 'tests/test_ops.py::test_second_shipment'],
        outcome: 'pass',
        failedTests: [],
        excerpt: '2 passed',
      },
    });
    const receipt = await actions.completeFireDrill('acc_dev', {
      token: started.token,
      path: 'local',
      commit: 'abc1234',
      results: drillResults,
    });
    expect(receipt.outcome).toBe('demonstrated');
    expect(receipt.provenance).toBe('attested');

    // Identical retry is idempotent; reusing the single-use token with a different payload/commit is rejected
    const idemp = await actions.completeFireDrill('acc_dev', {
      token: started.token,
      path: 'local',
      commit: 'abc1234',
      results: drillResults,
    });
    expect(idemp.idempotentReplay).toBe(true);
    await expect(
      actions.completeFireDrill('acc_dev', {
        token: started.token,
        path: 'local',
        commit: 'def5678',
        results: drillResults,
      }),
    ).rejects.toThrow();

    // Human confirmation records Attested Demonstrated evidence (never ci_confirmed, never observed!)
    await actions.drillService.confirmDrill('acc_lead', receipt.drillId);
    const evRows = await db.queryRows<{ label: string; provenance: string }>(
      "SELECT label, provenance FROM evidence WHERE hole_id = '01HL_MCP_00001'",
    );
    expect(evRows).toEqual(
      expect.arrayContaining([{ label: 'demonstrated', provenance: 'attested' }]),
    );
    expect(evRows.some((r) => r.provenance === 'ci_confirmed')).toBe(false);
    expect(evRows.some((r) => r.label === 'observed')).toBe(false);
  });
});
