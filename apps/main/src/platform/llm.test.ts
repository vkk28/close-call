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

let handle: TestDbHandle;

beforeEach(async () => {
  handle = await createTestDb();
  clearGeminiModelCache();
  delete process.env['CLOSE_CALL_ENABLE_GEMINI'];
  delete process.env['GEMINI_API_KEY'];
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  handle.close();
  clearGeminiModelCache();
  delete process.env['CLOSE_CALL_ENABLE_GEMINI'];
  delete process.env['GEMINI_API_KEY'];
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

  it('makes ZERO provider requests (including discovery) when external AI is disabled even if a fake key is present, or when no key is set', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 50, llmDailyCallsLarge: 10 }, null);

    // 1. Fake key present, but explicit opt-in flag is disabled (public default) -> ZERO requests
    process.env['GEMINI_API_KEY'] = apiKeyMarker;
    const fetchDisabled = vi.fn<LlmFetchFn>();
    const disabledRunner = createGeminiLlmRunner(db, { fetchFn: fetchDisabled });
    expect(disabledRunner.isEnabled?.()).toBe(false);
    const resDisabled = await disabledRunner.callJson(request);
    expect(resDisabled).toEqual({
      ok: false,
      budgetExhausted: false,
      reason: 'External Gemini API is disabled (rules-only mode)',
    });
    expect(fetchDisabled).not.toHaveBeenCalled();
    expect((await getTodayLlmUsage(db)).small.calls).toBe(0);

    // 2. Explicit opt-in set, but no key -> ZERO requests
    delete process.env['GEMINI_API_KEY'];
    const fetchNoKey = vi.fn<LlmFetchFn>();
    const noKeyRunner = createGeminiLlmRunner(db, { enabled: true, apiKey: '', fetchFn: fetchNoKey });
    expect(noKeyRunner.isEnabled?.()).toBe(false);
    const resNoKey = await noKeyRunner.callJson(request);
    expect(resNoKey).toEqual({
      ok: false,
      budgetExhausted: false,
      reason: 'Gemini API key not configured',
    });
    expect(fetchNoKey).not.toHaveBeenCalled();
    expect((await getTodayLlmUsage(db)).small.calls).toBe(0);
  });

  it('counts every outbound POST: cap 1 + repeated 503s -> 1 POST; cap 2 + 503 then 200 -> 2 POSTs; respects maxTokens ceiling', async () => {
    const { db } = handle;
    const fourModels = ['model-a', 'model-b', 'model-c', 'model-d'];

    // Cap 1 + repeated 503s -> EXACTLY 1 POST, NOT 4!
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 1 }, null);
    const fetch503 = vi.fn<LlmFetchFn>(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: marker }),
    }));
    const runner1 = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn: fetch503,
      models: fourModels,
    });
    const res1 = await runner1.callJson({ ...request, maxTokens: 256 });
    expect(res1).toMatchObject({ ok: false, budgetExhausted: true });
    expect(fetch503).toHaveBeenCalledTimes(1);
    expect((await getTodayLlmUsage(db)).small.calls).toBe(1);
    const sentBody = JSON.parse(String(fetch503.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(sentBody.generationConfig.maxOutputTokens).toBe(256);

    // Cap 2 (fresh db) + 503 on model-a then 200 on model-b -> EXACTLY 2 POSTs and pins model-b
    handle.close();
    handle = await createTestDb();
    clearGeminiModelCache();
    await saveScopedSettings(handle.db, 'site', { llmDailyCallsSmall: 3 }, null);
    const fetchFailover = vi.fn<LlmFetchFn>(async (url) => {
      if (url.includes('model-a:generateContent')) {
        return { ok: false, status: 503, json: async () => ({ error: marker }) };
      }
      return geminiOk([{ text: '{"ok":true}' }]);
    });
    const runner2 = createGeminiLlmRunner(handle.db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn: fetchFailover,
      models: fourModels,
    });
    const first = await runner2.callJson(request);
    expect(first).toMatchObject({ ok: true, model: 'model-b' });
    expect(fetchFailover).toHaveBeenCalledTimes(2);
    expect((await getTodayLlmUsage(handle.db)).small.calls).toBe(2);

    // Next call uses pinned healthy model-b directly (1 more POST -> total 3)
    const second = await runner2.callJson(request);
    expect(second).toMatchObject({ ok: true, model: 'model-b' });
    expect(fetchFailover).toHaveBeenCalledTimes(3);
    expect((await getTodayLlmUsage(handle.db)).small.calls).toBe(3);
  });

  it('stops immediately on HTTP 429 without failing over to other models', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 5 }, null);
    const fetch429 = vi.fn<LlmFetchFn>(async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: marker }),
    }));
    const runner = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn: fetch429,
      models: ['model-a', 'model-b', 'model-c', 'model-d'],
    });
    expect(await runner.callJson(request)).toMatchObject({
      ok: false,
      reason: 'LLM rate limit reached',
    });
    expect(fetch429).toHaveBeenCalledTimes(1);
    expect((await getTodayLlmUsage(db)).small.calls).toBe(1);
  });

  it('does not make a second repair POST when malformed JSON hits the daily cap', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 1 }, null);
    const fetchMalformed = vi.fn<LlmFetchFn>(async () => geminiOk([{ text: 'not-valid-json' }]));
    const runner = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn: fetchMalformed,
      models: ['model-a', 'model-b'],
    });
    const res = await runner.callJson(request);
    expect(res).toMatchObject({ ok: false, budgetExhausted: true });
    expect(fetchMalformed).toHaveBeenCalledTimes(1);
    expect((await getTodayLlmUsage(db)).small.calls).toBe(1);
  });

  it('never exceeds cap under concurrent retries and failover, passing API key only in header', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 3, llmDailyCallsLarge: 0 }, null);
    let callNum = 0;
    const fetchFn = vi.fn<LlmFetchFn>(async () => {
      callNum += 1;
      if (callNum === 1) return { ok: false, status: 503, json: async () => ({ error: marker }) };
      if (callNum === 2) return geminiOk([{ text: 'malformed' }]);
      return geminiOk([{ text: '{"ok":true}' }]);
    });
    const runner = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn,
      models: ['model-a', 'model-b', 'model-c'],
    });
    const results = await Promise.all(Array.from({ length: 10 }, () => runner.callJson(request)));
    expect(results.filter((r) => r.budgetExhausted).length).toBeGreaterThanOrEqual(7);
    expect(await runner.callJson({ ...request, tier: 'large' })).toMatchObject({ budgetExhausted: true });

    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(3);
    expect((await getTodayLlmUsage(db)).small.calls).toBe(fetchFn.mock.calls.length);
    for (const [url, init] of fetchFn.mock.calls) {
      expect(url).not.toContain(apiKeyMarker);
      expect(init?.headers?.['x-goog-api-key']).toBe(apiKeyMarker);
    }
  });

  it('repairs only once, skips thought parts, parses fenced JSON, and never logs private content', async () => {
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 3 }, null);
    let genCall = 0;
    const fetchFn = vi.fn<LlmFetchFn>(async () => {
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
    const runner = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn,
      models: ['gemini-3.1-flash-lite'],
    });
    expect(await runner.callJson(request)).toMatchObject({
      ok: true,
      model: 'gemini-3.1-flash-lite',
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

  it('handles network errors and timeouts while clearing timers safely', async () => {
    vi.useFakeTimers();
    const { db } = handle;
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 5 }, null);
    let genCall = 0;
    const fetchFn = vi.fn<LlmFetchFn>(async () => {
      genCall += 1;
      if (genCall === 1) throw new Error(marker);
      return new Promise(() => {});
    });
    const runner = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: apiKeyMarker,
      fetchFn,
      models: ['gemini-3.1-flash-lite'],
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
    expect((await getTodayLlmUsage(db)).small.calls).toBe(2);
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
