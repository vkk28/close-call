import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createBackfillService } from './backfillService';
import { createForgeProductApiClient } from '../platform/jiraClient';
import { createForgeJobManager } from '../platform/jobs';
import { UpdateSettingsInputSchema } from '@close-call/contracts';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import { getScopedSettings, saveScopedSettings } from '../platform/settingsStore';

const { request, enqueue } = vi.hoisted(() => ({ request: vi.fn(), enqueue: vi.fn() }));
vi.mock('@forge/api', () => ({
  default: { asApp: () => ({ requestJira: request }) },
  route: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
}));
vi.mock('@forge/events', () => ({
  Queue: class {
    push = enqueue;
  },
}));
vi.mock('@forge/realtime', () => ({
  signRealtimeToken: async () => ({}),
  publishGlobal: async () => {},
}));

let handle: TestDbHandle;
const requestPage = (data: unknown) =>
  request.mockResolvedValueOnce({ ok: true, json: async () => data });
const comment = (id: string, age = 0) => ({
  id,
  created: new Date(Date.now() - age * 86400000).toISOString(),
  updated: new Date().toISOString(),
  body: 'good catch, this would have refunded every order twice private_marker',
  author: { accountId: 'judge' },
});
const issue = (id: string, key: string, comments: unknown[] = [], total = comments.length) => ({
  id,
  key: key + '-' + id,
  fields: {
    project: { id: '12000', key },
    summary: 'private_summary',
    comment: { comments, total },
  },
});
const llm = vi.fn();
const browse = vi.fn();
beforeEach(async () => {
  vi.resetAllMocks();
  handle = await createTestDb();
  llm.mockResolvedValue({ ok: false, budgetExhausted: false, reason: 'unavailable' });
  browse.mockResolvedValue(true);
});
afterEach(() => handle.close());
function service(opts?: { modelEnabled?: boolean }) {
  return createBackfillService({
    db: handle.db,
    productApi: createForgeProductApiClient(),
    llm: {
      isEnabled: () => Boolean(opts?.modelEnabled),
      callJson: llm,
    },
    jobs: createForgeJobManager(handle.db),
    permissions: {
      isViewerInTeam: browse,
      visibleTo: async () => ({}),
      canCreateJiraComponent: async () => false,
    },
  });
}

