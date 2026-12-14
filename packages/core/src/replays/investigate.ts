import type {
  LossMechanism,
  ProtectionLossInvestigation,
  ProtectionTransitionInterval,
  RevisionReplayPoint,
} from '@close-call/contracts';

export interface InvestigateProtectionLossParams {
  holeId: string;
  areaName: string | null;
  faultVectorName: string | null;
  repairArtifactRef: string | null;
  isDemo: boolean;
  revisions: RevisionReplayPoint[];
}

function classifyMissMechanism(point: RevisionReplayPoint): LossMechanism {
  if (point.challengeResult === 'inconclusive') return 'control_broken';
  if (point.challengeResult !== 'miss') return 'none';
  const selectedSet = new Set(point.testsSelected);
  const missingExpected = point.expectedTests.filter((t) => !selectedSet.has(t));
  if (missingExpected.length > 0) return 'discovery_gap';
  return 'assertion_weakened';
}

/**
 * Protection loss investigation (#6):
 * Analyzes ordered historical revision replays (normal-build path) to identify exact
 * or interval transitions where protection disappeared or returned.
 * Preserves unevaluated gaps and multiple transitions. Never includes authors or personal rankings.
 */
export function investigateProtectionLoss(
  params: InvestigateProtectionLossParams,
): ProtectionLossInvestigation {
  // Keep chronological order; only normal-path revisions define normal-build protection history.
  const ordered = [...params.revisions].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const normalRevisions = ordered.filter((r) => r.path === 'normal');
  const transitions: ProtectionTransitionInterval[] = [];

  let lastEvaluatedStatus: 'pass' | 'miss' | null = null;
  let lastEvaluatedCommit: string | null = null;
  let unevaluatedSinceLast = 0;

  for (const rev of normalRevisions) {
    if (rev.challengeResult === 'unevaluated' || rev.challengeResult === 'inconclusive') {
      unevaluatedSinceLast += 1;
      continue;
    }

    if (lastEvaluatedStatus === 'pass' && rev.challengeResult === 'miss') {
      const mech = classifyMissMechanism(rev);
      const exact = unevaluatedSinceLast === 0;
      const summary =
        mech === 'assertion_weakened'
          ? exact
            ? `Protection disappeared at ${rev.commitSha} while every normal test still ran and passed (assertion weakened).`
            : `Protection disappeared between ${lastEvaluatedCommit} and ${rev.commitSha} (${unevaluatedSinceLast} intermediate revision(s) unevaluated); all expected tests ran but stopped catching the defect.`
          : exact
            ? `Protection disappeared at ${rev.commitSha} because expected safeguard tests dropped out of normal build discovery.`
            : `Protection disappeared between ${lastEvaluatedCommit} and ${rev.commitSha} (${unevaluatedSinceLast} intermediate revision(s) unevaluated) due to missing tests in normal discovery.`;
      transitions.push({
        kind: 'lost',
        fromCommit: lastEvaluatedCommit,
        toCommit: rev.commitSha,
        exactTransition: exact,
        unevaluatedGapCount: unevaluatedSinceLast,
        mechanism: mech,
        summary,
      });
    } else if (lastEvaluatedStatus === 'miss' && rev.challengeResult === 'pass') {
      const exact = unevaluatedSinceLast === 0;
      transitions.push({
        kind: 'restored',
        fromCommit: lastEvaluatedCommit,
        toCommit: rev.commitSha,
        exactTransition: exact,
        unevaluatedGapCount: unevaluatedSinceLast,
        mechanism: 'none',
        summary: exact
          ? `Protection was restored at ${rev.commitSha}; normal build rejected both defective variants.`
          : `Protection returned between ${lastEvaluatedCommit} and ${rev.commitSha} (${unevaluatedSinceLast} intermediate revision(s) unevaluated).`,
      });
    }

    lastEvaluatedStatus = rev.challengeResult;
    lastEvaluatedCommit = rev.commitSha;
    unevaluatedSinceLast = 0;
  }

  const lostTransitions = transitions.filter((t) => t.kind === 'lost');
  const latestLost = lostTransitions.at(-1) ?? null;
  const latestNormal = normalRevisions.at(-1) ?? null;

  let mechanism: LossMechanism = 'none';
  if (latestLost) {
    mechanism = latestLost.mechanism;
  } else if (latestNormal && latestNormal.challengeResult === 'miss') {
    mechanism = classifyMissMechanism(latestNormal);
  } else if (latestNormal && latestNormal.challengeResult === 'inconclusive') {
    mechanism = 'control_broken';
  }

  let headline = 'No protection loss observed in recorded normal-build revisions.';
  let narrative =
    'All evaluated normal-build revisions rejected both defective variants and accepted the corrected implementation.';

  if (latestLost) {
    headline =
      mechanism === 'assertion_weakened'
        ? 'Protection disappeared between two successful builds (assertion weakened).'
        : 'Protection disappeared between two successful builds (tests dropped from discovery).';
    narrative = latestLost.summary;
    if (transitions.length > 1) {
      narrative += ` Observed ${transitions.length} protection state transitions across the recorded interval.`;
    }
  } else if (latestNormal && latestNormal.challengeResult === 'miss') {
    headline = 'Latest normal-build challenge did not reject the recorded defect.';
    narrative = latestNormal.explanation;
  } else if (normalRevisions.length === 0) {
    headline = 'No normal-build replay history recorded yet.';
    narrative =
      'Run the repository replay pipeline or submit an attested drill to establish a verified baseline.';
  }

  return {
    holeId: params.holeId,
    areaName: params.areaName,
    faultVectorName: params.faultVectorName,
    headline,
    narrative,
    mechanism,
    revisions: ordered,
    transitions,
    hasMultipleTransitions: transitions.length > 1,
    repairArtifactRef: params.repairArtifactRef,
    isDemo: params.isDemo,
  };
}
