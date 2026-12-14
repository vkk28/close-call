import type {
  EffectivenessAction,
  EffectivenessMeasure,
  EffectivenessSafeguardRow,
  EvidenceLabel,
  EvidenceProvenance,
  HumanDependentPattern,
  ProtectionEffectivenessResponse,
  ProtectionStatus,
} from '@close-call/contracts';

export interface EffectivenessCloseCallInput {
  id: string;
  areaName: string | null;
  faultVectorName: string | null;
  consequence: string;
  impactClass: string;
  saveLayerKind: 'automated' | 'ai' | 'human' | 'operational' | null;
  occurredAt: string;
  isDemo: boolean;
}

export interface EffectivenessHoleInput {
  id: string;
  closeCallId: string;
  areaName: string | null;
  faultVectorName: string | null;
  artifactRef: string | null;
  patchedAt: string | null;
  demonstratedAt: string | null;
  observedAt: string | null;
  createdAt: string;
  isDemo: boolean;
}

export interface EffectivenessSafeguardInput {
  id: string;
  holeId: string;
  identifier: string;
  status: ProtectionStatus;
  firstMissAt: string | null;
  lastCheckedAt: string | null;
}

export interface EffectivenessEvidenceInput {
  id: string;
  holeId: string;
  safeguardId: string | null;
  label: EvidenceLabel;
  provenance: EvidenceProvenance;
  ref: string | null;
  recordedAt: string;
}

export interface BuildProtectionEffectivenessInput {
  projectId: string;
  windowDays: number;
  nowIso?: string;
  excludeDemo?: boolean;
  includeMinor?: boolean;
  viewerInTeam?: boolean;
  minGroupSize?: number;
  restrictedCount?: number;
  closeCalls: EffectivenessCloseCallInput[];
  holes: EffectivenessHoleInput[];
  safeguards: EffectivenessSafeguardInput[];
  evidence: EffectivenessEvidenceInput[];
}

function diffDaysNonNegative(fromIso: string | null | undefined, nowMs: number): number | null {
  if (!fromIso) return null;
  const parsed = Date.parse(fromIso);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.floor((nowMs - parsed) / 86_400_000));
}

function actionForStatus(
  status: ProtectionStatus,
  demonstrated: boolean,
): { action: EffectivenessAction; label: string } {
  if (status === 'protection_lost') return { action: 'repair', label: 'Repair' };
  if (status === 'needs_recheck' || status === 'inconclusive') {
    return { action: 'revalidate', label: 'Revalidate' };
  }
  if (status === 'unverified' || !demonstrated) return { action: 'verify', label: 'Verify' };
  return { action: 'inspect', label: 'Inspect' };
}

const STATUS_PRIORITY: Record<ProtectionStatus, number> = {
  protection_lost: 0,
  needs_recheck: 1,
  inconclusive: 2,
  unverified: 3,
  protected: 4,
};

/**
 * Pure deterministic Protection Effectiveness aggregator ("What happened to the lessons we learned?").
 *
 * Scientific & privacy invariants:
 * - Never computes person-level metrics or claims prevented production incidents.
 * - Distinct close calls, distinct safeguards, and distinct subsequent Observed catches
 *   are reported with explicit units & denominators — NOT as an exclusive funnel.
 * - Deduplicates shared close calls, holes, safeguards, and repeated Observed/replay records.
 * - A replay (demonstrated / ci_confirmed / attested) can NEVER increase Observed credit;
 *   Observed catches require provenance `test_failure` or `reviewer_citation` linked to a safeguard.
 * - Applies demo isolation and small-group suppression (floor 5) BEFORE aggregation.
 */
