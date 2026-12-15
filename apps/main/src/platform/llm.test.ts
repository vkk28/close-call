import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { saveScopedSettings } from './settingsStore';
import {
  clearGeminiModelCache,
  createGeminiLlmRunner,
  getTodayLlmUsage,
  pickGeminiModel,
  type LlmFetchFn,
} from './llm';
import { createTeamworkGraphClient } from './graph';

const marker = 'private-provider-content';
const apiKeyMarker = 'AIza-secret-test-key-never-log';
const request = {
  tier: 'small' as const,
  messages: [
    { role: 'system' as const, content: 'Return strict JSON.' },
    { role: 'user' as const, content: marker },
  ],
  schema: z.object({ ok: z.boolean() }).strict(),
};

const geminiOk = (parts: Array<{ text?: string; thought?: boolean }>) => ({
  ok: true,
  status: 200,
  json: async () => ({
    candidates: [{ content: { parts } }],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 },
  }),
});

const modelsListOk = (names: string[]) => ({
  ok: true,
  status: 200,
  json: async () => ({
    models: names.map((name) => ({
      name: `models/${name}`,
      supportedGenerationMethods: ['generateContent'],
    })),
  }),
});

let handle: TestDbHandle;

beforeEach(async () => {
  handle = await createTestDb();
  clearGeminiModelCache();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  handle.close();
  clearGeminiModelCache();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Gemini LLM & Graph call boundaries', () => {
  it('picks free-tier Flash / Flash-Lite models and filters out non-text variants', () => {
    const listed = [
      { name: 'models/gemini-3.5-flash-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-4-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
    ];
    expect(pickGeminiModel('small', listed)).toBe('gemini-3.5-flash-lite');
    expect(pickGeminiModel('large', listed)).toBe('gemini-3.8-flash');
  });

  it('fails over cleanly on 503 high-demand errors and pins the healthy model for subsequent calls', async () => {
    const { db } = handle;
    const fetchFn = vi.fn<LlmFetchFn>(async (url) => {
      if (url.includes('/models?')) {
        return modelsListOk(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
      }
      if (url.includes('gemini-3.5-flash-lite:generateContent')) {
        return { ok: false, status: 503, json: async () => ({ error: marker }) };
      }
      return geminiOk([{ text: '{"ok":true}' }]);
    });
    const runner = createGeminiLlmRunner(db, { apiKey: apiKeyMarker, fetchFn });
    const first = await runner.callJson(request);
    expect(first).toMatchObject({ ok: true, model: 'gemini-3.1-flash-lite' });
    const second = await runner.callJson(request);
    expect(second).toMatchObject({ ok: true, model: 'gemini-3.1-flash-lite' });
    // Second call uses pinned healthy model directly without hitting 503 again.
    const hits35 = fetchFn.mock.calls.filter(([url]) =>
      url.includes('gemini-3.5-flash-lite:generateContent'),
    );
    expect(hits35).toHaveLength(1);
  });

  it('fails cleanly without reserving a slot when GEMINI_API_KEY is missing', async () => {
    const { db } = handle;
    const fetchFn = vi.fn<LlmFetchFn>();
    const runner = createGeminiLlmRunner(db, { apiKey: '', fetchFn });
    const res = await runner.callJson(request);
    expect(res).toEqual({
      ok: false,
      budgetExhausted: false,
      reason: 'Gemini API key not configured',
    });
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await getTodayLlmUsage(db)).small.calls).toBe(0);
  });

  it('reserves one atomic slot per attempt under concurrency and passes API key only in header', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 2, llmDailyCallsLarge: 0 }, null);
    const fetchFn = vi.fn<LlmFetchFn>(async (url) => {
      if (url.includes('/models?')) return modelsListOk(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
      return geminiOk([{ text: '{"ok":true}' }]);
    });
    const runner = createGeminiLlmRunner(db, { apiKey: apiKeyMarker, fetchFn });
    const results = await Promise.all(Array.from({ length: 10 }, () => runner.callJson(request)));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => r.budgetExhausted)).toHaveLength(8);
    expect(await runner.callJson({ ...request, tier: 'large' })).toMatchObject({ budgetExhausted: true });

    const generateCalls = fetchFn.mock.calls.filter(([url]) => url.includes(':generateContent'));
    expect(generateCalls).toHaveLength(2);
    for (const [url, init] of fetchFn.mock.calls) {
      expect(url).not.toContain(apiKeyMarker);
      expect(init?.headers?.['x-goog-api-key']).toBe(apiKeyMarker);
    }
    expect((await getTodayLlmUsage(db)).small).toEqual({ calls: 2, inputTokens: 10, outputTokens: 6 });
  });

  it('repairs only once, skips thought parts, parses fenced JSON, and never logs private content', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 3 }, null);
    let genCall = 0;
    const fetchFn = vi.fn<LlmFetchFn>(async (url) => {
      if (url.includes('/models?')) return modelsListOk(['gemini-flash-lite-latest']);
      genCall += 1;
      if (genCall === 1) return geminiOk([{ text: JSON.stringify({ ok: true, [marker]: marker }) }]);
      if (genCall === 2) {
        return geminiOk([
          { thought: true, text: 'internal reasoning' },
          { text: '```json\n' },
          { text: '{"ok":true}\n```' },
        ]);
      }
      return geminiOk([{ text: 'invalid' }]);
    });
    const runner = createGeminiLlmRunner(db, { apiKey: apiKeyMarker, fetchFn });
    expect(await runner.callJson(request)).toMatchObject({
      ok: true,
      model: 'gemini-flash-lite-latest',
      inputTokens: 10,
      outputTokens: 6,
    });
    expect(await runner.callJson(request)).toMatchObject({ budgetExhausted: true });
    expect(genCall).toBe(3);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(marker);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(apiKeyMarker);
    expect(handle.dumpAllRowsText()).not.toContain(marker);
    expect(handle.dumpAllRowsText()).not.toContain(apiKeyMarker);
  });

  it('handles HTTP 429 rate limits, network errors, and timeouts while clearing timers safely', async () => {
    vi.useFakeTimers();
    const { db } = handle;
    let genCall = 0;
    const fetchFn = vi.fn<LlmFetchFn>(async (url) => {
      if (url.includes('/models?')) return modelsListOk(['gemini-flash-lite-latest']);
      genCall += 1;
      if (genCall === 1) return { ok: false, status: 429, json: async () => ({ error: marker }) };
      if (genCall === 2) throw new Error(marker);
      return new Promise(() => {});
    });
    const runner = createGeminiLlmRunner(db, { apiKey: apiKeyMarker, fetchFn });

    expect(await runner.callJson(request)).toMatchObject({
      ok: false,
      reason: 'LLM rate limit reached',
    });
    expect(await runner.callJson(request)).toMatchObject({
      ok: false,
      reason: 'LLM request failed',
    });
    expect(vi.getTimerCount()).toBe(0);

    const slow = runner.callJson({ ...request, timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(51);
    expect(await slow).toMatchObject({ ok: false, reason: 'LLM request timed out' });
    expect(vi.getTimerCount()).toBe(0);

    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(marker);
    expect((await getTodayLlmUsage(db)).small.calls).toBe(3);
  });

  it('drops partial pages on a repeated Graph cursor and stores only safe failure reasons', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 200,
      body: {
        data: {
          atlassianTeamsBySpace: {
            edges: [{ node: { id: 'team', displayName: marker } }],
            pageInfo: { hasNextPage: true, endCursor: 'repeated' },
          },
        },
      },
    });
    const graph = createTeamworkGraphClient(handle.db, { execute });
    expect(await graph.findOwningTeams('viewer', 'space')).toMatchObject({
      ok: false,
      data: null,
      reason: 'Graph pagination stalled',
    });
    expect(execute).toHaveBeenCalledTimes(2);
    execute.mockResolvedValue({ status: 200, body: { errors: [{ message: marker }] } });
    expect(await graph.findOwningTeams('viewer', 'space')).toMatchObject({ ok: false });
    expect(handle.dumpAllRowsText()).not.toContain(marker);
  });
});
