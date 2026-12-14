import type {
  ClaimState,
  EvidenceEntry,
  EvidenceFreshness,
  ProtectionClaimCard,
  ProtectionStatus,
  SafeguardSummary,
} from '@close-call/contracts';

export interface EvaluateFreshnessParams {
  status: ProtectionStatus;
  lastCheckedAt: string | null;
  nowMs?: number;
  staleAfterDays?: number;
  reason?: string | null;
}

export function evaluateEvidenceFreshness(params: EvaluateFreshnessParams): {
  freshness: EvidenceFreshness;
  reason: string;
} {
  const staleAfterDays = params.staleAfterDays ?? 30;
  if (params.status === 'inconclusive') {
    return {
      freshness: 'inconclusive',
      reason: params.reason ?? 'Latest verification was incomplete or inconclusive.',
    };
  }
  if (params.status === 'needs_recheck') {
    return {
      freshness: 'stale',
      reason: params.reason ?? 'Relevant source, test, or requirement changed; revalidation needed.',
    };
  }
  if (params.status === 'unverified' || !params.lastCheckedAt) {
    return {
      freshness: 'unverified',
      reason: 'No verified check has been recorded yet.',
    };
  }

  const ageMs = (params.nowMs ?? Date.now()) - Date.parse(params.lastCheckedAt);
  if (ageMs > staleAfterDays * 24 * 60 * 60 * 1000) {
    return {
      freshness: 'stale',
      reason: `Last verified more than ${staleAfterDays} days ago; revalidation recommended.`,
    };
  }

  return {
    freshness: 'fresh',
    reason:
      params.status === 'protection_lost'
        ? (params.reason ?? 'Current evidence shows protection is lost.')
        : 'Verification evidence is current.',
  };
}

export interface BuildClaimCardParams {
  title: string;
  patchedAt: string | null;
  demonstratedAt: string | null;
  observedAt: string | null;
  evidence: EvidenceEntry[];
  safeguards: SafeguardSummary[];
  challengeRevision: number | null;
  latestReplay?: {
    path: 'normal' | 'direct' | 'local';
    provenance: string;
    result: 'queued' | 'pass' | 'miss' | 'inconclusive';
    originalOutcome: 'pass' | 'fail' | 'unchecked';
    overcorrectionOutcome: 'pass' | 'fail' | 'unchecked';
    correctedOutcome: 'pass' | 'fail' | 'unchecked';
    recordedAt: string;
  } | null;
  nowMs?: number;
}

/**
 * Builds the explainable Protection Claim Card (#12).
 * Separates historical milestones (Patched / Demonstrated / Observed) from current status
 * and never invents AI confidence percentages.
 */
export function buildProtectionClaimCard(params: BuildClaimCardParams): ProtectionClaimCard {
  const primarySg =
    params.safeguards.find((s) => s.status === 'protection_lost') ??
    params.safeguards.find((s) => s.status === 'needs_recheck') ??
    params.safeguards.find((s) => s.status === 'inconclusive') ??
    params.safeguards[0] ??
    null;

  const status: ProtectionStatus = primarySg?.status ?? 'unverified';
  const lastVerifiedAt =
    primarySg?.lastCheckedAt ??
    params.latestReplay?.recordedAt ??
    params.demonstratedAt ??
    params.patchedAt ??
    null;

  const freshnessEval = evaluateEvidenceFreshness({
    status,
    lastCheckedAt: lastVerifiedAt,
    nowMs: params.nowMs,
    reason: primarySg?.reason,
  });

  // Derive current state preserving historical milestones separately
  let currentState: ClaimState = 'proposed';
  if (status === 'protection_lost') {
    currentState = 'lost';
  } else if (status === 'inconclusive') {
    currentState = 'inconclusive';
  } else if (status === 'needs_recheck' || freshnessEval.freshness === 'stale') {
    currentState = 'stale';
  } else if (params.observedAt) {
    currentState = 'observed';
  } else if (params.demonstratedAt) {
    currentState = 'demonstrated';
  } else if (params.patchedAt) {
    currentState = 'patched';
  }

  const historicalMilestones: ProtectionClaimCard['historicalMilestones'] = [];
  for (const label of ['patched', 'demonstrated', 'observed'] as const) {
    const match = params.evidence.find((e) => e.label === label);
    if (match) {
      historicalMilestones.push({
        label,
        recordedAt: match.recordedAt,
        provenance: match.provenance,
      });
    }
  }

  let verificationScope: ProtectionClaimCard['verificationScope'] = 'unverified';
  if (params.latestReplay) {
    if (params.latestReplay.provenance === 'recorded') {
      verificationScope = 'recorded';
    } else if (params.latestReplay.path === 'normal') {
      verificationScope = 'normal_build';
    } else if (params.latestReplay.path === 'direct') {
      verificationScope = 'direct_run';
    } else {
      verificationScope = 'local_attested';
    }
  } else if (params.evidence.some((e) => e.provenance === 'ci_confirmed')) {
    verificationScope = 'normal_build';
  } else if (params.evidence.some((e) => e.provenance === 'attested')) {
    verificationScope = 'local_attested';
  }

  const originalDefect: ProtectionClaimCard['originalDefect'] =
    params.latestReplay?.originalOutcome === 'fail'
      ? 'rejected'
      : params.latestReplay?.originalOutcome === 'pass'
        ? 'survived'
        : 'unchecked';

  const overcorrection: ProtectionClaimCard['overcorrection'] =
    params.latestReplay?.overcorrectionOutcome === 'fail'
      ? 'rejected'
      : params.latestReplay?.overcorrectionOutcome === 'pass'
        ? 'survived'
        : 'unchecked';

  const legitimateBehavior: ProtectionClaimCard['legitimateBehavior'] =
    params.latestReplay?.correctedOutcome === 'pass'
      ? 'preserved'
      : params.latestReplay?.correctedOutcome === 'fail'
        ? 'broken'
        : 'unchecked';

  let evidenceCompleteness: ProtectionClaimCard['evidenceCompleteness'] = 'unavailable';
  if (
    params.latestReplay &&
    params.latestReplay.result !== 'inconclusive' &&
    params.latestReplay.result !== 'queued' &&
    originalDefect !== 'unchecked' &&
    overcorrection !== 'unchecked' &&
    legitimateBehavior !== 'unchecked'
  ) {
    evidenceCompleteness = 'complete';
  } else if (params.evidence.length > 0 || params.latestReplay) {
    evidenceCompleteness = 'partial';
  }

  return {
    title: params.title,
    currentState,
    historicalMilestones,
    behavioralRuleRevision: params.challengeRevision,
    verifiedRepository: primarySg?.repoRef ?? null,
    verificationScope,
    lastVerifiedAt,
    originalDefect,
    overcorrection,
    legitimateBehavior,
    evidenceCompleteness,
    freshness: freshnessEval.freshness,
    freshnessReason: freshnessEval.reason,
  };
}