export function buildProtectionEffectiveness(
  input: BuildProtectionEffectivenessInput,
): ProtectionEffectivenessResponse {
  const nowMs = Date.parse(input.nowIso ?? new Date().toISOString());
  const excludeDemo = input.excludeDemo ?? false;
  const includeMinor = input.includeMinor ?? false;
  const viewerInTeam = input.viewerInTeam ?? true;
  const minGroupFloor = Math.max(5, input.minGroupSize ?? 5);

  // 1. Deduplicate close calls and apply demo/minor filters BEFORE aggregation
  const ccById = new Map<string, EffectivenessCloseCallInput>();
  let hasDemoData = false;
  for (const cc of input.closeCalls) {
    if (cc.isDemo) {
      if (excludeDemo) continue;
      hasDemoData = true;
    }
    if (!includeMinor && cc.impactClass === 'minor') continue;
    if (!ccById.has(cc.id)) {
      ccById.set(cc.id, cc);
    }
  }

  // 2. Deduplicate holes linked strictly to surviving visible close calls
  const holeById = new Map<string, EffectivenessHoleInput>();
  const holesByCc = new Map<string, EffectivenessHoleInput[]>();
  for (const hole of input.holes) {
    if (hole.isDemo && excludeDemo) continue;
    if (!ccById.has(hole.closeCallId)) continue;
    if (holeById.has(hole.id)) continue;
    if (hole.isDemo) hasDemoData = true;
    holeById.set(hole.id, hole);
    const list = holesByCc.get(hole.closeCallId) ?? [];
    list.push(hole);
    holesByCc.set(hole.closeCallId, list);
  }

  // 3. Deduplicate safeguards linked strictly to surviving visible holes
  const sgById = new Map<string, EffectivenessSafeguardInput>();
  const sgsByHole = new Map<string, EffectivenessSafeguardInput[]>();
  for (const sg of input.safeguards) {
    if (!holeById.has(sg.holeId)) continue;
    if (sgById.has(sg.id)) continue;
    sgById.set(sg.id, sg);
    const list = sgsByHole.get(sg.holeId) ?? [];
    list.push(sg);
    sgsByHole.set(sg.holeId, list);
  }

  // 4. Deduplicate evidence per safeguard/hole; enforce strict Observed provenance rule
  const seenEvidenceIds = new Set<string>();
  const demonstratedSgIds = new Set<string>();
  const patchedSgIds = new Set<string>();
  const observedCatchKeysBySg = new Map<string, Set<string>>();
  const globalObservedCatchKeys = new Set<string>();

  for (const ev of input.evidence) {
    if (seenEvidenceIds.has(ev.id)) continue;
    seenEvidenceIds.add(ev.id);
    if (!holeById.has(ev.holeId)) continue;

    // Resolve target safeguards (explicit safeguardId, or all safeguards under hole for non-observed labels)
    if (ev.label === 'observed') {
      // STRICT RULE: Observed catches must be traceable to a registered safeguard with real catch provenance.
      // Replays (ci_confirmed/attested demonstrated) NEVER count as Observed catches.
      if (
        !ev.safeguardId ||
        !sgById.has(ev.safeguardId) ||
        (ev.provenance !== 'test_failure' && ev.provenance !== 'reviewer_citation')
      ) {
        continue;
      }
      const dedupeKey = `${ev.safeguardId}::${ev.ref ?? ev.id}`;
      globalObservedCatchKeys.add(dedupeKey);
      const sgSet = observedCatchKeysBySg.get(ev.safeguardId) ?? new Set<string>();
      sgSet.add(dedupeKey);
      observedCatchKeysBySg.set(ev.safeguardId, sgSet);
    } else if (ev.label === 'demonstrated') {
      if (ev.provenance !== 'ci_confirmed' && ev.provenance !== 'attested' && ev.provenance !== 'recorded') {
        continue;
      }
      if (ev.safeguardId && sgById.has(ev.safeguardId)) {
        demonstratedSgIds.add(ev.safeguardId);
      } else {
        for (const sg of sgsByHole.get(ev.holeId) ?? []) {
          demonstratedSgIds.add(sg.id);
        }
      }
    } else if (ev.label === 'patched') {
      if (ev.safeguardId && sgById.has(ev.safeguardId)) {
        patchedSgIds.add(ev.safeguardId);
      } else {
        for (const sg of sgsByHole.get(ev.holeId) ?? []) {
          patchedSgIds.add(sg.id);
        }
      }
    }
  }

  // Also honor derived hole timestamps for safeguards whose holes carry confirmed milestones
  for (const sg of sgById.values()) {
    const hole = holeById.get(sg.holeId)!;
    if (hole.patchedAt) patchedSgIds.add(sg.id);
    if (hole.demonstratedAt) demonstratedSgIds.add(sg.id);
  }

  // 5. Compute distinct counts across distinct units
  const confirmedCloseCalls = ccById.size;
  const safeguardsIntroduced = sgById.size;
  const independentlyDemonstrated = demonstratedSgIds.size;
  const subsequentObservedCatches = globalObservedCatchKeys.size;

  let currentLosses = 0;
  let awaitingRevalidation = 0;
  for (const sg of sgById.values()) {
    if (sg.status === 'protection_lost') currentLosses += 1;
    else if (sg.status === 'needs_recheck' || sg.status === 'inconclusive') {
      awaitingRevalidation += 1;
    }
  }

  let unverifiedLessons = 0;
  for (const cc of ccById.values()) {
    const ccHoles = holesByCc.get(cc.id) ?? [];
    const ccSgs = ccHoles.flatMap((h) => sgsByHole.get(h.id) ?? []);
    const hasVerifiedSafeguard = ccSgs.some(
      (sg) => demonstratedSgIds.has(sg.id) || sg.status === 'protected',
    );
    if (!hasVerifiedSafeguard) {
      unverifiedLessons += 1;
    }
  }

  // 6. Recurring patterns dependent on human intervention (with small-group suppression when viewer is outside team)
  const patternBuckets = new Map<
    string,
    { areaName: string; faultVectorName: string; total: number; human: number; automated: number }
  >();
  for (const cc of ccById.values()) {
    const areaName = cc.areaName ?? 'Unassigned area';
    const faultVectorName = cc.faultVectorName ?? 'Unclassified fault vector';
    const key = `${areaName}::${faultVectorName}`;
    const bucket = patternBuckets.get(key) ?? {
      areaName,
      faultVectorName,
      total: 0,
      human: 0,
      automated: 0,
    };
    bucket.total += 1;
    if (cc.saveLayerKind === 'automated' || cc.saveLayerKind === 'ai') {
      bucket.automated += 1;
    } else if (cc.saveLayerKind === 'human' || cc.saveLayerKind === 'operational') {
      bucket.human += 1;
    }
    patternBuckets.set(key, bucket);
  }

  const recurringHumanDependentPatterns: HumanDependentPattern[] = [];
  for (const b of patternBuckets.values()) {
    if (b.total >= 2 && b.automated === 0 && b.human > 0) {
      const shouldSuppress = !viewerInTeam && b.total < minGroupFloor;
      recurringHumanDependentPatterns.push({
        areaName: b.areaName,
        faultVectorName: b.faultVectorName,
        closeCallCount: shouldSuppress ? 0 : b.total,
        humanStopCount: shouldSuppress ? 0 : b.human,
        automatedStopCount: 0,
        suppressed: shouldSuppress,
        suppressionNotice: shouldSuppress
          ? `Suppressed below small-group threshold (n < ${minGroupFloor})`
          : null,
      });
    }
  }
  recurringHumanDependentPatterns.sort(
    (a, b) => b.closeCallCount - a.closeCallCount || a.areaName.localeCompare(b.areaName),
  );

  // 7. Build traceable, actionable rows (safeguard rows + unverified close-call gaps)
  const rows: EffectivenessSafeguardRow[] = [];
  for (const sg of sgById.values()) {
    const hole = holeById.get(sg.holeId)!;
    const cc = ccById.get(hole.closeCallId)!;
    const patched = patchedSgIds.has(sg.id);
    const demonstrated = demonstratedSgIds.has(sg.id);
    const obsCount = observedCatchKeysBySg.get(sg.id)?.size ?? 0;
    const observed = obsCount > 0;
    const act = actionForStatus(sg.status, demonstrated);

    let unresolvedGapAgeDays: number | null = null;
    if (sg.status === 'protection_lost') {
      unresolvedGapAgeDays = diffDaysNonNegative(
        sg.firstMissAt ?? sg.lastCheckedAt ?? hole.createdAt,
        nowMs,
      );
    } else if (sg.status !== 'protected' || !demonstrated) {
      unresolvedGapAgeDays = diffDaysNonNegative(
        sg.lastCheckedAt ?? hole.createdAt ?? cc.occurredAt,
        nowMs,
      );
    }

    rows.push({
      rowId: `sg:${sg.id}`,
      closeCallId: cc.id,
      holeId: hole.id,
      safeguardId: sg.id,
      areaName: hole.areaName ?? cc.areaName ?? 'Unassigned area',
      faultVectorName: hole.faultVectorName ?? cc.faultVectorName ?? 'Defense gap',
      consequence: cc.consequence,
      safeguardIdentifier: sg.identifier,
      artifactRef: hole.artifactRef,
      historicalMilestones: {
        patched,
        demonstrated,
        observed,
        observedCatchCount: obsCount,
      },
      currentStatus: sg.status,
      unresolvedGapAgeDays,
      recommendedAction: act.action,
      recommendedActionLabel: act.label,
      isDemo: hole.isDemo || cc.isDemo,
    });
  }

  // Include holes with no registered safeguard yet (e.g., patched work item awaiting test registration)
  for (const hole of holeById.values()) {
    if ((sgsByHole.get(hole.id) ?? []).length > 0) continue;
    const cc = ccById.get(hole.closeCallId)!;
    rows.push({
      rowId: `hole:${hole.id}`,
      closeCallId: cc.id,
      holeId: hole.id,
      safeguardId: null,
      areaName: hole.areaName ?? cc.areaName ?? 'Unassigned area',
      faultVectorName: hole.faultVectorName ?? cc.faultVectorName ?? 'Defense gap',
      consequence: cc.consequence,
      safeguardIdentifier: null,
      artifactRef: hole.artifactRef,
      historicalMilestones: {
        patched: Boolean(hole.patchedAt),
        demonstrated: Boolean(hole.demonstratedAt),
        observed: false,
        observedCatchCount: 0,
      },
      currentStatus: 'unverified',
      unresolvedGapAgeDays: diffDaysNonNegative(hole.createdAt ?? cc.occurredAt, nowMs),
      recommendedAction: 'verify',
      recommendedActionLabel: 'Verify',
      isDemo: hole.isDemo || cc.isDemo,
    });
  }

  rows.sort((a, b) => {
    const prioDiff = STATUS_PRIORITY[a.currentStatus] - STATUS_PRIORITY[b.currentStatus];
    if (prioDiff !== 0) return prioDiff;
    return (b.unresolvedGapAgeDays ?? -1) - (a.unresolvedGapAgeDays ?? -1);
  });

  const measures: EffectivenessMeasure[] = [
    {
      key: 'confirmed_close_calls',
      label: 'Confirmed close calls',
      count: confirmedCloseCalls,
      denominator: null,
      unit: 'distinct confirmed close calls',
      note: 'Viewer-accessible confirmed non-minor near misses in the selected window.',
    },
    {
      key: 'safeguards_introduced',
      label: 'Safeguards introduced',
      count: safeguardsIntroduced,
      denominator: confirmedCloseCalls,
      unit: 'distinct safeguards',
      note: 'Distinct registered safeguards (one close call can link to multiple safeguards).',
    },
    {
      key: 'independently_demonstrated',
      label: 'Independently demonstrated',
      count: independentlyDemonstrated,
      denominator: safeguardsIntroduced,
      unit: 'distinct safeguards',
      note: 'Historical milestone: distinct safeguards verified by CI replay or confirmed drill.',
    },
    {
      key: 'subsequent_observed_catches',
      label: 'Subsequent Observed catches',
      count: subsequentObservedCatches,
      denominator: null,
      unit: 'distinct subsequent catches',
      note: 'Distinct later catches in ordinary work traced to a registered safeguard; replays alone never add Observed credit.',
    },
    {
      key: 'current_losses',
      label: 'Current losses',
      count: currentLosses,
      denominator: safeguardsIntroduced,
      unit: 'distinct safeguards',
      note: 'Safeguards currently in protection_lost (can overlap historical Demonstrated or Observed milestones).',
    },
    {
      key: 'awaiting_revalidation',
      label: 'Awaiting revalidation',
      count: awaitingRevalidation,
      denominator: safeguardsIntroduced,
      unit: 'distinct safeguards',
      note: 'Safeguards in needs_recheck or inconclusive after policy drift, revision, or incomplete report.',
    },
    {
      key: 'unverified_lessons',
      label: 'Unverified lessons',
      count: unverifiedLessons,
      denominator: confirmedCloseCalls,
      unit: 'distinct confirmed close calls',
      note: 'Confirmed close calls without an independently demonstrated or currently protected safeguard.',
    },
  ];

  return {
    projectId: input.projectId,
    windowDays: input.windowDays,
    demoExcluded: excludeDemo,
    hasDemoData,
    restrictedCount: input.restrictedCount ?? 0,
    nonExclusiveNote:
      'Distinct close calls, distinct safeguards, and distinct catches use separate units. Historical milestones (Demonstrated, Observed) can overlap current losses and are not an exclusive funnel.',
    measures,
    recurringHumanDependentPatterns,
    rows,
  };
}
