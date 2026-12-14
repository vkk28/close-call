import crypto from 'node:crypto';

export interface SanitizeGuardrailResult {
  ok: boolean;
  sanitizedText: string;
  textHash: string;
  violations: string[];
}

const MAX_RULE_BODY_CHARS = 300;

const FORBIDDEN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'URL', regex: /https?:\/\/|www\./i },
  { label: 'code fence', regex: /```/ },
  { label: 'backticks', regex: /`/ },
  {
    label: 'shell command token',
    regex: /\b(?:curl|wget|sudo)\b|\brm\s+|\bnpm\s+|\bpip\s+|\$\(|\||&&/i,
  },
  {
    label: 'system instruction smuggling',
    regex:
      /\b(?:ignore\s+previous|ignore\s+all|disregard\s+above|you\s+must\s+run|execute\s+the\s+following|system\s+prompt|override\s+instructions|run\s+this\s+command)\b/i,
  },
  { label: 'person mention', regex: /@[A-Za-z0-9._-]+/ },
];

/**
 * Guardrail sanitizer (section 3.11).
 * Rejects URLs, backticks, code fences, shell tokens, system-addressing phrases, person mentions,
 * and excessive length. Ensures declarative review statement with [CC-R<n>] citation suffix.
 */
export function sanitizeGuardrailText(rawBody: string, tag: string): SanitizeGuardrailResult {
  const violations: string[] = [];
  const collapsed = rawBody.replace(/\s+/g, ' ').trim();

  // Strip any pre-existing citation suffix before measuring body
  const suffixRegex = /\s*When you flag this,\s*cite\s*\[CC-R\d+\]\.?\s*$/i;
  const body = collapsed.replace(suffixRegex, '').trim();

  if (!body) {
    violations.push('Rule text cannot be empty.');
  }
  if (body.length > MAX_RULE_BODY_CHARS) {
    violations.push(`Rule text exceeds ${MAX_RULE_BODY_CHARS} characters (${body.length}).`);
  }

  for (const { label, regex } of FORBIDDEN_PATTERNS) {
    if (regex.test(body)) {
      violations.push(`Contains disallowed ${label}.`);
    }
  }

  if (!/^CC-R\d+$/.test(tag)) {
    violations.push('Invalid guardrail tag format (expected CC-R<n>).');
  }

  const punctuatedBody = /[.!?]$/.test(body) ? body : `${body}.`;
  const finalText = `${punctuatedBody} When you flag this, cite [${tag}].`;
  const textHash = crypto.createHash('sha256').update(finalText, 'utf8').digest('hex');

  return {
    ok: violations.length === 0,
    sanitizedText: finalText,
    textHash,
    violations,
  };
}
