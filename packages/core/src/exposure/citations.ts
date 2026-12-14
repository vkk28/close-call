import type { Citation } from '@close-call/contracts';

export interface FetchedSourceDoc {
  sourceRef: string;
  title: string;
  version: number | null;
  updatedAt: string | null;
  bodyText: string;
  truncated?: boolean;
}

export const NO_SETTLEMENT_TEXT = "The records checked don't settle this.";

/**
 * Normalize text for exact substring citation verification (section 3.9):
 * collapse whitespace, fold case and smart quotes, strip HTML/markdown markup.
 */
export function normalizeForCitationMatch(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_~#>]+/g, ' ')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function verifyCitations(
  citations: Citation[],
  sourcesByRef: Map<string, FetchedSourceDoc>,
): { verified: Citation[]; droppedCount: number } {
  const verified: Citation[] = [];
  let droppedCount = 0;

  for (const citation of citations) {
    const src = sourcesByRef.get(citation.sourceRef);
    if (!src) {
      droppedCount += 1;
      continue;
    }

    const normQuote = normalizeForCitationMatch(citation.quote);
    const normBody = normalizeForCitationMatch(src.bodyText);

    if (normQuote.length < 4 || !normBody.includes(normQuote)) {
      droppedCount += 1;
      continue;
    }

    verified.push({
      sourceRef: src.sourceRef,
      title: src.title,
      quote: citation.quote.trim(),
      version: src.version,
      updatedAt: src.updatedAt,
    });
  }

  return { verified, droppedCount };
}

export function enforceCitationRulesOnApplies<
  T extends {
    verdict: 'yes' | 'no' | 'unknown';
    explanation: string;
    citations: Citation[];
    openQuestion?: string | null;
  },
>(answer: T, sourcesByRef: Map<string, FetchedSourceDoc>): T & { droppedCitations: number } {
  const { verified, droppedCount } = verifyCitations(answer.citations, sourcesByRef);

  if (verified.length === 0 && answer.verdict !== 'unknown') {
    return {
      ...answer,
      verdict: 'unknown',
      explanation: NO_SETTLEMENT_TEXT,
      citations: [],
      openQuestion:
        answer.openQuestion ?? 'Which documented rule confirms whether this lesson applies here?',
      droppedCitations: droppedCount,
    };
  }

  return {
    ...answer,
    citations: verified,
    droppedCitations: droppedCount,
  };
}

/**
 * Silence isn't support (section 3.9):
 * A `fits` or `conflicts` verdict MUST carry at least one verified citation from the fetched sources.
 * If citations fail verification or are missing, verdict becomes `unknown` with an open question.
 */
export function enforceCitationRulesOnFit<
  T extends {
    verdict: 'fits' | 'conflicts' | 'unknown' | 'no_fix_proposed';
    explanation: string;
    citations: Citation[];
    openQuestion?: string | null;
  },
>(answer: T, sourcesByRef: Map<string, FetchedSourceDoc>): T & { droppedCitations: number } {
  if (answer.verdict === 'no_fix_proposed') {
    return { ...answer, citations: [], droppedCitations: 0 };
  }

  const { verified, droppedCount } = verifyCitations(answer.citations, sourcesByRef);

  if (verified.length === 0 && (answer.verdict === 'fits' || answer.verdict === 'conflicts')) {
    return {
      ...answer,
      verdict: 'unknown',
      explanation: NO_SETTLEMENT_TEXT,
      citations: [],
      openQuestion:
        answer.openQuestion ??
        'The records checked are silent on this constraint. Does your team allow exceptions to the proposed fix?',
      droppedCitations: droppedCount,
    };
  }

  return {
    ...answer,
    citations: verified,
    droppedCitations: droppedCount,
  };
}
