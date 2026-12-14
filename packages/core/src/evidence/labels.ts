import type {
  EvidenceLabel,
  EvidenceProvenance,
  SafeguardKind,
} from '@close-call/contracts';

export interface EvidenceRecordInput {
  id: string;
  holeId: string;
  safeguardId: string | null;
  label: EvidenceLabel;
  provenance: EvidenceProvenance;
  ref: string | null;
  recordedAt: string;
  humanConfirmed?: boolean;
}

export interface DerivedHoleLabels {
  patchedAt: string | null;
  demonstratedAt: string | null;
  observedAt: string | null;
  activeLabels: EvidenceLabel[];
  provenancesByLabel: Record<EvidenceLabel, EvidenceProvenance[]>;
}

const VALID_PROVENANCE_BY_LABEL: Record<EvidenceLabel, Set<EvidenceProvenance>> = {
  patched: new Set(['ci_confirmed', 'owner_confirmed', 'served', 'repo_file']),
  demonstrated: new Set(['ci_confirmed', 'attested', 'recorded']),
  observed: new Set(['test_failure', 'reviewer_citation', 'owner_confirmed']),
};

export function validateEvidenceEntry(params: {
  label: EvidenceLabel;
  provenance: EvidenceProvenance;
  safeguardKind?: SafeguardKind | null;
  safeguardId: string | null;
  ref: string | null;
  humanConfirmed?: boolean;
}): { valid: boolean; reason: string | null } {
  const allowed = VALID_PROVENANCE_BY_LABEL[params.label];
  if (!allowed.has(params.provenance)) {
    return {
      valid: false,
      reason: `Provenance "${params.provenance}" is not valid for evidence label "${params.label}".`,
    };
  }

  // Attested fire drills/local replays require human confirmation before earning Demonstrated
  if (params.label === 'demonstrated' && params.provenance === 'attested' && !params.humanConfirmed) {
    return {
      valid: false,
      reason: 'Attested drill results require a person to confirm them on the hole before earning Demonstrated.',
    };
  }

  // Observed credit MUST be traced (section 3.6): same test ID, cited rule tag, or owner confirmation
  if (params.label === 'observed') {
    if (params.provenance === 'test_failure' && !params.safeguardId) {
      return {
        valid: false,
        reason: 'Observed credit from a test failure requires matching the registered safeguard test ID.',
      };
    }
    if (params.provenance === 'reviewer_citation' && (!params.ref || !/CC-R\d+/.test(params.ref))) {
      return {
        valid: false,
        reason: 'Observed credit from an AI reviewer requires an explicit cited rule tag [CC-R<n>].',
      };
    }
  }

  // Rule Patched provenance must be served or repo_file (or owner_confirmed for checklist/check)
  if (
    params.label === 'patched' &&
    params.safeguardKind === 'rule' &&
    params.provenance !== 'served' &&
    params.provenance !== 'repo_file'
  ) {
    return {
      valid: false,
      reason: 'Guardrail rules earn Patched only when served via get_agent_guardrails or found in a repo file.',
    };
  }

  return { valid: true, reason: null };
}

/**
 * Derive Patched, Demonstrated, and Observed dates independently.
 * A hole can carry all three labels at once, and each keeps its earliest/latest recorded date.
 * Clearing a protection_lost warning NEVER adds Observed evidence.
 */
export function deriveHoleLabels(entries: EvidenceRecordInput[]): DerivedHoleLabels {
  let patchedAt: string | null = null;
  let demonstratedAt: string | null = null;
  let observedAt: string | null = null;

  const provenancesByLabel: Record<EvidenceLabel, Set<EvidenceProvenance>> = {
    patched: new Set(),
    demonstrated: new Set(),
    observed: new Set(),
  };

  for (const entry of entries) {
    if (
      entry.label === 'demonstrated' &&
      entry.provenance === 'attested' &&
      entry.humanConfirmed === false
    ) {
      continue;
    }
    if (!VALID_PROVENANCE_BY_LABEL[entry.label].has(entry.provenance)) {
      continue;
    }

    provenancesByLabel[entry.label].add(entry.provenance);
    if (entry.label === 'patched') {
      if (!patchedAt || entry.recordedAt > patchedAt) patchedAt = entry.recordedAt;
    } else if (entry.label === 'demonstrated') {
      if (!demonstratedAt || entry.recordedAt > demonstratedAt) demonstratedAt = entry.recordedAt;
    } else if (entry.label === 'observed') {
      if (!observedAt || entry.recordedAt > observedAt) observedAt = entry.recordedAt;
    }
  }

  const activeLabels: EvidenceLabel[] = [];
  if (patchedAt) activeLabels.push('patched');
  if (demonstratedAt) activeLabels.push('demonstrated');
  if (observedAt) activeLabels.push('observed');

  return {
    patchedAt,
    demonstratedAt,
    observedAt,
    activeLabels,
    provenancesByLabel: {
      patched: Array.from(provenancesByLabel.patched),
      demonstrated: Array.from(provenancesByLabel.demonstrated),
      observed: Array.from(provenancesByLabel.observed),
    },
  };
}
