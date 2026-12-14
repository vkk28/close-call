import { createHash } from 'node:crypto';
import type {
  Citation,
  ExposureCheckResponse,
  ExposureQuestionAnswer,
} from '@close-call/contracts';
import { normalizeForCitationMatch, type FetchedSourceDoc } from '@close-call/core';

type Locator = {
  sourceRef: string;
  version: number | null;
  hash: string;
  start: number;
  length: number;
  normalized: boolean;
};
type StoredQuestion<T extends ExposureQuestionAnswer> = {
  verdict: T['verdict'];
  citations: Locator[];
};
export type StoredAnswers = {
  [K in 'applies' | 'fit']?: StoredQuestion<NonNullable<ExposureCheckResponse[K]>>;
} & { protection?: ExposureCheckResponse['protection'] };
export type SourceRecord = Pick<FetchedSourceDoc, 'sourceRef' | 'version' | 'updatedAt'>;

export function sourceRecord({ sourceRef, version, updatedAt }: FetchedSourceDoc): SourceRecord {
  return { sourceRef, version, updatedAt };
}

function bodyHash(source: FetchedSourceDoc) {
  return createHash('sha256').update(source.bodyText).digest('hex');
}

// Only positions inside a specific version and digest are durable. Even a verified
// model quote can include markup or a restricted excerpt that must never enter SQL.
export function storeQuestion<T extends ExposureQuestionAnswer>(
  answer: T,
  sources: Map<string, FetchedSourceDoc>,
): StoredQuestion<T> {
  const citations = answer.citations.map(({ sourceRef, quote }) => {
    const source = sources.get(sourceRef);
    if (!source) throw new Error('Citation source missing.');
    const exact = source.bodyText.indexOf(quote);
    const normalized = exact < 0;
    const needle = normalized ? normalizeForCitationMatch(quote) : quote;
    const start = normalized ? normalizeForCitationMatch(source.bodyText).indexOf(needle) : exact;
    if (start < 0 || !needle) throw new Error('Citation no longer matches.');
    return {
      sourceRef,
      version: source.version,
      hash: bodyHash(source),
      start,
      length: needle.length,
      normalized,
    };
  });
  return { verdict: answer.verdict, citations };
}

function readCitation(locator: Locator, source?: FetchedSourceDoc): Citation | null {
  if (
    !source ||
    source.sourceRef !== locator.sourceRef ||
    source.version !== locator.version ||
    bodyHash(source) !== locator.hash
  )
    return null;
  const body = locator.normalized ? normalizeForCitationMatch(source.bodyText) : source.bodyText;
  const quote = body.slice(locator.start, locator.start + locator.length);
  if (!quote || quote.length !== locator.length) return null;
  return { ...sourceRecord(source), title: source.title.slice(0, 255), quote };
}

export function readQuestion<V extends string>(
  question: { verdict: V; citations: Locator[] } | undefined,
  kind: 'applies' | 'fit',
  sources: Map<string, FetchedSourceDoc>,
  visibility: Record<string, boolean>,
): (ExposureQuestionAnswer & { verdict: V | 'unknown' }) | null {
  if (!question) return null;
  const citations: Citation[] = [];
  for (const locator of question.citations) {
    const citation = readCitation(locator, sources.get(locator.sourceRef));
    const hidden = !visibility[locator.sourceRef] || !sources.has(locator.sourceRef);
    if (hidden || !citation) {
      return {
        verdict: 'unknown',
        explanation: hidden
          ? 'This assessment depends on a source you cannot open.'
          : 'The cited record has changed. Run a new assessment.',
        citations: [],
        hiddenDueToPermissions: hidden,
        openQuestion: null,
      };
    }
    citations.push(citation);
  }

  // Narrative output is intentionally reconstructed, never copied from a model response.
  const explanations: Record<string, string> = {
    yes: 'The cited records show that the same risk applies here.',
    no: 'The cited records rule out the conditions behind this risk.',
    conflicts: 'The proposed fix would conflict with a documented requirement.',
    fits: 'The proposed fix preserves the documented requirements.',
    no_fix_proposed: 'No fix proposed',
    unknown: "The records checked don't settle this.",
  };
  const verdict =
    !citations.length && question.verdict !== 'no_fix_proposed' ? 'unknown' : question.verdict;
  const openQuestion =
    verdict !== 'unknown'
      ? null
      : kind === 'applies'
        ? 'Where can the same failure occur in this project?'
        : 'Which legitimate cases must the fix continue to allow, and where are they documented?';
  return {
    verdict,
    citations,
    explanation: explanations[verdict] ?? explanations['unknown']!,
    openQuestion,
  };
}
