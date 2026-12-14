import { afterEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createCallbackService } from './callbackService';
import { createStrategyService } from './strategyService';
import { createTeamworkGraphClient, GRAPH_FALLBACK_NOTICE, type GraphTransport } from '../platform/graph';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { PermissionGate } from '../platform/permissions';
import type { LlmRunner } from '../platform/llm';
import type { JobManager } from '../platform/jobs';
import type { ProductApiClient } from '../platform/jiraClient';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

const SHARED_REPO_ARI = 'ari:cloud:bitbucket::repository/ws/shared-payments-lib';

const dummyLlm: LlmRunner = {
  callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'rules_only' }),
};
const dummyJobs: JobManager = {
  createJob: async () => ({ jobId: 'job1', channel: 'ch1', realtimeToken: null }),
  updateJob: async () => undefined,
  enqueue: async () => undefined,
};
const dummyProductApi: ProductApiClient = {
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

async function seedUnrelatedProjects(dbHandle: TestDbHandle, persistedQueryKey: string | null) {
  const { db } = dbHandle;
  const now = '2026-12-14 08:00:00.000';
  // Deliberately give NOVA, ORBIT, and NEBULA completely unrelated project & area names,
  // zero overlapping code clues, zero subscriptions, and zero preloaded recipients.
  await db.execute(
    `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
     VALUES
       ('01AREA_NOVA_01', 'NOVA', 'nova-core-alpha', NULL, '["alpha/"]', 'acc_u', ?),
       ('01AREA_ORBIT_1', 'ORBIT', 'orbit-ledger-beta', NULL, '["beta/"]', 'acc_u', ?),
       ('01AREA_NEBULA1', 'NEBULA', 'nebula-ui-gamma', NULL, '["gamma/"]', 'acc_u', ?)`,
    [now, now, now],
  );
  await db.execute(
    `INSERT INTO close_calls
     (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
      path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
      occurred_at, confirmed_at, created_at, updated_at, is_demo)
     VALUES ('01CC_NOVA_0001', 'NOVA', '7001', '01AREA_NOVA_01', ?,
             'Duplicate payment capture on retry A, A, B', 'money', ?, '[]', 'confirmed', NULL, 'explicit',
             0, 0, 0.9, NULL, ?, ?, ?, ?, 0)`,
    [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!, now, now, now, now],
  );
  await db.execute(
    `INSERT INTO signals (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
     VALUES ('01SIG_NOVA_001', '01CC_NOVA_0001', 'thanks', 'jira', 'jira:issue:7001', 'h_nova_1', 'acc_u', ?, '{}', ?)`,
    [now, now],
  );
  if (persistedQueryKey) {
    await db.execute(
      `INSERT INTO settings (scope_key, key_name, value, updated_by, updated_at)
       VALUES ('site', 'graph.sharedRepoQueryKey', ?, 'acc_admin', ?)`,
      [JSON.stringify(persistedQueryKey), now],
    );
  }
}

describe('Package 6 — Genuine Teamwork Graph discovery, negative controls, permissions, and fallbacks', () => {
  it('discovers unrelated project ORBIT from NOVA strictly via shared repository Graph artifacts, excludes negative control NEBULA, and keeps draft awaiting human approval', async () => {
    handle = await createTestDb();
    await seedUnrelatedProjects(handle, 'pq-shared-repo-v1');
    const { db } = handle;

    const transport: GraphTransport = {
      async execute(_q, _vars, operationName) {
        if (operationName === 'closecall_work_item_dev_artifacts') {
          return {
            status: 200,
            body: {
              data: {
                jiraWorkItemDevelopmentArtifacts: {
                  edges: [
                    {
                      node: {
                        __typename: 'ExternalRepository',
                        id: SHARED_REPO_ARI,
                        name: 'shared-payments-lib',
                      },
                    },
                  ],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          };
        }
        if (operationName === 'closecall_shared_repo_persisted') {
          return {
            status: 200,
            body: {
              data: {
                teamworkGraphPersistedQuery: {
                  rows: [
                    {
                      projectKey: 'ORBIT',
                      repoAri: SHARED_REPO_ARI,
                      issueAri: 'ari:cloud:jira::issue/8002',
                    },
                    // Inaccessible project returned by Graph must be stripped by viewer permission check
                    {
                      projectKey: 'SECRET',
                      repoAri: SHARED_REPO_ARI,
                      issueAri: 'ari:cloud:jira::issue/9999',
                    },
                  ],
                },
              },
            },
          };
        }
        return { status: 200, body: { data: {} } };
      },
    };

    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async (_viewer, project) =>
        project === 'NOVA' || project === 'ORBIT' || project === 'NEBULA',
      canCreateJiraComponent: async () => true,
    };

    const svc = createCallbackService({
      db,
      llm: dummyLlm,
      permissions,
      jobs: dummyJobs,
      productApi: dummyProductApi,
      graphTransport: transport,
    });

    const drafted = await svc.draftCallbackForCloseCall({
      viewerAccountId: 'acc_u',
      closeCallId: '01CC_NOVA_0001',
      sourceProjectId: 'NOVA',
      sourceIssueId: '7001',
      areaId: '01AREA_NOVA_01',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Deduplicate captures per distinct operation.',
      proposedFix: 'Allow one effect per distinct capture operation.',
    });

    expect(drafted.callbackId).toBeTruthy();
    expect(drafted.graphFallbackNotice).toBeNull();

    // Callback remains in draft (human approval required before delivery!)
    const cbRow = await db.queryOne<{ status: string }>(
      'SELECT status FROM callbacks WHERE id = ?',
      [drafted.callbackId!],
    );
    expect(cbRow?.status).toBe('draft');

    // Only ORBIT is suggested (provenance = graph + shared repo ARI); NEBULA (negative control) & SECRET (denied) are absent!
    const recipients = await db.queryRows<{
      project_id: string;
      match_info: string;
      delivered_at: string | null;
    }>('SELECT project_id, match_info, delivered_at FROM callback_recipients WHERE callback_id = ?', [
      drafted.callbackId!,
    ]);
    expect(recipients.map((r) => r.project_id)).toEqual(['ORBIT']);
    expect(recipients[0]!.delivered_at).toBeNull();
    const info = JSON.parse(recipients[0]!.match_info) as { method: string; reasons: string[] };
    expect(info.method).toBe('graph');
    expect(info.reasons[0]).toContain(SHARED_REPO_ARI);
    expect(info.reasons[0]).toContain('Teamwork Graph');

    // Negative control: NEBULA has zero shared repo, zero recipients, zero leaked SECRET metadata
    expect(handle.dumpAllRowsText()).not.toContain('SECRET');
    expect(recipients.some((r) => r.project_id === 'NEBULA')).toBe(false);
  });

  it('handles missing persisted query config, empty Graph response with failed probe, and unavailable Graph service with clear fallback labels', async () => {
    // Case A: Missing persisted query key -> labeled fallback notice, never fakes Graph discovery
    handle = await createTestDb();
    await seedUnrelatedProjects(handle, null);
    const transportHasArtifacts: GraphTransport = {
      async execute(_q, _vars, op) {
        if (op === 'closecall_work_item_dev_artifacts') {
          return {
            status: 200,
            body: {
              data: {
                jiraWorkItemDevelopmentArtifacts: {
                  edges: [{ node: { __typename: 'ExternalRepository', id: SHARED_REPO_ARI } }],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          };
        }
        return { status: 200, body: { data: {} } };
      },
    };
    const perms: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };

    const svcMissingKey = createCallbackService({
      db: handle.db,
      llm: dummyLlm,
      permissions: perms,
      jobs: dummyJobs,
      productApi: dummyProductApi,
      graphTransport: transportHasArtifacts,
    });
    const resMissing = await svcMissingKey.draftCallbackForCloseCall({
      viewerAccountId: 'acc_u',
      closeCallId: '01CC_NOVA_0001',
      sourceProjectId: 'NOVA',
      sourceIssueId: '7001',
      areaId: '01AREA_NOVA_01',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Lesson',
      proposedFix: null,
    });
    expect(resMissing.callbackId).toBeNull();
    expect(resMissing.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);
    handle.close();

    // Case B: Empty Graph response + empty health probe (missing scope) -> labeled fallback
    handle = await createTestDb();
    await seedUnrelatedProjects(handle, 'pq-shared-repo-v1');
    const transportEmpty: GraphTransport = {
      async execute() {
        return {
          status: 200,
          body: {
            data: {
              jiraWorkItemDevelopmentArtifacts: {
                edges: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        };
      },
    };
    const svcEmpty = createCallbackService({
      db: handle.db,
      llm: dummyLlm,
      permissions: perms,
      jobs: dummyJobs,
      productApi: dummyProductApi,
      graphTransport: transportEmpty,
    });
    const resEmpty = await svcEmpty.draftCallbackForCloseCall({
      viewerAccountId: 'acc_u',
      closeCallId: '01CC_NOVA_0001',
      sourceProjectId: 'NOVA',
      sourceIssueId: '7001',
      areaId: '01AREA_NOVA_01',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Lesson',
      proposedFix: null,
    });
    expect(resEmpty.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);
    handle.close();

    // Case C: Unavailable Graph service (HTTP 503) -> labeled fallback
    handle = await createTestDb();
    await seedUnrelatedProjects(handle, 'pq-shared-repo-v1');
    const transportDown: GraphTransport = {
      async execute() {
        return { status: 503, body: { errors: [{ message: 'Service unavailable' }] } };
      },
    };
    const svcDown = createCallbackService({
      db: handle.db,
      llm: dummyLlm,
      permissions: perms,
      jobs: dummyJobs,
      productApi: dummyProductApi,
      graphTransport: transportDown,
    });
    const resDown = await svcDown.draftCallbackForCloseCall({
      viewerAccountId: 'acc_u',
      closeCallId: '01CC_NOVA_0001',
      sourceProjectId: 'NOVA',
      sourceIssueId: '7001',
      areaId: '01AREA_NOVA_01',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Lesson',
      proposedFix: null,
    });
    expect(resDown.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);
  });

  it('supports curated Graph wrapper response shapes, re-filters cached results on permission revocation, and preserves fallback provenance in inbox & dependency intelligence', async () => {
    handle = await createTestDb();
    await seedUnrelatedProjects(handle, 'pq-shared-repo-v1');
    const { db } = handle;

    let transportCalls = 0;
    const wrappedTransport: GraphTransport = {
      async execute(_q, _vars, operationName) {
        transportCalls += 1;
        if (operationName === 'closecall_work_item_dev_artifacts') {
          return {
            status: 200,
            body: {
              data: {
                jiraWorkItemDevelopmentArtifacts: {
                  __typename: 'JiraWorkItemDevelopmentArtifactsResponse',
                  data: {
                    edges: [
                      {
                        node: {
                          __typename: 'PullRequest',
                          id: 'ari:cloud:bitbucket::pullrequest/ws/shared-payments-lib/1',
                          title: 'Retry fix',
                          containerId: SHARED_REPO_ARI,
                        },
                      },
                    ],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              },
            },
          };
        }
        if (operationName === 'closecall_shared_repo_persisted') {
          return {
            status: 200,
            body: {
              data: {
                customQuery: {
                  data: [
                    { projectKey: 'ORBIT', repoAri: SHARED_REPO_ARI, issueAri: 'ari:cloud:jira::issue/8002' },
                    { projectKey: 'SECRET', repoAri: SHARED_REPO_ARI, issueAri: 'ari:cloud:jira::issue/9999' },
                  ],
                },
              },
            },
          };
        }
        return { status: 200, body: { data: {} } };
      },
    };

    const graph = createTeamworkGraphClient(db, wrappedTransport);
    let allowOrbit = true;
    const canAccess = async (projectKey: string) =>
      projectKey === 'NOVA' || (projectKey === 'ORBIT' && allowOrbit);

    // First call populates graph_cache AFTER filtering out SECRET
    const first = await graph.findTeamsSharingRisk({
      viewerAccountId: 'acc_u',
      issueAri: 'ari:cloud:jira::issue/7001',
      sourceProjectKey: 'NOVA',
      persistedQueryKey: 'pq-shared-repo-v1',
      canAccessProject: canAccess,
    });
    expect(first.ok).toBe(true);
    expect(first.data?.map((d) => d.projectKey)).toEqual(['ORBIT']);
    expect(handle.dumpAllRowsText()).not.toContain('SECRET');
    expect(transportCalls).toBe(2);

    // Revoke access to ORBIT within cache TTL -> cached read MUST re-filter and return []
    allowOrbit = false;
    const second = await graph.findTeamsSharingRisk({
      viewerAccountId: 'acc_u',
      issueAri: 'ari:cloud:jira::issue/7001',
      sourceProjectKey: 'NOVA',
      persistedQueryKey: 'pq-shared-repo-v1',
      canAccessProject: canAccess,
    });
    expect(second.ok).toBe(true);
    expect(second.data).toEqual([]);
    expect(transportCalls).toBe(2); // Served from cache without leaking revoked ORBIT

    // Verify fallback provenance & explicit GRAPH_FALLBACK_NOTICE survive in callback inbox & dependency intelligence
    handle.close();
    handle = await createTestDb();
    await seedUnrelatedProjects(handle, null); // Unconfigured persisted query key
    const now = '2026-12-14 08:05:00.000';
    // Add shared code clue between NOVA and ORBIT so fallback finds ORBIT honestly via clues
    await handle.db.execute(
      `INSERT INTO code_clues (id, clue, kind, project_id, close_call_id, issue_id, source_ref, created_at)
       VALUES ('01CLUE_FB_1', 'src/shared/retry.ts', 'path', 'NOVA', '01CC_NOVA_0001', '7001', 'jira:issue:7001', ?),
              ('01CLUE_FB_2', 'src/shared/retry.ts', 'path', 'ORBIT', NULL, '8002', 'jira:issue:8002', ?)`,
      [now, now],
    );
    const permsAll: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };
    const transportUnavailable: GraphTransport = {
      async execute() {
        return { status: 503, body: { errors: [{ message: 'Graph unavailable' }] } };
      },
    };
    const cbSvc = createCallbackService({
      db: handle.db,
      llm: dummyLlm,
      permissions: permsAll,
      jobs: dummyJobs,
      productApi: dummyProductApi,
      graphTransport: transportUnavailable,
    });
    const drafted = await cbSvc.draftCallbackForCloseCall({
      viewerAccountId: 'acc_u',
      closeCallId: '01CC_NOVA_0001',
      sourceProjectId: 'NOVA',
      sourceIssueId: '7001',
      areaId: '01AREA_NOVA_01',
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      lesson: 'Deduplicate captures per distinct operation.',
      proposedFix: null,
    });
    expect(drafted.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);
    expect(drafted.callbackId).toBeTruthy();
    await cbSvc.approveCallback('acc_admin', {
      callbackId: drafted.callbackId!,
      lesson: 'Deduplicate captures per distinct operation.',
      proposedFix: null,
    });

    const inbox = await cbSvc.getCallbackInbox('acc_u', 'ORBIT');
    expect(inbox.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);
    expect(inbox.callbacks).toHaveLength(1);
    expect(inbox.callbacks[0]!.matchInfo?.method).toBe('clues');
    expect(inbox.callbacks[0]!.matchInfo?.reasons[0]).toBe('Matching area or code clue');

    const stratSvc = createStrategyService({
      db: handle.db,
      permissions: permsAll,
      productApi: dummyProductApi,
      graphTransport: transportUnavailable,
    });
    const dep = await stratSvc.getDependencyIntelligence('acc_u', 'NOVA');
    expect(dep.graphAvailable).toBe(false);
    expect(dep.graphFallbackNotice).toBe(GRAPH_FALLBACK_NOTICE);
    expect(dep.edges.every((e) => e.directness === 'area_clue_fallback')).toBe(true);
  });
});
