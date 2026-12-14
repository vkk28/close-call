import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { saveScopedSettings } from './settingsStore';
import { createForgeLlmRunner, getTodayLlmUsage } from './llm';
import { createTeamworkGraphClient } from './graph';

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('@forge/llm', () => ({ chat, list: async () => ({ models: [] }) }));
const marker = 'private-provider-content';
const request = {
  tier: 'small' as const,
  messages: [{ role: 'user' as const, content: marker }],
  schema: z.object({ ok: z.boolean() }).strict(),
};
const reply = (content: unknown) => ({
  choices: [{ message: { content } }],
  usage: { input_tokens: 5, output_tokens: 3 },
});
let handle: TestDbHandle;
beforeEach(async () => {
  handle = await createTestDb();
  chat.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  handle.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Forge call boundaries', () => {
  it('reserves one atomic slot per attempt under concurrency, separately for each tier', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 2, llmDailyCallsLarge: 0 }, null);
    chat.mockResolvedValue(reply('{"ok":true}'));
    const runner = createForgeLlmRunner(db);
    const results = await Promise.all(Array.from({ length: 10 }, () => runner.callJson(request)));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => r.budgetExhausted)).toHaveLength(8);
    expect(await runner.callJson({ ...request, tier: 'large' })).toMatchObject({ budgetExhausted: true });
    expect(chat).toHaveBeenCalledTimes(2);
    expect((await getTodayLlmUsage(db)).small).toEqual({ calls: 2, inputTokens: 10, outputTokens: 6 });
  });

  it('repairs only once and accounts for both block and fenced output without storing diagnostics', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 3 }, null);
    chat.mockResolvedValueOnce(reply(JSON.stringify({ ok: true, [marker]: marker })))
      .mockResolvedValueOnce(reply([{ text: '```json\n' }, { text: '{"ok":true}\n```' }]))
      .mockResolvedValueOnce(reply('invalid'));
    const runner = createForgeLlmRunner(db);
    expect(await runner.callJson(request)).toMatchObject({ ok: true, inputTokens: 10, outputTokens: 6 });
    expect(await runner.callJson(request)).toMatchObject({ budgetExhausted: true });
    expect(chat).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(marker);
    expect(handle.dumpAllRowsText()).not.toContain(marker);
  });

  it('counts errors and timeouts, clears timers and never echoes the provider error', async () => {
    vi.useFakeTimers();
    const { db } = handle;
    chat.mockRejectedValueOnce(new Error(marker)).mockImplementationOnce(() => new Promise(() => {}));
    const runner = createForgeLlmRunner(db);
    expect(await runner.callJson(request)).toMatchObject({ ok: false, reason: 'LLM request failed' });
    expect(vi.getTimerCount()).toBe(0);
    const slow = runner.callJson({ ...request, timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(51);
    expect(await slow).toMatchObject({ ok: false, reason: 'LLM request timed out' });
    expect(vi.getTimerCount()).toBe(0);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(marker);
    expect((await getTodayLlmUsage(db)).small.calls).toBe(2);
  });

  it('drops partial pages on a repeated Graph cursor and stores only safe failure reasons', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 200,
      body: { data: { atlassianTeamsBySpace: {
        edges: [{ node: { id: 'team', displayName: marker } }],
        pageInfo: { hasNextPage: true, endCursor: 'repeated' },
      } } },
    });
    const graph = createTeamworkGraphClient(handle.db, { execute });
    expect(await graph.findOwningTeams('viewer', 'space')).toMatchObject({
      ok: false, data: null, reason: 'Graph pagination stalled',
    });
    expect(execute).toHaveBeenCalledTimes(2);
    execute.mockResolvedValue({ status: 200, body: { errors: [{ message: marker }] } });
    expect(await graph.findOwningTeams('viewer', 'space')).toMatchObject({ ok: false });
    expect(handle.dumpAllRowsText()).not.toContain(marker);
  });
});
