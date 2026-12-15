import { fetch as forgeFetch } from '@forge/api';
import type { z } from 'zod';
import type { LlmTier } from '@close-call/contracts';
import { todayDateUtc, type DbClient } from './db';
import { getSiteSettings } from './settingsStore';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type LlmFetchFn = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<LlmFetchResponse>;

export interface LlmCallSuccess<T> {
  ok: true;
  budgetExhausted: false;
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmCallFallback {
  ok: false;
  budgetExhausted: boolean;
  reason: string;
}

export type LlmCallResult<T> = LlmCallSuccess<T> | LlmCallFallback;

const APPROVED_MODELS: Record<LlmTier, readonly string[]> = {
  small: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'],
  large: ['gemini-3.5-flash', 'gemini-3.1-flash-lite'],
};

const EXCLUDED_MODEL_RE =
  /(?:tts|image|audio|live|robotics|computer-use|embedding|aqa|vision|nano|gemma|deep-research|customtools|omni)/i;

const cachedModels: Partial<Record<LlmTier, string[]>> = {};

export function clearGeminiModelCache(): void {
  delete cachedModels.small;
  delete cachedModels.large;
}

export function getGeminiApiKey(): string {
  return (process.env['GEMINI_API_KEY'] ?? '').trim();
}

/**
 * Explicit opt-in gate for external Gemini API processing.
 * Key presence alone NEVER enables outbound requests: public installs default to rules-only mode
 * inside Atlassian until `CLOSE_CALL_ENABLE_GEMINI=true` is explicitly set in an eligible environment.
 */
export function isExternalLlmOptedIn(): boolean {
  return (process.env['CLOSE_CALL_ENABLE_GEMINI'] ?? '').trim().toLowerCase() === 'true';
}

export function isLlmConfigured(): boolean {
  return isExternalLlmOptedIn() && getGeminiApiKey().length > 0;
}

async function defaultGeminiFetch(
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<LlmFetchResponse> {
  const res = await forgeFetch(url, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
    body: init?.body,
  });
  return {
    ok: res.ok,
    status: res.status,
    json: () => res.json(),
  };
}

interface GeminiListedModel {
  name?: string;
  supportedGenerationMethods?: string[];
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
}

function parseModelVersion(modelId: string): number {
  const m = modelId.match(/^gemini-(\d+(?:\.\d+)?)/i);
  return m?.[1] ? Number(m[1]) : 0;
}

export function rankGeminiModels(tier: LlmTier, listed: GeminiListedModel[]): string[] {
  const candidates = listed
    .filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent'),
    )
    .map((m) => (m.name ?? '').replace(/^models\//, '').trim())
    .filter((id) => {
      if (!id.startsWith('gemini-') || !/flash/i.test(id) || EXCLUDED_MODEL_RE.test(id)) {
        return false;
      }
      // Exclude deprecated 2.x models that return 404 for new free-tier keys.
      const ver = parseModelVersion(id);
      return ver === 0 || ver >= 3;
    });

  if (candidates.length === 0) return [];

  const isLite = (id: string) => /flash-lite/i.test(id);
  const sortPool = (pool: string[]) =>
    [...pool].sort((a, b) => {
      const aLatest = a.endsWith('-latest') ? 1 : 0;
      const bLatest = b.endsWith('-latest') ? 1 : 0;
      if (aLatest !== bLatest) return aLatest - bLatest;
      const aStable = !/(?:preview|exp|alpha|beta)/i.test(a) ? 1 : 0;
      const bStable = !/(?:preview|exp|alpha|beta)/i.test(b) ? 1 : 0;
      if (bStable !== aStable) return bStable - aStable;
      const verDiff = parseModelVersion(b) - parseModelVersion(a);
      if (verDiff !== 0) return verDiff;
      return a.localeCompare(b);
    });

  const liteModels = sortPool(candidates.filter((id) => isLite(id)));
  const fullModels = sortPool(candidates.filter((id) => !isLite(id)));
  const ordered = tier === 'small' ? [...liteModels, ...fullModels] : [...fullModels, ...liteModels];

  return Array.from(new Set(ordered));
}

export function pickGeminiModel(tier: LlmTier, listed: GeminiListedModel[]): string | null {
  return rankGeminiModels(tier, listed)[0] ?? null;
}

/**
 * Resolves only explicitly approved models for the tier (no unverified `/models` discovery
 * requests, which cannot establish pricing or eligibility).
 */
function resolveApprovedModelsForTier(tier: LlmTier, explicitModels?: readonly string[]): string[] {
  if (explicitModels && explicitModels.length > 0) {
    const clean = explicitModels.map((m) => m.trim()).filter(Boolean);
    if (clean.length > 0) {
      const pinned = cachedModels[tier]?.[0];
      if (pinned && clean.includes(pinned)) {
        return [pinned, ...clean.filter((m) => m !== pinned)];
      }
      return clean;
    }
  }
  const envOverride = (
    tier === 'small' ? process.env['GEMINI_MODEL_SMALL'] : process.env['GEMINI_MODEL_LARGE']
  )?.trim();
  if (envOverride) return [envOverride];
  if (cachedModels[tier] && cachedModels[tier]!.length > 0) return cachedModels[tier]!;
  return [...APPROVED_MODELS[tier]];
}

function pinHealthyModel(tier: LlmTier, model: string, candidates: string[]): void {
  cachedModels[tier] = [model, ...candidates.filter((m) => m !== model)];
}

function buildGeminiPayload(messages: LlmMessage[], maxTokens: number): Record<string, unknown> {
  const systemParts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
    } else {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Respond with valid JSON.' }] });
  }

  const boundedMaxTokens = Math.max(1, Math.min(Math.floor(maxTokens), 4096));

  return {
    ...(systemParts.length > 0
      ? { systemInstruction: { parts: [{ text: systemParts.join('\n\n') }] } }
      : {}),
    contents,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: boundedMaxTokens,
      responseMimeType: 'application/json',
    },
  };
}

