import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuleCheckCase } from '@close-call/contracts';
import type { LlmRunner } from '../platform/llm';
import type { JobManager } from '../platform/jobs';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createGuardrailService } from './guardrailService';

let handle: TestDbHandle;
beforeEach(async () => {
  handle = await createTestDb();
});
afterEach(() => {
  vi.restoreAllMocks();
  handle.close();
});

const cases: RuleCheckCase[] = [
  {
    id: 'private-case-id',
    category: 'duplicate_variant',
    diffExcerpt: '+ private-source-line',
    expectedBehavior: 'flag',
    expectedDefect: 'private-label',
    labeledBy: 'reviewer',
  },
];

async function setup(isDemo = false) {
  const { db } = handle;
  await db.execute(`INSERT INTO close_calls
    (id, project_id, consequence, impact_class, path, status, origin, occurred_at, created_at, updated_at)
    VALUES ('cc', 'PAY', 'Duplicate payment', 'money', '[]', 'confirmed', 'explicit', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`);
  await db.execute(`INSERT INTO holes
    (id, close_call_id, layer_id, artifact_kind, created_at)
    VALUES ('hole', 'cc', 'ai_review', 'guardrail', CURRENT_TIMESTAMP)`);
  if (isDemo) await db.execute('UPDATE holes SET is_demo = TRUE');
  const jobs: JobManager = {
    enqueue: vi.fn(async () => {}),
    updateJob: vi.fn(async () => {}),
    createJob: vi.fn(async () => ({ jobId: 'job', channel: 'test', realtimeToken: null })),
  };
  let reviews = 0;
  const llm: LlmRunner = {
    async callJson({ tier, messages }) {
      if (tier === 'large') reviews++;
      const draft = String(messages[1]?.content).includes('payment-client');
      return {
        ok: true,
        budgetExhausted: false,
        model: 'reference',
        inputTokens: 4,
        outputTokens: 5,
        data: (tier === 'small'
          ? { namesDefectAndConsequence: true }
          : {
              action: draft ? 'flag' : 'allow',
              finding: 'private-finding',
              consequence: 'private-output',
            }) as never,
      };
    },
  };
  const service = createGuardrailService({
    db,
    jobs,
    llm,
    permissions: {
      canCreateJiraComponent: async () => false,
      isViewerInTeam: async () => false,
      visibleTo: async () => ({}),
    },
  });
  const gr = await service.draftGuardrailForHole({
    holeId: 'hole',
    areaName: 'payment-client',
    paths: [],
    areaId: null,
    faultVectorName: 'Retry',
    consequence: 'Duplicate payment',
  });
  await service.saveRuleCheckCases('admin', { guardrailId: gr.id, cases });
  const start = async () => ({
    ...(await service.startRuleCheck('admin', gr.id, cases)),
    guardrailId: gr.id,
    cases,
  });
  return { start, service, jobs, llm, gr, reviews: () => reviews };
}

