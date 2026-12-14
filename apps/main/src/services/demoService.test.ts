import { afterEach, describe, expect, it, vi } from 'vitest';
import { SampleExerciseResultSchema } from '@close-call/contracts';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createDemoService, type DemoProductProvisioner } from './demoService';
import { createMapService } from './mapService';
import { createBackfillService } from './backfillService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import type { JobManager } from '../platform/jobs';
import type { PermissionGate } from '../platform/permissions';
import type { LlmRunner } from '../platform/llm';
import type { ProductApiClient } from '../platform/jiraClient';

let handle: TestDbHandle | null = null;
afterEach(() => {
  handle?.close();
  handle = null;
});

describe('M6 demo workspace lifecycle, sample exercise, cross-team demo isolation, and backfill', () => {
  it('loads demo with exact Billing 14/11/0/6/4 numbers, excludes demo from cross-team view, resets & removes only batch rows', async () => {
    handle = await createTestDb();
    const { db } = handle;

    const deletedProjects: string[] = [];
    const deletedSpaces: string[] = [];
    const provisioner: DemoProductProvisioner = {
      createJiraProjectAsUser: async ({ key }) => ({ id: `pid_${key}`, key }),
      createJiraIssueAsUser: async ({ projectKey, summary }) => ({
        id: `iid_${projectKey}_${summary.slice(0, 8)}`,
        key: `${projectKey}-1`,
      }),
      addJiraCommentAsUser: async () => 'cmt-1',
      deleteJiraProjectAsUser: async (key) => {
        deletedProjects.push(key);
      },
      createConfluenceSpaceAsUser: async ({ key }) => ({ id: `sid_${key}`, key }),
      createConfluencePageAsUser: async ({ title }) => ({ id: `pg_${title.slice(0, 6)}` }),
      deleteConfluenceSpaceAsUser: async (key) => {
        deletedSpaces.push(key);
      },
    };

    const jobs: JobManager = {
      enqueue: async () => undefined,
      createJob: async () => ({ jobId: '01JOB_BF1', channel: 'cc-job-01JOB_BF1', realtimeToken: null }),
      updateJob: async () => undefined,
    };
    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };
    const mockLlm: LlmRunner = {
      callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'rules-only' }),
    };
    const productApi: ProductApiClient = {
      getJiraIssueAsApp: async () => null,
      getJiraCommentAsApp: async () => null,
      getConfluenceCommentAsApp: async () => null,
      getUserDisplayName: async () => 'Admin',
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

    // Insert a real non-demo close call in another project to confirm demo reset/remove NEVER touches it!
    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES ('01REAL_NON_DEMO_CC00000001', 'REALPROD', '99999', NULL, ?,
               'Real production non-demo close call', 'money', ?, '[]', 'confirmed', NULL, 'explicit',
               0, 1, 0.9, NULL, '2026-12-10 00:00:00.000', '2026-12-10 00:01:00.000',
               '2026-12-10 00:00:00.000', '2026-12-10 00:01:00.000', 0)`,
      [DEFAULT_FV_IDS['retry_idempotency']!, DEFAULT_LAYER_IDS['human_review']!],
    );

    const demo = createDemoService({ db, jobs, provisioner });
    const mapService = createMapService({ db, permissions });
    const backfill = createBackfillService({ db, llm: mockLlm, jobs, permissions, productApi });

    // Load demo
    const loaded = await demo.loadDemo('acc_admin', { mode: 'create_new' }, true);
    expect(loaded.activeBatch?.status).toBe('ready');
    const batchId = loaded.activeBatch!.id;

    // Verify Billing's exact story numbers (section 13.1):
    // 0 incidents, 14 recorded close calls, 11 first spotted by Priya (sample), 0 by tests, 6 agent-written, 4 retry
    const billingMap = await mapService.getDefenseMap('acc_admin', { projectId: 'CCBILL' });
    expect(billingMap.hasDemoData).toBe(true);
    expect(billingMap.totals.escapes).toBe(0);
    expect(billingMap.totals.recordedCloseCalls).toBe(14);
    expect(billingMap.totals.catchConcentration?.topCatcherDisplay).toBe('Priya (sample)');
    expect(billingMap.totals.catchConcentration?.topCatcherCount).toBe(11);
    expect(billingMap.totals.agentAuthoredCount).toBe(6);

    const testsSlice = billingMap.slices.find((s) => s.keyName === 'tests')!;
    expect(testsSlice.stoppedCount).toBe(0);

    const retryLane = billingMap.lanes.find((l) => l.keyName === 'retry_idempotency')!;
    expect(retryLane.totalCount).toBe(4);
    expect(billingMap.protectionLostCards).toHaveLength(1);

    // Recorded runs loaded from real pytest output (including discovery miss & weakened assertion)
    const runs = await demo.getRecordedRuns('01DEMO_HOLE_EARLIER_TEST03');
    expect(runs.runs).toHaveLength(5);
    expect(runs.runs[1]?.stage).toBe('moved');
    expect(runs.runs[1]?.result).toBe('miss');
    expect(runs.runs[3]?.stage).toBe('weakened');
    expect(runs.runs[3]?.testsSelected).toHaveLength(4);
    expect(runs.runs[3]?.result).toBe('miss');

    // Cross-team view MUST exclude demo records (only sees the 1 real non-demo row -> < 5 -> enoughData: false)
    const cross = await backfill.getCrossTeamView();
    expect(cross.enoughData).toBe(false);
    expect(cross.totalRecordedCloseCalls).toBeNull();

    // A real record in the same project but on an unrelated work item must survive too.
    await db.execute("UPDATE close_calls SET project_id = 'CCCHK' WHERE issue_id = '99999'");
    await db.execute(`INSERT INTO exposure_checks (id, recipient_id, status, requested_by)
      SELECT 'demo-exposure', id, 'done', 'viewer' FROM callback_recipients LIMIT 1`);
    await db.execute("INSERT INTO citation_refs (owner_kind, owner_id, source_ref) VALUES ('exposure', 'demo-exposure', 'confluence:page:22')");
    await db.execute(`INSERT INTO rule_checks (id, guardrail_id, guardrail_revision, case_set, model, prompt_version, status, created_at)
      SELECT 'demo-check', id, revision, '[]', 'demo', 'v1', 'done', created_at FROM guardrails LIMIT 1`);
    expect(await db.queryRows("SELECT key_name FROM settings WHERE key_name LIKE 'rulecheck.cases.%'")).toEqual([]);

    // Reset restores starting state and keeps untracked items untouched.
    await demo.resetDemo('acc_admin', {
      batchId,
      deleteAddedComments: false,
      confirmedDeleteComments: false,
    });
    const realRowAfterReset = await db.queryOne<{ id: string }>(
      "SELECT id FROM close_calls WHERE id = '01REAL_NON_DEMO_CC00000001'",
    );
    expect(realRowAfterReset?.id).toBe('01REAL_NON_DEMO_CC00000001');

    expect(await db.queryRows('SELECT id FROM exposure_checks')).toEqual([]);
    expect(await db.queryRows('SELECT owner_id FROM citation_refs')).toEqual([]);
    expect(await db.queryRows('SELECT id FROM rule_checks')).toEqual([]);
    expect(await db.queryRows("SELECT id FROM close_calls WHERE is_demo = TRUE AND status = 'confirmed'")).toHaveLength(15);

    // Resetting also recovers a failed demo batch cleanly back to ready
    await db.execute("UPDATE demo_batches SET status = 'failed' WHERE id = ?", [batchId]);
    await demo.resetDemo('acc_admin', {
      batchId,
      deleteAddedComments: false,
      confirmedDeleteComments: false,
    });
    expect((await demo.getDemoStatus()).activeBatch?.status).toBe('ready');

    // Remove requires typed confirmation
    await expect(
      demo.removeDemo('acc_admin', { batchId, confirmBatchName: 'wrong' }),
    ).rejects.toThrow(/confirmation/i);

    const removed = await demo.removeDemo('acc_admin', {
      batchId,
      confirmBatchName: 'Close Call demo',
    });
    expect(removed.status).toBe('removed');
    expect(deletedProjects.sort()).toEqual(['CCANL', 'CCBILL', 'CCCHK', 'CCREF']);
    expect(deletedSpaces).toEqual(['CCDEMO']);

    expect(await db.queryRows("SELECT account_id FROM accounts WHERE account_id LIKE 'demo-bot-%'")).toEqual([]);
    expect(await db.queryRows("SELECT id FROM close_calls WHERE is_demo = TRUE")).toEqual([]);
    await expect(demo.resetDemo('acc_admin', { batchId, deleteAddedComments: false, confirmedDeleteComments: false })).rejects.toThrow(/ready/);

    // The untracked row must still exist after removal.
    const realRowAfterRemove = await db.queryOne<{ id: string }>(
      "SELECT id FROM close_calls WHERE id = '01REAL_NON_DEMO_CC00000001'",
    );
    expect(realRowAfterRemove?.id).toBe('01REAL_NON_DEMO_CC00000001');
  });

  it('stops on a project-key collision, leaves a removable failed batch, and never deletes an unowned container', async () => {
    handle = await createTestDb();
    const { db } = handle;
    const createdIssues = vi.fn(async ({ projectKey, summary }) => ({ id: projectKey + summary, key: projectKey + '-1' }));
    const deleteProject = vi.fn();
    const deleteSpace = vi.fn();
    const provisioner: DemoProductProvisioner = {
      createJiraProjectAsUser: async ({ key }) => key === 'CCBILL' ? null : { id: 'id-' + key, key },
      createJiraIssueAsUser: createdIssues,
      addJiraCommentAsUser: async () => null,
      createConfluenceSpaceAsUser: async () => null,
      createConfluencePageAsUser: async () => null,
      deleteJiraProjectAsUser: deleteProject,
      deleteConfluenceSpaceAsUser: deleteSpace,
    };
    const demo = createDemoService({ db, jobs: {} as JobManager, provisioner });
    await expect(demo.loadDemo('admin', { mode: 'create_new' })).rejects.toThrow(/setup failed/);
    const batch = (await demo.getDemoStatus()).activeBatch!;
    expect(batch.status).toBe('failed');
    expect(createdIssues.mock.calls.some(([input]) => input.projectKey === 'CCBILL')).toBe(false);
    await db.execute(`INSERT INTO demo_records (batch_id, kind, record_ref, created_at)
      VALUES (?, 'jira_project', 'CCBILL', '2026-12-14'), (?, 'confluence_space', 'CCDEMO', '2026-12-14')`, [batch.id, batch.id]);
    await demo.removeDemo('admin', { batchId: batch.id, confirmBatchName: 'Close Call demo' });
    expect(deleteProject.mock.calls.map(([key, id]) => key + ':' + id).sort()).toEqual([
      'CCANL:id-CCANL', 'CCCHK:id-CCCHK', 'CCREF:id-CCREF',
    ]);
    expect(deleteSpace).not.toHaveBeenCalled();
    expect((await demo.getDemoStatus()).activeBatch).toBeNull();
  });

  it('removes only its own work items and leaves existing spaces untouched', async () => {
    handle = await createTestDb();
    const { db } = handle;
    const deleteProject = vi.fn();
    const deleteSpace = vi.fn();
    const deleteIssue = vi.fn();
    const createPage = vi.fn();
    let counter = 0;
    const demo = createDemoService({
      db, jobs: {} as JobManager,
      provisioner: {
        createJiraProjectAsUser: vi.fn(),
        createJiraIssueAsUser: async ({ projectKey }) => ({ id: 'issue-' + ++counter, key: projectKey + '-1' }),
        addJiraCommentAsUser: async () => null,
        createConfluenceSpaceAsUser: vi.fn(),
        createConfluencePageAsUser: createPage,
        deleteJiraProjectAsUser: deleteProject,
        deleteConfluenceSpaceAsUser: deleteSpace,
        deleteJiraIssueAsUser: deleteIssue,
      },
    });
    const loaded = await demo.loadDemo('admin', {
      mode: 'use_existing', existingConfluenceSpaceId: '55',
      existingProjects: { billing: 'PB', checkout: 'PC', refunds: 'PR', analytics: 'PA' },
    });
    await demo.removeDemo('admin', { batchId: loaded.activeBatch!.id, confirmBatchName: 'Close Call demo' });
    expect(deleteProject).not.toHaveBeenCalled();
    expect(deleteSpace).not.toHaveBeenCalled();
    expect(deleteIssue).toHaveBeenCalledTimes(counter);
    expect(createPage).not.toHaveBeenCalled();
  });

  it('runs built-in sample exercise with same-$60-different-ledger insight, live edit A,A,A, and rejects program text', async () => {
    handle = await createTestDb();
    const jobs: JobManager = {
      enqueue: async () => undefined,
      createJob: async () => ({ jobId: '01J', channel: 'c', realtimeToken: null }),
      updateJob: async () => undefined,
    };
    const demo = createDemoService({ db: handle.db, jobs });

    const aab = demo.runSampleExercise({ sequence: ['A', 'A', 'B'] });
    expect(SampleExerciseResultSchema.safeParse(aab).success).toBe(true);
    expect(aab.label).toBe('Sample exercise: built-in model, not your code');
    expect(aab.sameTotalDifferentLedger).toBe(true);
    expect(aab.versions[0]?.effects).toEqual(['A', 'A']);
    expect(aab.versions[0]?.totalDollars).toBe(60);
    expect(aab.versions[0]?.pass).toBe(false);
    expect(aab.versions[1]?.effects).toEqual(['A']);
    expect(aab.versions[1]?.totalDollars).toBe(30);
    expect(aab.versions[1]?.pass).toBe(false);
    expect(aab.versions[2]?.effects).toEqual(['A', 'B']);
    expect(aab.versions[2]?.totalDollars).toBe(60);
    expect(aab.versions[2]?.pass).toBe(true);

    // Changing B to another A changes expected effects from 2 to 1 (acceptance test!)
    const aaa = demo.runSampleExercise({ sequence: ['A', 'A', 'A'] });
    expect(aaa.expectedEffects).toEqual(['A']);

    // Program text MUST be rejected!
    expect(() =>
      demo.runSampleExercise({ sequence: ['process.exit(1)'] }),
    ).toThrow();
  });
});