function extractTextFromGeminiResponse(response: GeminiGenerateResponse): string {
  const parts = response.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part) => !part?.thought && typeof part?.text === 'string')
    .map((part) => part.text ?? '')
    .join('');
}

export async function getTodayLlmUsage(
  db: DbClient,
): Promise<Record<LlmTier, { calls: number; inputTokens: number; outputTokens: number }>> {
  const day = todayDateUtc();
  const rows = await db.queryRows<{
    tier: LlmTier;
    calls: number;
    input_tokens: number;
    output_tokens: number;
  }>('SELECT tier, calls, input_tokens, output_tokens FROM llm_usage WHERE day = ?', [day]);

  const usage: Record<LlmTier, { calls: number; inputTokens: number; outputTokens: number }> = {
    small: { calls: 0, inputTokens: 0, outputTokens: 0 },
    large: { calls: 0, inputTokens: 0, outputTokens: 0 },
  };
  for (const row of rows) {
    if (row.tier === 'small' || row.tier === 'large') {
      usage[row.tier] = {
        calls: Number(row.calls ?? 0),
        inputTokens: Number(row.input_tokens ?? 0),
        outputTokens: Number(row.output_tokens ?? 0),
      };
    }
  }
  return usage;
}

// Each invocation (including a repair or a timeout) must win an atomic slot before calling Gemini.
// A separate zero-row insert keeps the conditional UPDATE portable across TiDB and SQLite.
async function reserveCall(db: DbClient, tier: LlmTier, cap: number): Promise<string | null> {
  if (cap <= 0) return null;
  const day = todayDateUtc();
  await db.execute(
    'INSERT IGNORE INTO llm_usage (day, tier, calls, input_tokens, output_tokens) VALUES (?, ?, 0, 0, 0)',
    [day, tier],
  );
  const result = await db.execute(
    'UPDATE llm_usage SET calls = calls + 1 WHERE day = ? AND tier = ? AND calls < ?',
    [day, tier, cap],
  );
  return result.affectedRows === 1 ? day : null;
}

class LlmTimeout extends Error {}

class LlmHttpError extends Error {
  constructor(public readonly status: number) {
    super(`HTTP ${status}`);
  }
}

