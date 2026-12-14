export const CLUE_STOPLIST = new Set<string>([
  'user',
  'id',
  'data',
  'test',
  'index',
  'main',
  'util',
  'utils',
  'config',
  'service',
]);

export interface WeightedClue {
  clue: string;
  weight: number;
  docCount: number;
}

export interface ClueMatchResult {
  score: number;
  matchedClues: WeightedClue[];
}

export function isStopwordClue(clue: string): boolean {
  const lower = clue.toLowerCase().trim();
  if (CLUE_STOPLIST.has(lower)) return true;
  // Also check basename without extension for paths like index.ts or utils.js
  const base = lower.split('/').pop()?.replace(/\.[a-z0-9]+$/, '') ?? '';
  return CLUE_STOPLIST.has(base);
}

/**
 * Compute IDF rarity weight: log(N / (1 + docCount)).
 * Ignores clues present in >5% of indexed sources (when totalSources >= 20) and stoplist terms.
 */
export function clueWeight(clue: string, docCount: number, totalSources: number): number {
  if (isStopwordClue(clue)) return 0;
  const n = Math.max(totalSources, 1);
  if (n >= 20 && docCount / n > 0.05) {
    return 0;
  }
  const weight = Math.log((n + 1) / (1 + Math.max(docCount, 0)));
  return weight > 0 ? weight : 0;
}

export function scoreClueOverlap(
  queryClues: string[],
  targetClues: string[],
  docCounts: Record<string, number>,
  totalSources: number,
): ClueMatchResult {
  const targetSet = new Set(targetClues.map((c) => c.toLowerCase()));
  const matchedClues: WeightedClue[] = [];
  const seen = new Set<string>();
  let score = 0;

  for (const raw of queryClues) {
    const key = raw.toLowerCase();
    if (seen.has(key) || !targetSet.has(key)) continue;
    seen.add(key);

    const docCount = docCounts[key] ?? docCounts[raw] ?? 0;
    const weight = clueWeight(raw, docCount, totalSources);
    if (weight <= 0) continue;

    score += weight;
    matchedClues.push({ clue: raw, weight: Number(weight.toFixed(4)), docCount });
  }

  matchedClues.sort((a, b) => b.weight - a.weight);
  return { score: Number(score.toFixed(4)), matchedClues };
}