describe('Jira historical scan', () => {
  it('follows independent issue and comment pages, then moves to the next project with no cursor', async () => {
    const scan = service();
    const { jobId } = await scan.startBackfill('admin', { projectKeys: [' bill ', 'BILL', 'CHK'] });
    requestPage({
      issues: [issue('1', 'BILL', [comment('old', 91)], 2)],
      isLast: false,
      nextPageToken: 'continue',
    });
    requestPage({ startAt: 0, total: 2, comments: [comment('old', 91)] });
    requestPage({ startAt: 1, total: 2, comments: [comment('new')] });
    requestPage({ issues: [issue('2', 'BILL')], isLast: true });
    requestPage({ issues: [issue('3', 'CHK')], isLast: true });
    const competing = await Promise.all([
      scan.runBackfillBatch(jobId),
      scan.runBackfillBatch(jobId),
    ]);
    expect(competing).toContainEqual({ status: 'ignored' });
    expect(await scan.getJob(jobId)).toMatchObject({
      status: 'queued',
      progress: { completed: 0, total: 2, processedIssues: 1, suggestionsCreated: 1 },
    });
    expect(await scan.runBackfillBatch(jobId)).toMatchObject({ completed: 1, processedIssues: 2 });
    expect(await scan.runBackfillBatch(jobId)).toMatchObject({
      status: 'done',
      completed: 2,
      processedIssues: 3,
      suggestionsCreated: 1,
    });
    expect(await scan.runBackfillBatch(jobId)).toEqual({ status: 'ignored' });
    expect(enqueue).toHaveBeenCalledTimes(3);
    expect(llm).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[2]?.[0]).toContain('startAt=1');
    expect(JSON.parse(request.mock.calls[3]?.[1].body).nextPageToken).toBe('continue');
    const finalQuery = JSON.parse(request.mock.calls[4]?.[1].body);
    expect(finalQuery.nextPageToken).toBeUndefined();
    expect(finalQuery.jql).toContain('"CHK"');
    expect(
      await handle.db.queryRows('SELECT project_id,issue_id,origin,status FROM close_calls'),
    ).toEqual([{ project_id: 'BILL', issue_id: '1', origin: 'backfill', status: 'suggested' }]);
    expect(handle.dumpAllRowsText()).not.toMatch(/private_marker|private_summary/);
  });

  it('resumes a long thread at its exact next candidate without counting the issue twice', async () => {
    const scan = service();
    const { jobId } = await scan.startBackfill('admin', { projectKeys: ['BILL'] });
    const thread = issue(
      '1',
      'BILL',
      Array.from({ length: 21 }, (_, i) => comment(String(i))),
    );
    requestPage({ issues: [thread] });
    requestPage({ issues: [thread] });
    expect(await scan.runBackfillBatch(jobId)).toMatchObject({
      step: 'scanning',
      processedIssues: 0,
    });
    expect(llm).toHaveBeenCalledTimes(20);
    expect(await scan.runBackfillBatch(jobId)).toMatchObject({ step: 'done', processedIssues: 1 });
    expect(llm).toHaveBeenCalledTimes(21);
  });

  it('can reclaim a checkpoint if a previous consumer timed out', async () => {
    const scan = service();
    const { jobId } = await scan.startBackfill('admin', { projectKeys: ['BILL'] });
    await handle.db.execute(
      "UPDATE jobs SET status = 'running', updated_at = '2000-01-01 00:00:00.000' WHERE id = ?",
      [jobId],
    );
    requestPage({ issues: [], isLast: true });
    expect(await scan.runBackfillBatch(jobId)).toMatchObject({ status: 'done', completed: 1 });
  });

  it('refuses malformed or inaccessible project keys before creating a job', async () => {
    const scan = service();
    for (const projectKeys of [[], ['BILL" OR 1=1'], ['123']]) {
      await expect(scan.startBackfill('viewer', { projectKeys })).rejects.toThrow(/valid/);
    }
    browse.mockResolvedValue(false);
    await expect(scan.startBackfill('viewer', { projectKeys: ['BILL'] })).rejects.toThrow(/access/);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('processes Stage 1 rules in rules-only mode at cap 0 when external AI is disabled, while preserving budget_stopped when external AI is enabled', async () => {
    // 1. Public default: external AI disabled + cap 0 -> scans and creates Stage 1 rules-only suggestions!
    await saveScopedSettings(handle.db, 'site', { llmDailyCallsSmall: 0 }, 'admin');
    const rulesOnlyScan = service({ modelEnabled: false });
    requestPage({ issues: [issue('10', 'BILL', [comment('c10')])], isLast: true });
    const { jobId: rulesJobId } = await rulesOnlyScan.startBackfill('admin', { projectKeys: ['BILL'] });
    await rulesOnlyScan.runBackfillBatch(rulesJobId);
    expect(await rulesOnlyScan.getJob(rulesJobId)).toMatchObject({
      status: 'done',
      progress: { step: 'done', budgetStopped: false, completed: 1, suggestionsCreated: 1 },
    });

    // 2. Intentional pause / exhausted budget when external AI IS enabled -> budget_stopped without requesting a page
    request.mockClear();
    const enabledScan = service({ modelEnabled: true });
    const { jobId } = await enabledScan.startBackfill('admin', { projectKeys: ['BILL'] });
    await enabledScan.runBackfillBatch(jobId);
    expect(await enabledScan.getJob(jobId)).toMatchObject({
      status: 'done',
      progress: { step: 'budget_stopped', budgetStopped: true, completed: 0 },
    });
    expect(request).not.toHaveBeenCalled();
  });

  it('marks interrupted search, invalid cursor, and queue errors as failures without recording their content', async () => {
    const scan = service();
    request.mockRejectedValueOnce(new Error('private_marker'));
    requestPage({ issues: [], isLast: false });
    requestPage({ issues: [], nextPageToken: 'another' });
    for (let i = 0; i < 3; i++) {
      const { jobId } = await scan.startBackfill('admin', { projectKeys: ['BILL'] });
      if (i === 2) enqueue.mockRejectedValueOnce(new Error('private_marker'));
      await scan.runBackfillBatch(jobId);
      expect(await scan.getJob(jobId)).toMatchObject({
        status: 'failed',
        progress: { step: 'failed', completed: 0 },
      });
    }
    enqueue.mockRejectedValueOnce(new Error('private_marker'));
    await expect(scan.startBackfill('admin', { projectKeys: ['BILL'] })).rejects.toThrow(
      /could not finish/,
    );
    expect(handle.dumpAllRowsText()).not.toContain('private_marker');
  });
});

it('honors a zero cap without resetting the site team, and upgrades legacy minimums on read', async () => {
  await saveScopedSettings(
    handle.db,
    'site',
    { teamDefinition: 'reviewers', crossTeamMinGroupSize: 2 },
    'admin',
  );
  const patch = UpdateSettingsInputSchema.parse({ values: { llmDailyCallsSmall: 0 } });
  expect(patch.values).toEqual({ llmDailyCallsSmall: 0 });
  await saveScopedSettings(handle.db, 'site', patch.values!, 'admin');
  expect(await getScopedSettings(handle.db)).toMatchObject({
    teamDefinition: 'reviewers',
    crossTeamMinGroupSize: 5,
    llmDailyCallsSmall: 0,
  });
  expect(
    UpdateSettingsInputSchema.safeParse({ values: { crossTeamMinGroupSize: 4 } }).success,
  ).toBe(false);
});

it('suppresses small totals and groups, excluding demo and minor records before counting', async () => {
  const svc = service();
  const add = (id: number, demo = false, impact = 'money') =>
    handle.db.execute(
      `INSERT INTO close_calls
    (id, project_id, fault_vector_id, consequence, impact_class, save_layer_id, path, status, origin, occurred_at, created_at, updated_at, is_demo)
    VALUES (?, 'PAY', ?, 'Example', ?, ?, '[]', 'confirmed','explicit',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,?)`,
      [
        String(id),
        DEFAULT_FV_IDS[id === 5 ? 'other' : 'retry_idempotency']!,
        impact,
        DEFAULT_LAYER_IDS['tests']!,
        demo,
      ],
    );
  for (let i = 1; i < 5; i++) await add(i);
  await add(6, true);
  await add(7, false, 'minor');
  expect(await svc.getCrossTeamView()).toMatchObject({
    enoughData: false,
    totalRecordedCloseCalls: null,
    bySaveLayer: [],
  });
  await add(5);
  expect(await svc.getCrossTeamView()).toMatchObject({
    enoughData: true,
    totalRecordedCloseCalls: 5,
    byFaultVector: [],
    bySaveLayer: [{ count: 5 }],
  });
});
