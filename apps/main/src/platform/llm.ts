import type { ChatResponse, Message } from '@forge/llm';
import type { z } from 'zod';
import type { LlmTier } from '@close-call/contracts';
import { todayDateUtc, type DbClient } from './db';
import { getSiteSettings } from './settingsStore';

async function loadForgeLlm() {
  return import('@forge/llm');
}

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

const FALLBACK_MODELS: Record<LlmTier, string> = {
  small: 'claude-haiku-4-5-20251001',
  large: 'claude-sonnet-4-6',
};

const cachedModels: Partial<Record<LlmTier, string>> = {};

function extractTextFromResponse(response: ChatResponse): string {
  const first = response.choices?.[0];
  if (!first) return '';
  const { content } = first.message;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

async function resolveModelForTier(tier: LlmTier): Promise<string> {
  if (cachedModels[tier]) return cachedModels[tier]!;
  try {
    const { list } = await loadForgeLlm();
    const listed = await list();
    const desiredClass = tier === 'small' ? 'haiku' : 'sonnet';
    const active = listed.models.find((m) => m.status === 'active' && m.class === desiredClass);
    if (active?.model) {
      cachedModels[tier] = active.model;
      return active.model;
    }
  } catch {
    // Fall back to known active Claude model IDs
  }
  return FALLBACK_MODELS[tier];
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

// Each invocation (including a repair or a timeout) must win an atomic slot before chat.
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
  callJson<T>(params: {
    tier: LlmTier;
    messages: Message[];
    schema: z.ZodType<T>;
    timeoutMs?: number;
    maxTokens?: number;
  }): Promise<LlmCallResult<T>>;
}

export function createForgeLlmRunner(db: DbClient): LlmRunner {
  return {
    async callJson<T>({
      tier,
      messages,
      schema,
      timeoutMs = 15000,
      maxTokens = 1024,
    }: {
      tier: LlmTier;
      messages: Message[];
      schema: z.ZodType<T>;
      timeoutMs?: number;
      maxTokens?: number;
    }): Promise<LlmCallResult<T>> {
      const deadline = Date.now() + timeoutMs;
      try {
        const settings = await getSiteSettings(db);
        const cap = tier === 'small' ? settings.llmDailyCallsSmall : settings.llmDailyCallsLarge;
        let inputTokens = 0;
        let outputTokens = 0;
        let request = messages;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const day = await reserveCall(db, tier, cap);
          if (!day) {
            return {
              ok: false,
              budgetExhausted: true,
              reason: `Daily ${tier}-tier LLM call budget (${cap}) reached`,
            };
          }

          // Discovery and both requests share the caller's deadline.
          const model = await beforeDeadline(deadline, () => resolveModelForTier(tier));
          const { chat } = await beforeDeadline(deadline, loadForgeLlm);
          const response = await beforeDeadline(deadline, () =>
            chat({ model, messages: request, temperature: 0, max_completion_tokens: maxTokens }),
          );
          const inTok = response.usage?.input_tokens ?? 0;
          const outTok = response.usage?.output_tokens ?? 0;
          await db.execute(
            `UPDATE llm_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?
             WHERE day = ? AND tier = ?`,
            [inTok, outTok, day, tier],
          );
          inputTokens += inTok;
          outputTokens += outTok;

          const data = tryParseJsonWithSchema(extractTextFromResponse(response), schema);
          if (data !== null) {
            return { ok: true, budgetExhausted: false, data, model, inputTokens, outputTokens };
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
        const reason = err instanceof LlmTimeout ? 'LLM request timed out' : 'LLM request failed';
        console.warn(`[close-call llm] ${tier} ${reason}`);
        return { ok: false, budgetExhausted: false, reason };
      }
    },
  };
}