describe('Rule check queue', () => {
  it('keeps guardrails drafted on demo holes labeled and selects only the bundled cases', async () => {
    const { start, service, jobs, gr } = await setup(true);
    expect(gr.isDemo).toBe(true);
    expect(await service.getGuardrails()).toMatchObject([{ id: gr.id, isDemo: true }]);
    await start();
    expect(vi.mocked(jobs.enqueue).mock.calls[0]?.[1]).not.toHaveProperty('cases');
  });

  it('claims one concurrent delivery, then replays only the receipt without writing model text', async () => {
    const { start, service, jobs, reviews } = await setup();
    const body = await start();
    const run = () => service.runRuleCheckConsumer(body);
    const results = await Promise.all([run(), run()]);
    expect(results.map((result) => result.verdict).sort()).toEqual(['improved', 'incomplete']);
    expect(await run()).toEqual({ verdict: 'improved' });
    expect(reviews()).toBe(2);
    expect(await handle.db.queryRows('SELECT label, ref FROM evidence')).toEqual([
      { label: 'demonstrated', ref: 'rule_check:' + body.ruleCheckId },
    ]);
    expect(handle.dumpAllRowsText()).not.toContain('private-');
    expect(JSON.stringify(vi.mocked(jobs.updateJob).mock.calls)).not.toContain('private-');
  });

  it.each(['retired during scoring', 'retired at evidence insertion', 'revision changed'])(
    'rejects evidence when the guardrail is %s',
    async (when) => {
      const { start, service } = await setup();
      const body = await start();
      const execute = handle.db.execute.bind(handle.db);
      const hook =
        when === 'retired at evidence insertion' ? 'INSERT INTO evidence' : "SET status = 'done'";
      handle.db.execute = async (sql, params) => {
        if (sql.includes(hook)) {
          await execute(
            when === 'revision changed'
              ? 'UPDATE guardrails SET revision = revision + 1'
              : "UPDATE guardrails SET status = 'retired'",
          );
        }
        return execute(sql, params);
      };
      expect(await service.runRuleCheckConsumer(body)).toEqual({ verdict: 'incomplete' });
      expect(await service.getRuleCheck(body.ruleCheckId)).toMatchObject({
        status: 'failed',
        verdict: null,
      });
      expect(await handle.db.queryRows('SELECT id FROM evidence')).toEqual([]);
      expect(await handle.db.queryOne('SELECT demonstrated_at FROM holes')).toEqual({
        demonstrated_at: null,
      });
    },
  );

  it('stops malformed jobs before scoring and never retries failed rows', async () => {
    const { start, service, reviews } = await setup();
    const body = await start();
    const changed = [{ ...cases[0], diffExcerpt: '+ changed' }];
    expect(await service.runRuleCheckConsumer({ ...body, cases: changed })).toEqual({
      verdict: 'incomplete',
    });
    expect(await service.runRuleCheckConsumer(body)).toEqual({ verdict: 'incomplete' });
    expect(reviews()).toBe(0);
    expect(await service.getRuleCheck(body.ruleCheckId)).toMatchObject({ status: 'failed' });
  });

  it('stops before the Forge deadline without starting an unmatched pair', async () => {
    const { start, service, reviews } = await setup();
    const body = await start();
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(800_000);
    expect(await service.runRuleCheckConsumer(body)).toEqual({ verdict: 'incomplete' });
    expect(reviews()).toBe(0);
    expect(await service.getRuleCheck(body.ruleCheckId)).toMatchObject({ status: 'failed' });
  });

  it('rejects a comparison that used different reference models', async () => {
    const { start, service, llm } = await setup();
    const body = await start();
    let model = 0;
    llm.callJson = async () => ({
      ok: true,
      budgetExhausted: false,
      model: 'reviewer-' + ++model,
      inputTokens: 4,
      outputTokens: 3,
      data: { action: 'allow', finding: '', consequence: '' } as never,
    });
    expect(await service.runRuleCheckConsumer(body)).toEqual({ verdict: 'incomplete' });
    expect(model).toBe(2);
    expect(await service.getRuleCheck(body.ruleCheckId)).toMatchObject({ status: 'failed' });
  });

  it('redacts provider failures and finishes the job with an actionable failure', async () => {
    const { start, service, llm, jobs } = await setup();
    const body = await start();
    llm.callJson = async () => {
      throw new Error('private-provider-error');
    };
    expect(await service.runRuleCheckConsumer(body)).toEqual({ verdict: 'incomplete' });
    expect(await service.getRuleCheck(body.ruleCheckId)).toMatchObject({
      status: 'failed',
      finishedAt: expect.any(String),
    });
    expect(jobs.updateJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'failed', jobId: body.jobId }),
    );
    expect(JSON.stringify(vi.mocked(jobs.updateJob).mock.calls)).not.toContain('private-');
    expect(handle.dumpAllRowsText()).not.toContain('private-');
  });

  it.each(['createJob', 'enqueue'] as const)(
    'does not leave a permanently queued check after a %s error',
    async (method) => {
      const { start, jobs } = await setup();
      vi.mocked(jobs[method]).mockRejectedValueOnce(new Error('private-enqueue-error'));
      await expect(start()).rejects.toThrow('Could not queue the rule check.');
      expect(await handle.db.queryRows('SELECT status FROM rule_checks')).toEqual([
        { status: 'failed' },
      ]);
      expect(handle.dumpAllRowsText()).not.toContain('private-');
    },
  );
});
