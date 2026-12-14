import type { SignalKind } from '@close-call/contracts';

export interface Stage1Result {
  candidate: boolean;
  kind: SignalKind | null;
  signals: string[];
  trivialHint: boolean;
  explicitPrefix: boolean;
  strongThanks: boolean;
  riskyTokens: string[];
}

const EXPLICIT_PREFIX_RE = /^\s*CLOSE\s+CALL\s*:/i;

const THANKS_PATTERNS: Array<{ label: string; regex: RegExp; strong: boolean }> = [
  { label: 'good_catch', regex: /\bgood\s+catch\b/i, strong: true },
  { label: 'nice_catch', regex: /\bnice\s+catch\b/i, strong: true },
  { label: 'great_catch', regex: /\bgreat\s+catch\b/i, strong: true },
  { label: 'that_would_have', regex: /\bthat\s+would\s+have\b/i, strong: true },
  { label: 'would_ve', regex: /\bwould'?ve\s+(?:caused|broken|charged|refunded|deleted|dropped|leaked|wiped|corrupted|crashed|failed|sent|billed|overwritten)/i, strong: true },
  { label: 'could_have_caused', regex: /\bcould\s+have\s+caused\b/i, strong: true },
  { label: 'would_have_broken', regex: /\bwould\s+have\s+broken\b/i, strong: true },
  {
    label: 'caught_in_layer',
    regex: /\bcaught\s+(?:it\s+|this\s+|that\s+)?in\s+(?:staging|qa|review|canary|preprod)\b/i,
    strong: true,
  },
  {
    label: 'glad_caught',
    regex: /\bglad\s+(?:you|qa|we|they)\s+(?:caught|found|spotted)\b/i,
    strong: true,
  },
  { label: 'saved_us', regex: /\bsaved\s+us\b/i, strong: true },
  { label: 'close_call', regex: /\bclose\s+call\b/i, strong: true },
  { label: 'near_miss', regex: /\bnear\s+miss\b/i, strong: true },
];

const TRIVIAL_HINT_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'typo', regex: /\btypos?\b/i },
  { label: 'spelling', regex: /\bspelling\b|\bmisspelled\b/i },
  { label: 'naming', regex: /\bnaming\b|\brename\s+variable\b/i },
  { label: 'nit', regex: /\bnit\b|\bnitpick\b/i },
  { label: 'lint', regex: /\blint(?:er|ing)?\b/i },
  { label: 'formatting', regex: /\bformatting\b|\bprettier\b|\bindentation\b/i },
  { label: 'whitespace', regex: /\bwhitespace\b|\btrailing\s+space/i },
  { label: 'wording', regex: /\bwording\b|\bphrasing\b/i },
  { label: 'docs_only', regex: /\bdocs?\s+only\b|\breadme\s+typo\b|\bcomment\s+typo\b/i },
];

const SARCASM_HINT_RE = /\b(?:\/s|haha|lol|lmao|just kidding|jk)\b|🙄|😂/i;

const RISKY_TOKEN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'transaction', regex: /transaction/i },
  { label: 'lock', regex: /\bfor\s+update\b|(?:^|[^a-z])lock(?:s|ed|ing|Row|Key)?(?=$|[^a-z]|[A-Z_])/i },
  { label: 'mutex', regex: /mutex/i },
  { label: 'retry', regex: /retr(?:y|ies|ying|ied)/i },
  { label: 'idempotency', regex: /idempoten/i },
  { label: 'auth', regex: /(?:^|[^a-z])auth|webhookauth|unauthori/i },
  { label: 'permission', regex: /permission/i },
  { label: 'tenant', regex: /tenant/i },
  { label: 'migration', regex: /migration/i },
  { label: 'DROP', regex: /\bDROP\s+(?:TABLE|COLUMN|INDEX|DATABASE)\b/ },
  { label: 'ALTER', regex: /\bALTER\s+TABLE\b/ },
  { label: 'decimal', regex: /decimal/i },
  { label: 'amount', regex: /amount/i },
  { label: 'currency', regex: /currenc(?:y|ies)/i },
  { label: 'charge', regex: /charg(?:e|es|ed|ing)/i },
  { label: 'refund', regex: /refund/i },
  { label: 'capture', regex: /captur(?:e|es|ed|ing)/i },
  { label: 'delete', regex: /delet(?:e|es|ed|ing)/i },
  { label: 'cascade', regex: /cascade/i },
  { label: 'timeout', regex: /timeout/i },
];

export function extractRiskyTokens(text: string): string[] {
  const found: string[] = [];
  for (const { label, regex } of RISKY_TOKEN_PATTERNS) {
    if (regex.test(text)) {
      found.push(label);
    }
  }
  return found;
}

export function runStage1Rules(text: string): Stage1Result {
  const signals: string[] = [];
  const explicitPrefix = EXPLICIT_PREFIX_RE.test(text);
  if (explicitPrefix) {
    signals.push('prefix:CLOSE_CALL');
  }

  let strongThanks = false;
  for (const pattern of THANKS_PATTERNS) {
    if (pattern.regex.test(text)) {
      signals.push(`phrase:${pattern.label}`);
      if (pattern.strong) {
        strongThanks = true;
      }
    }
  }

  let trivialHint = false;
  for (const pattern of TRIVIAL_HINT_PATTERNS) {
    if (pattern.regex.test(text)) {
      signals.push(`trivial:${pattern.label}`);
      trivialHint = true;
    }
  }

  if (SARCASM_HINT_RE.test(text)) {
    signals.push('hint:sarcasm_marker');
  }

  const riskyTokens = extractRiskyTokens(text);

  const candidate = explicitPrefix || strongThanks;
  const kind: SignalKind | null = explicitPrefix ? 'prefix' : strongThanks ? 'thanks' : null;

  return {
    candidate,
    kind,
    signals,
    trivialHint,
    explicitPrefix,
    strongThanks,
    riskyTokens,
  };
}

/**
 * Evaluate whether a changed diff hunk qualifies for a silent-save candidate (M8 / evaluation).
 * Must contain risky code tokens and stay within 8 KB.
 */
export function evaluateSilentDiffCandidate(diffHunk: string): {
  candidate: boolean;
  riskyTokens: string[];
  reason: string;
} {
  if (!diffHunk.trim()) {
    return { candidate: false, riskyTokens: [], reason: 'empty diff' };
  }
  if (Buffer.byteLength(diffHunk, 'utf8') > 8192) {
    return { candidate: false, riskyTokens: [], reason: 'diff exceeds 8 KB cap' };
  }

  // Filter out comment-only and whitespace/formatting-only diff lines
  const changedCodeLines = diffHunk
    .split('\n')
    .filter((line) => /^[+-]/.test(line) && !/^[+-]{3}/.test(line))
    .map((line) => line.slice(1).trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith('//') &&
        !line.startsWith('/*') &&
        !line.startsWith('*') &&
        !line.startsWith('#'),
    );

  if (changedCodeLines.length === 0) {
    return { candidate: false, riskyTokens: [], reason: 'comments or whitespace only' };
  }

  const codeText = changedCodeLines.join('\n');
  const riskyTokens = extractRiskyTokens(codeText);
  if (riskyTokens.length === 0) {
    return { candidate: false, riskyTokens: [], reason: 'no risky code tokens found' };
  }

  return {
    candidate: true,
    riskyTokens,
    reason: `matched risky tokens: ${riskyTokens.join(', ')}`,
  };
}
