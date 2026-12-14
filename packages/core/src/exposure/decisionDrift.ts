import type {
  ChallengeExample,
  DecisionDriftClassification,
} from '@close-call/contracts';

const NORMATIVE_TOKENS = new Set([
  'must',
  'never',
  'only',
  'allow',
  'allows',
  'allowed',
  'permitted',
  'forbid',
  'forbidden',
  'prohibit',
  'prohibited',
  'reject',
  'rejects',
  'independently',
  'multiple',
  'single',
  'split',
  'partial',
  'distinct',
  'duplicate',
  'once',
  'twice',
  'inclusive',
  'exclusive',
  'midnight',
  'limit',
  'cap',
  'maximum',
  'minimum',
  'at',
  'most',
  'least',
  'exception',
  'exceptions',
]);

function extractNormativeSignature(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const sig: string[] = [];
  for (const w of words) {
    if (NORMATIVE_TOKENS.has(w) || /^\d+$/.test(w)) {
      sig.push(w);
    }
  }
  return sig;
}

export interface DecisionDriftAnalysis {
  classification: DecisionDriftClassification;
  changedNormativeTerms: string[];
  proposedSummary: string;
  proposedExamples: ChallengeExample[] | null;
}

/**
 * Confluence Decision Drift detector (#9):
 * Runs transiently in memory on previous vs updated text (never persists raw page text).
 * Distinguishes spelling/formatting edits from substantive requirement changes.
 */
export function classifyDecisionDrift(params: {
  previousText: string | null;
  currentText: string;
  existingExamples: ChallengeExample[];
}): DecisionDriftAnalysis {
  const currSig = extractNormativeSignature(params.currentText);
  if (!params.previousText) {
    return {
      classification: 'pending_review',
      changedNormativeTerms: [],
      proposedSummary:
        'A cited Confluence decision page was updated. Review whether the behavioral requirement changed or if this was an editorial edit.',
      proposedExamples: null,
    };
  }

  const prevSig = extractNormativeSignature(params.previousText);
  const prevCounts = new Map<string, number>();
  for (const t of prevSig) prevCounts.set(t, (prevCounts.get(t) ?? 0) + 1);
  const currCounts = new Map<string, number>();
  for (const t of currSig) currCounts.set(t, (currCounts.get(t) ?? 0) + 1);

  const allTerms = new Set([...prevCounts.keys(), ...currCounts.keys()]);
  const changed: string[] = [];
  for (const term of allTerms) {
    if ((prevCounts.get(term) ?? 0) !== (currCounts.get(term) ?? 0)) {
      changed.push(term);
    }
  }
  changed.sort();

  if (changed.length === 0) {
    return {
      classification: 'editorial',
      changedNormativeTerms: [],
      proposedSummary:
        'Only non-normative wording or spelling changed. Confirm as editorial to keep existing verification evidence intact.',
      proposedExamples: null,
    };
  }

  // Detect common requirement relaxations (e.g., split shipments / multiple independent captures allowed)
  const currLower = params.currentText.toLowerCase();
  const allowsMultiCapture =
    (currLower.includes('split') || currLower.includes('independent') || currLower.includes('multiple')) &&
    (currLower.includes('capture') || currLower.includes('shipment') || currLower.includes('settlement'));

  const proposedExamples: ChallengeExample[] = allowsMultiCapture
    ? [
        { label: 'Reject duplicate retry of same operation', sequence: ['A', 'A'], expected: ['A'] },
        {
          label: 'Allow independent capture for distinct shipment',
          sequence: ['A', 'B'],
          expected: ['A', 'B'],
        },
      ]
    : params.existingExamples.length > 0
      ? params.existingExamples
      : [
          {
            label: 'Verify updated policy behavior',
            sequence: ['A', 'B'],
            expected: ['A', 'B'],
          },
        ];

  return {
    classification: 'substantive',
    changedNormativeTerms: changed.slice(0, 12),
    proposedSummary: `Substantive policy terms changed (${changed.slice(0, 6).join(', ')}). Review the proposed behavioral difference and approve a challenge revision to trigger targeted revalidation.`,
    proposedExamples,
  };
}
