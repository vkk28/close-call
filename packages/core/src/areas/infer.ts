import { scoreClueOverlap } from '../clues/rarity.js';

export interface AreaCandidateInput {
  id: string | null;
  name: string;
  paths: string[];
  historicalClues: string[];
}

export interface ScoredAreaCandidate {
  id: string | null;
  name: string;
  score: number;
  matchedClues: string[];
}

export interface AreaInferenceResult {
  best: ScoredAreaCandidate | null;
  alternatives: ScoredAreaCandidate[];
  needsLlmTiebreaker: boolean;
  reason: string;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2),
  );
}

function nameSimilarity(areaName: string, textTokens: Set<string>, extractedClues: string[]): number {
  const areaTokens = tokenize(areaName);
  if (areaTokens.size === 0) return 0;

  let hits = 0;
  for (const token of areaTokens) {
    if (textTokens.has(token)) {
      hits += 1;
      continue;
    }
    if (extractedClues.some((c) => c.toLowerCase().includes(token))) {
      hits += 0.75;
    }
  }
  return (hits / areaTokens.size) * 2.5;
}

export function inferAreaDeterministic(params: {
  text: string;
  extractedClues: string[];
  candidates: AreaCandidateInput[];
  clueDocCounts: Record<string, number>;
  totalSources: number;
}): AreaInferenceResult {
  const { text, extractedClues, candidates, clueDocCounts, totalSources } = params;
  if (candidates.length === 0) {
    return {
      best: null,
      alternatives: [],
      needsLlmTiebreaker: false,
      reason: 'No existing areas or Jira components in this project yet',
    };
  }

  const textTokens = tokenize(text);
  const scored: ScoredAreaCandidate[] = candidates.map((cand) => {
    const allTargetClues = [...cand.paths, ...cand.historicalClues];
    const clueMatch = scoreClueOverlap(extractedClues, allTargetClues, clueDocCounts, totalSources);

    // Path prefix matches (e.g. area path "src/payment-client/" matching "src/payment-client/retry.ts")
    const prefixMatched: string[] = [];
    let prefixBonus = 0;
    for (const clue of extractedClues) {
      const lc = clue.toLowerCase();
      for (const areaPath of cand.paths) {
        const lap = areaPath.toLowerCase().replace(/\*+$/, '');
        if (lap.length >= 3 && lc.includes(lap) && !clueMatch.matchedClues.some((m) => m.clue === clue)) {
          prefixBonus += 1.5;
          prefixMatched.push(clue);
        }
      }
    }

    const nameScore = nameSimilarity(cand.name, textTokens, extractedClues);
    const totalScore = Number((clueMatch.score + prefixBonus + nameScore).toFixed(4));
    const matchedClues = [
      ...clueMatch.matchedClues.map((m) => m.clue),
      ...prefixMatched,
    ];

    return {
      id: cand.id,
      name: cand.name,
      score: totalScore,
      matchedClues,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0]!;
  const second = scored[1];

  if (top.score <= 0) {
    return {
      best: null,
      alternatives: scored.slice(0, 3),
      needsLlmTiebreaker: true,
      reason: 'No code clues or area names matched existing areas',
    };
  }

  const closeTopTwo = Boolean(second && second.score > 0 && top.score - second.score < 0.75);
  const reason =
    top.matchedClues.length > 0
      ? `Matched area "${top.name}" via clues: ${top.matchedClues.slice(0, 4).join(', ')}`
      : `Matched area "${top.name}" via name similarity`;

  return {
    best: top,
    alternatives: scored.slice(1, 4),
    needsLlmTiebreaker: closeTopTwo,
    reason,
  };
}
