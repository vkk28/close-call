import { fetch } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { BridgeEnvelope } from '@close-call/contracts';
import { BRIDGE_MAX_BODY_BYTES, signBridgeRequest } from '@close-call/core';
import { z } from 'zod';

const CONFIG_KEY = 'cc.bridge.config.v2';

function isBridgeEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username && !url.password && !url.port && !url.search && !url.hash &&
      /^[a-z0-9-]+\.(?:webtrigger\.atlassian\.app|hello\.atlassian-dev\.net)$/.test(url.hostname) &&
      url.pathname.length > 1
    );
  } catch {
    return false;
  }
}

const configSchema = z.object({
  bridgeUrl: z.string().trim().max(2048).refine(isBridgeEndpoint),
  bridgeSecret: z.string().trim().regex(/^[\w-]{43}$/), // 32 random bytes in base64url
  mainBranch: z.string().trim().min(1).max(255).regex(/^[^\s~^:?*[\\]+$/),
  replayEnabled: z.boolean(),
});

export type CompanionBridgeConfig = z.infer<typeof configSchema>;

export async function loadCompanionConfig(): Promise<CompanionBridgeConfig | null> {
  const stored = await kvs.getSecret<CompanionBridgeConfig>(CONFIG_KEY);
  if (stored !== undefined) return configSchema.safeParse(stored).data ?? null;
  // Existing installations stored the four settings separately.
  const [bridgeUrl, bridgeSecret] = await Promise.all([
    kvs.get<string>('cc.bridge.url'), kvs.getSecret<string>('cc.bridge.secret'),
  ]);
  if (!bridgeUrl || !bridgeSecret) return null;
  return configSchema.safeParse({
    bridgeUrl,
    bridgeSecret,
    mainBranch: (await kvs.get<string>('cc.bridge.mainBranch')) ?? 'main',
    replayEnabled: (await kvs.get<boolean>('cc.bridge.replayEnabled')) ?? true,
  }).data ?? null;
}

export async function saveCompanionConfig(payload: unknown): Promise<boolean> {
  const input = configSchema.extend({ bridgeSecret: z.string().trim().optional() }).safeParse(payload);
  if (!input.success) return false;
  const next = input.data;
  if (!next.bridgeSecret) {
    const existing = await loadCompanionConfig();
    if (!existing || existing.bridgeUrl !== next.bridgeUrl) return false;
    next.bridgeSecret = existing.bridgeSecret;
  }
  const parsed = configSchema.safeParse(next);
  if (!parsed.success) return false;
  // A single write prevents sending events to a new URL with the old secret.
  await kvs.setSecret(CONFIG_KEY, parsed.data);
  return true;
}

export async function sendBridgeMessage<TResponse = Record<string, unknown>>(
  envelope: BridgeEnvelope,
  overrideConfig?: CompanionBridgeConfig,
): Promise<{ ok: boolean; status: number; data: TResponse | null }> {
  const cfg = overrideConfig ?? (await loadCompanionConfig());
  const unavailable = { ok: false, status: 0, data: null };
  if (!cfg || !isBridgeEndpoint(cfg.bridgeUrl)) return unavailable;
  const body = JSON.stringify(envelope);
  if (Buffer.byteLength(body) > BRIDGE_MAX_BODY_BYTES) return unavailable;
  try {
    const res = await fetch(cfg.bridgeUrl, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        ...signBridgeRequest(body, cfg.bridgeSecret),
      },
      body,
    });
    const data = res.ok ? (await res.json()) as TResponse : null;
    return { ok: res.ok, status: res.status, data };
  } catch {
    // A transport error may include the trigger URL. Never echo it to a user or logs.
    return unavailable;
  }
}

export interface TrackedRepository {
  workspace: string;
  repo: string;
  repoRef: string;
  lastReportedMainPipeline?: string;
}

const TRACKED_REPOS_KEY = 'cc.bridge.trackedRepos.v1';

export async function listTrackedRepos(): Promise<TrackedRepository[]> {
  try {
    const raw = await kvs.get<TrackedRepository[]>(TRACKED_REPOS_KEY);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export async function rememberTrackedRepo(entry: TrackedRepository): Promise<void> {
  if (typeof kvs.set !== 'function') return;
  try {
    const existing = await listTrackedRepos();
    const map = new Map(existing.map((r) => [r.repoRef, r]));
    const prev = map.get(entry.repoRef);
    map.set(entry.repoRef, {
      ...prev,
      ...entry,
      lastReportedMainPipeline:
        entry.lastReportedMainPipeline ?? prev?.lastReportedMainPipeline,
    });
    const list = Array.from(map.values()).slice(-50);
    await kvs.set(TRACKED_REPOS_KEY, list);
  } catch {
    // Non-fatal: recovery polling relies on best-effort KVS tracking
  }
}
