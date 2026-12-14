import type { ClueKind } from '@close-call/contracts';

export interface ExtractedClue {
  clue: string;
  kind: ClueKind;
}

const KNOWN_EXTENSIONS = 'tsx|ts|jsx|json|js|py|java|kt|go|rb|cs|php|sql|yml|yaml';

const FILE_SUFFIX_RE = new RegExp(`^\\.(?:${KNOWN_EXTENSIONS})\\b`, 'i');
const FILE_PATH_RE = new RegExp(
  `(?:[A-Za-z0-9_.-]+\\/)*[A-Za-z0-9_.-]+\\.(?:${KNOWN_EXTENSIONS})\\b(?::\\d+(?::\\d+)?)?`,
  'g',
);
const STACK_FRAME_RE = /\bat\s+([A-Za-z0-9_.$]+)\s+\(([^():]+):\d+(?::\d+)?\)/g;
const CLASS_METHOD_RE = /\b([A-Z][A-Za-z0-9_]*\.[a-zA-Z_][A-Za-z0-9_]*)\b/g;
const FUNCTION_CALL_RE = /\b([a-zA-Z_][A-Za-z0-9_]{2,})\(\)/g;
const CAMEL_CASE_RE = /\b([A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*)\b/g;
const ENDPOINT_RE =
  /(?<![A-Za-z0-9_])(\/(?:v\d+\/[A-Za-z0-9_/{}-]+|[a-z][a-z0-9_-]{1,}\/[a-zA-Z0-9_/{}-]+))/g;
const SQL_TABLE_RE = /\b(?:FROM|JOIN|INTO|UPDATE)\s+`?([a-zA-Z_][a-zA-Z0-9_.]{1,63})`?/gi;
const BACKTICK_TABLE_RE = /`([a-z][a-z0-9_]{2,48})`/g;

function stripTrailingPunctuation(raw: string): string {
  return raw.replace(/[.,;:!?)'"\]]+$/g, '').trim();
}

export function normalizeClue(raw: string, kind: ClueKind): string {
  let cleaned = stripTrailingPunctuation(raw);
  if (kind === 'path') {
    cleaned = cleaned.replace(/:\d+(?::\d+)?$/, '').toLowerCase();
  } else if (kind === 'endpoint') {
    cleaned = cleaned.replace(/\/+$/, '').toLowerCase();
  } else if (kind === 'table') {
    cleaned = cleaned.replace(/^`|`$/g, '').toLowerCase();
  } else {
    // symbol
    cleaned = cleaned.replace(/\(\)?$/, '');
  }
  return cleaned.slice(0, 255);
}

export function extractCodeClues(text: string): ExtractedClue[] {
  const seen = new Set<string>();
  const results: ExtractedClue[] = [];

  const add = (raw: string, kind: ClueKind) => {
    const clue = normalizeClue(raw, kind);
    if (!clue || clue.length < 2) return;
    // Discard credential-like segments and stack-frame prose before indexing.
    if (
      /\s|[\x22'@=]|(?:^|[./_-])(?:token|secret|password|api[_-]?key|bearer|authorization)(?:$|[./_-])|[A-Za-z0-9]{40,}/i.test(
        clue,
      )
    )
      return;
    const key = `${kind}:${clue}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ clue, kind });
  };

  // Stack frames (extract both symbol and file path)
  for (const match of text.matchAll(STACK_FRAME_RE)) {
    add(match[1]!, 'symbol');
    add(match[2]!, 'path');
  }

  // File paths
  for (const match of text.matchAll(FILE_PATH_RE)) {
    add(match[0]!, 'path');
  }

  // Class.method
  for (const match of text.matchAll(CLASS_METHOD_RE)) {
    add(match[1]!, 'symbol');
  }

  // function()
  for (const match of text.matchAll(FUNCTION_CALL_RE)) {
    add(match[1]!, 'symbol');
  }

  // CamelCase identifiers with inner capital
  for (const match of text.matchAll(CAMEL_CASE_RE)) {
    add(match[1]!, 'symbol');
  }

  // Endpoints (avoid matching file paths already extracted)
  for (const match of text.matchAll(ENDPOINT_RE)) {
    const after = text.slice(match.index + match[0].length);
    if (!FILE_SUFFIX_RE.test(after)) add(match[0], 'endpoint');
  }

  // SQL tables
  for (const match of text.matchAll(SQL_TABLE_RE)) {
    add(match[1]!, 'table');
  }

  // Backticked snake_case identifiers that look like tables/fields
  for (const match of text.matchAll(BACKTICK_TABLE_RE)) {
    const val = match[1]!;
    if (val.includes('_')) {
      add(val, 'table');
    }
  }

  return results;
}
