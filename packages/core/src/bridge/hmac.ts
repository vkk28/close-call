import crypto from 'node:crypto';

export const BRIDGE_MAX_BODY_BYTES = 256 * 1024; // 256 KB
export const BRIDGE_TIMESTAMP_WINDOW_SEC = 300; // 5 minutes

export interface SignedBridgeHeaders extends Record<string, string> {
  'X-CC-Timestamp': string;
  'X-CC-Nonce': string;
  'X-CC-Signature': string;
}

export function sha256BodyHex(bodyText: string): string {
  return crypto.createHash('sha256').update(bodyText, 'utf8').digest('hex');
}

/**
 * Bridge HMAC-SHA256 signing (section 3.15):
 * signature = hex(HMAC-SHA256(secret, `${timestamp}.${nonce}.${sha256(body)}`))
 */
export function signBridgeRequest(
  bodyText: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
  nonce: string = crypto.randomBytes(16).toString('hex'),
): SignedBridgeHeaders {
  const ts = String(timestampSec);
  const bodyHash = sha256BodyHex(bodyText);
  const signingInput = `${ts}.${nonce}.${bodyHash}`;
  const signature = crypto
    .createHmac('sha256', secret)
    .update(signingInput, 'utf8')
    .digest('hex');

  return {
    'X-CC-Timestamp': ts,
    'X-CC-Nonce': nonce,
    'X-CC-Signature': signature,
  };
}

export function normalizeHeaderMap(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (typeof val === 'string') {
      out[k.toLowerCase()] = val;
    }
  }
  return out;
}

export async function verifyBridgeRequest(params: {
  bodyText: string;
  headers: Record<string, string | string[] | undefined>;
  secret: string;
  nowSec?: number;
  hasSeenNonce: (nonce: string) => Promise<boolean>;
}): Promise<{ ok: boolean; error?: string; nonce?: string }> {
  const byteLength = Buffer.byteLength(params.bodyText, 'utf8');
  if (byteLength > BRIDGE_MAX_BODY_BYTES) {
    return { ok: false, error: 'Bridge payload exceeds 256 KB limit.' };
  }

  const h = normalizeHeaderMap(params.headers);
  const tsRaw = h['x-cc-timestamp'];
  const nonce = h['x-cc-nonce'];
  const sigHex = h['x-cc-signature'];

  if (!tsRaw || !nonce || !sigHex) {
    return { ok: false, error: 'Missing required bridge signature headers.' };
  }
  if (!/^\d{9,12}$/.test(tsRaw)) {
    return { ok: false, error: 'Invalid timestamp format.' };
  }
  if (nonce.length < 8 || nonce.length > 64) {
    return { ok: false, error: 'Invalid nonce length.' };
  }

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const ts = Number(tsRaw);
  if (Math.abs(nowSec - ts) > BRIDGE_TIMESTAMP_WINDOW_SEC) {
    return { ok: false, error: 'Bridge timestamp is outside the 300-second window.' };
  }

  if (!/^[a-f0-9]{64}$/i.test(sigHex)) {
    return { ok: false, error: 'Malformed signature hex.' };
  }

  const expected = signBridgeRequest(params.bodyText, params.secret, ts, nonce)['X-CC-Signature'];
  const expectedBuf = Buffer.from(expected, 'hex');
  if (!crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), expectedBuf)) {
    return { ok: false, error: 'Invalid bridge HMAC signature.' };
  }
  if (await params.hasSeenNonce(nonce)) {
    return { ok: false, error: 'Bridge nonce has already been used (replay rejected).' };
  }
  return { ok: true, nonce };
}

const FORBIDDEN_GRAPH_KEYS = [
  'teamworkGraph',
  'atlassianTeamsBySpace',
  'atlassianTeamMembers',
  'jiraWorkItemDevelopmentArtifacts',
  'jiraWorkItemHierarchy',
  'graphData',
  'graph_cache',
];

export function hasNoGraphData(payload: unknown): boolean {
  const serialized = JSON.stringify(payload ?? {});
  return !FORBIDDEN_GRAPH_KEYS.some((k) => serialized.includes(k));
}