async function beforeDeadline<T>(deadline: number, run: () => Promise<T>): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new LlmTimeout();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LlmTimeout()), remaining);
    });
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function tryParseJsonWithSchema<T>(raw: string, schema: z.ZodType<T>): T | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  try {
    const parsed: unknown = JSON.parse(fenced?.[1] ?? trimmed);
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export interface LlmRunner {
  isEnabled?: () => boolean;
  callJson<T>(params: {
    tier: LlmTier;
    messages: LlmMessage[];
    schema: z.ZodType<T>;
    timeoutMs?: number;
    maxTokens?: number;
  }): Promise<LlmCallResult<T>>;
}

export interface GeminiRunnerOptions {
  /**
   * Explicit opt-in override for tests / controlled development runs.
   * When omitted, requires `process.env['CLOSE_CALL_ENABLE_GEMINI'] === 'true'`.
   * Key presence alone never enables outbound requests.
   */
  enabled?: boolean;
  apiKey?: string;
  fetchFn?: LlmFetchFn;
  /** Optional explicit approved model list (used in tests or pinned deployments). */
  models?: readonly string[];
}

export function createGeminiLlmRunner(db: DbClient, options: GeminiRunnerOptions = {}): LlmRunner {
  const fetchFn = options.fetchFn ?? defaultGeminiFetch;
  const isOptedIn = () =>
    options.enabled !== undefined ? Boolean(options.enabled) : isExternalLlmOptedIn();
  const resolveApiKey = () => (options.apiKey ?? getGeminiApiKey()).trim();

  return {
    isEnabled: () => isOptedIn() && resolveApiKey().length > 0,

    async callJson<T>({
      tier,
      messages,
      schema,
      timeoutMs = 15000,
      maxTokens = 1024,
    }: {
      tier: LlmTier;
      messages: LlmMessage[];
      schema: z.ZodType<T>;
      timeoutMs?: number;
      maxTokens?: number;
    }): Promise<LlmCallResult<T>> {
      // Enforce explicit opt-in BEFORE any model lookup, reservation, or outbound request.
      if (!isOptedIn()) {
        return {
          ok: false,
          budgetExhausted: false,
          reason: 'External Gemini API is disabled (rules-only mode)',
        };
      }
      const apiKey = resolveApiKey();
      if (!apiKey) {
        return {
          ok: false,
          budgetExhausted: false,
          reason: 'Gemini API key not configured',
        };
      }

      const deadline = Date.now() + timeoutMs;
      try {
        const settings = await getSiteSettings(db);
        const cap = tier === 'small' ? settings.llmDailyCallsSmall : settings.llmDailyCallsLarge;
        let inputTokens = 0;
        let outputTokens = 0;
        let request = messages;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const candidates = resolveApprovedModelsForTier(tier, options.models);
          const body = JSON.stringify(buildGeminiPayload(request, maxTokens));
          let chosenModel = candidates[0] ?? APPROVED_MODELS[tier][0]!;
          let response: GeminiGenerateResponse | null = null;
          let responseDay: string | null = null;
          let lastHttpStatus: number | null = null;

          for (const model of candidates.slice(0, 4)) {
            // Reserve ONE atomic slot per outbound generation POST (including failover and JSON repair).
            const day = await reserveCall(db, tier, cap);
            if (!day) {
              return {
                ok: false,
                budgetExhausted: true,
                reason: `Daily ${tier}-tier LLM call budget (${cap}) reached`,
              };
            }
            const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
            const httpRes = await beforeDeadline(deadline, () =>
              fetchFn(url, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': apiKey,
                },
                body,
              }),
            );
            if (httpRes.ok) {
              chosenModel = model;
              responseDay = day;
              pinHealthyModel(tier, model, candidates);
              response = (await beforeDeadline(deadline, () =>
                httpRes.json(),
              )) as GeminiGenerateResponse;
              break;
            }
            lastHttpStatus = httpRes.status;
            // Stop immediately on 429 rate limits (never burn additional slots failing over).
            if (httpRes.status === 429) {
              throw new LlmHttpError(429);
            }
            // Fail over to the next explicitly approved model on 503/404, reserving a fresh slot.
            if (httpRes.status === 503 || httpRes.status === 404) {
              continue;
            }
            throw new LlmHttpError(httpRes.status);
          }

          if (!response || !responseDay) {
            throw new LlmHttpError(lastHttpStatus ?? 500);
          }

          const inTok = Number(response.usageMetadata?.promptTokenCount ?? 0);
          const outTok = Number(response.usageMetadata?.candidatesTokenCount ?? 0);
          await db.execute(
            `UPDATE llm_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?
             WHERE day = ? AND tier = ?`,
            [inTok, outTok, responseDay, tier],
          );
          inputTokens += inTok;
          outputTokens += outTok;

          const data = tryParseJsonWithSchema(extractTextFromGeminiResponse(response), schema);
          if (data !== null) {
            return {
              ok: true,
              budgetExhausted: false,
              data,
              model: chosenModel,
              inputTokens,
              outputTokens,
            };
          }
          // Provider exceptions, validation diagnostics and model output can contain private data.
          // Use only static diagnostics and re-request the original task without echoing the reply.
          console.warn(`[close-call llm] ${tier} attempt ${attempt + 1} failed validation`);
          request = [
            ...messages,
            {
              role: 'user',
              content: 'Respond with only valid JSON matching the exact fields and types requested.',
            },
          ];
        }
        return {
          ok: false,
          budgetExhausted: false,
          reason: 'LLM response failed strict schema validation after retry',
        };
      } catch (err) {
        let reason = 'LLM request failed';
        if (err instanceof LlmTimeout) {
          reason = 'LLM request timed out';
        } else if (err instanceof LlmHttpError && err.status === 429) {
          reason = 'LLM rate limit reached';
        }
        console.warn(`[close-call llm] ${tier} ${reason}`);
        return { ok: false, budgetExhausted: false, reason };
      }
    },
  };
}
