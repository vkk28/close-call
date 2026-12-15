import React, { useEffect, useMemo, useRef, useState } from 'react';
import { router } from '@forge/bridge';
import type {
  HoleDetail,
  LossMechanism,
  ProtectionLossInvestigation,
  RecordedRun,
  RevisionReplayPoint,
} from '@close-call/contracts';
import { invokeResolver } from '../bridge.js';
import { ScrollTable } from './Feedback.js';

export interface InvestigationProps {
  hole: HoleDetail;
  investigation: ProtectionLossInvestigation | null;
  recordedRuns?: RecordedRun[];
  readOnlySample?: boolean;
  section?: 'detail' | 'compare' | 'repair' | 'replay';
  linkedRepairKey?: string | null;
  onRepairCreated?: (issueKey: string, created: boolean) => void;
  onOpenRefundsException?: () => void;
}

const VALID_JIRA_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

function isInventoryCase(hole: HoleDetail): boolean {
  const area = (hole.areaName ?? '').toLowerCase();
  const hay = `${area} ${hole.faultVectorName ?? ''} ${hole.consequence}`.toLowerCase();
  return (
    /\b(inventory|stock|warehouse|reservation)\b/.test(area) ||
    (/\b(inventory|stock|warehouse|reservation)\b/.test(hay) &&
      !/\b(payment|payments|billing|charge|capture|invoice|payout)\b/.test(area))
  );
}

function isPaymentsCase(hole: HoleDetail): boolean {
  if (isInventoryCase(hole)) return false;
  const area = (hole.areaName ?? '').toLowerCase();
  const consequence = hole.consequence.toLowerCase();
  return (
    /\b(payment|payments|billing|charge|capture|invoice|payout)\b/.test(area) ||
    /\b(duplicate\s+payment|duplicate\s+charge|double\s+charge|payment\s+capture|charged\s+twice)\b/.test(
      consequence,
    )
  );
}

function supportsShipmentLedger(hole: HoleDetail): boolean {
  if (!isPaymentsCase(hole)) return false;
  const combined = [
    hole.consequence,
    ...(hole.challenge?.examples.map(
      (e) => `${e.label} ${e.sequence.join(' ')} ${e.expected.join(' ')}`,
    ) ?? []),
    ...hole.safeguards.map((s) => s.reason ?? ''),
  ].join(' ');
  return /\$60|\$30/i.test(combined) && /\bshipment\b/i.test(combined);
}

function hasCompleteAllPassOrdinaryBuild(rev: RevisionReplayPoint | null): boolean {
  if (!rev) return false;
  if (rev.ordinaryBuildState === 'STOPPED' || rev.normalBuildPassed !== true) return false;
  return (
    typeof rev.ordinaryTotalCases === 'number' &&
    rev.ordinaryTotalCases > 0 &&
    typeof rev.ordinaryPassedCases === 'number' &&
    rev.ordinaryPassedCases === rev.ordinaryTotalCases &&
    (rev.ordinarySkippedCases ?? 0) === 0
  );
}

export function formatOrdinaryBuild(
  normalBuildPassed: boolean | null,
  details?: Pick<
    RevisionReplayPoint,
    'ordinaryBuildState' | 'ordinaryTotalCases' | 'ordinaryPassedCases' | 'ordinarySkippedCases'
  >,
): {
  label: string;
  tone: string;
} {
  if (details?.ordinaryBuildState === 'STOPPED') {
    return { label: 'Stopped', tone: 'cc-lozenge cc-lozenge-warning' };
  }
  if (normalBuildPassed === false) {
    return { label: 'Failed', tone: 'cc-lozenge cc-lozenge-danger' };
  }
  if (normalBuildPassed === true) {
    const total = details?.ordinaryTotalCases ?? null;
    const passed = details?.ordinaryPassedCases ?? null;
    const skipped = details?.ordinarySkippedCases ?? null;
    if (
      typeof total === 'number' &&
      total > 0 &&
      typeof passed === 'number' &&
      passed === total &&
      (skipped ?? 0) === 0
    ) {
      return { label: `${total} of ${total} passed`, tone: 'cc-lozenge cc-lozenge-success' };
    }
    if (typeof skipped === 'number' && skipped > 0) {
      if (typeof passed === 'number') {
        return {
          label:
            passed === 0
              ? `Pipeline succeeded (${skipped} skipped, 0 confirmed passes)`
              : `Pipeline succeeded (${passed} passed, ${skipped} skipped)`,
          tone: 'cc-lozenge cc-lozenge-warning',
        };
      }
      return {
        label: `Pipeline succeeded (${skipped} skipped)`,
        tone: 'cc-lozenge cc-lozenge-warning',
      };
    }
    if (typeof passed === 'number' && typeof total === 'number' && total > 0 && passed < total) {
      return {
        label: `Pipeline succeeded (${passed} of ${total} confirmed passes)`,
        tone: 'cc-lozenge cc-lozenge-warning',
      };
    }
    return { label: 'Pipeline succeeded', tone: 'cc-lozenge cc-lozenge-success' };
  }
  return { label: 'Ordinary build unknown', tone: 'cc-lozenge' };
}

export function formatOriginalOutcome(outcome: 'pass' | 'fail' | 'unchecked'): {
  label: string;
  tone: string;
} {
  if (outcome === 'fail') return { label: 'Bug caught', tone: 'cc-lozenge cc-lozenge-success' };
  if (outcome === 'pass') return { label: 'Bug slipped through', tone: 'cc-lozenge cc-lozenge-danger' };
  return { label: 'Not checked', tone: 'cc-lozenge' };
}

export function formatBroadFixOutcome(
  outcome: 'pass' | 'fail' | 'unchecked',
  payments: boolean,
): { label: string; tone: string } {
  if (outcome === 'fail') {
    return {
      label: payments ? 'Valid second shipment protected' : 'Valid case protected',
      tone: 'cc-lozenge cc-lozenge-success',
    };
  }
  if (outcome === 'pass') {
    return {
      label: payments ? 'Over-broad fix slipped through' : 'Over-broad fix slipped through',
      tone: 'cc-lozenge cc-lozenge-danger',
    };
  }
  return { label: 'Not checked', tone: 'cc-lozenge' };
}

export function repairAdviceForMechanism(mechanism: LossMechanism, supportsLedger: boolean): string {
  switch (mechanism) {
    case 'assertion_weakened':
      return supportsLedger
        ? 'All expected tests still ran and passed, so restoring test discovery will not fix this. Tighten the assertion to verify distinct capture entries (A, B) instead of checking only the $60 total.'
        : 'All expected tests still ran and passed, so restoring test discovery will not fix this. Tighten the safeguard assertion so it checks the actual failure condition rather than an aggregate summary.';
    case 'discovery_gap':
      return 'Expected safeguard tests dropped out of normal build discovery while a direct file run still caught the defect. Restore test file naming or test runner discovery configuration so the normal build selects every expected check.';
    case 'control_broken':
      return 'The latest replay was inconclusive (patch failed to apply cleanly or test report was incomplete). Fix the patch or JUnit summary output before relying on the result; an inconclusive run cannot clear a known loss.';
    default:
      return 'Run the repository replay pipeline on the current revision to confirm the normal build rejects both defective variants and passes the corrected implementation.';
  }
}

export function ProtectionLossInvestigationView({
  hole,
  investigation,
  recordedRuns = [],
  readOnlySample = false,
  section = 'detail',
  linkedRepairKey = null,
  onRepairCreated,
  onOpenRefundsException,
}: InvestigationProps) {
  const [confirmingCreate, setConfirmingCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [repairResult, setRepairResult] = useState<string | null>(null);
  const [repairError, setRepairError] = useState<string | null>(null);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);
  const [showAfterRepair, setShowAfterRepair] = useState(section === 'replay');
  const [showRerunSteps, setShowRerunSteps] = useState(section === 'repair' || section === 'replay');
  const submittingRef = useRef(false);

  // Clear local state whenever the selected hole changes so previous case results never leak.
  useEffect(() => {
    setConfirmingCreate(false);
    setCreating(false);
    setRepairResult(null);
    setRepairError(null);
    setCreatedKey(null);
    setLinkFailed(false);
    setShowAfterRepair(section === 'replay');
    setShowRerunSteps(section === 'repair' || section === 'replay');
    submittingRef.current = false;
  }, [hole.id, section]);

  const payments = isPaymentsCase(hole);
  const shipmentLedgerSupported = supportsShipmentLedger(hole);
  const inventory = isInventoryCase(hole);

  // Reconcile hole ID and challenge revision strictly before showing any investigation result.
  const matchedInvestigation =
    investigation && investigation.holeId === hole.id ? investigation : null;
  const revisionMismatch = Boolean(
    matchedInvestigation?.challengeRevision != null &&
      hole.challenge &&
      matchedInvestigation.challengeRevision !== hole.challenge.revision,
  );

  const revisions: RevisionReplayPoint[] = matchedInvestigation?.revisions ?? [];
  const priorRevisionRevisions: RevisionReplayPoint[] =
    matchedInvestigation?.priorRevisionRevisions ?? [];
  const normalRevisions = useMemo(
    () => revisions.filter((r) => r.path === 'normal'),
    [revisions],
  );
  const directRevisions = useMemo(
    () => revisions.filter((r) => r.path === 'direct'),
    [revisions],
  );

  const stageByRunId = useMemo(() => {
    const m = new Map<string, RecordedRun['stage']>();
    for (const r of recordedRuns) m.set(r.id, r.stage);
    return m;
  }, [recordedRuns]);

  // Pick the relevant comparison pair (baseline passing build vs selected losing build)
  // and keep any later recorded repair cleanly separated under "After repair".
  const { earlierBuild, selectedBuild, afterRepairBuild, matchingDirectRun, activeMechanism } =
    useMemo(() => {
      const lostIdx = (() => {
        // Prefer the latest normal-build miss so weakened assertion or discovery loss leads.
        for (let i = normalRevisions.length - 1; i >= 0; i -= 1) {
          if (normalRevisions[i]!.challengeResult === 'miss') return i;
        }
        return -1;
      })();

      if (lostIdx >= 0) {
        const miss = normalRevisions[lostIdx]!;
        let prevPass: RevisionReplayPoint | null = null;
        for (let i = lostIdx - 1; i >= 0; i -= 1) {
          if (normalRevisions[i]!.challengeResult === 'pass') {
            prevPass = normalRevisions[i]!;
            break;
          }
        }
        let laterPass: RevisionReplayPoint | null = null;
        for (let i = lostIdx + 1; i < normalRevisions.length; i += 1) {
          if (normalRevisions[i]!.challengeResult === 'pass') {
            laterPass = normalRevisions[i]!;
            break;
          }
        }
        const directOnSameCommit =
          directRevisions.find((d) => d.commitSha === miss.commitSha) ?? null;

        const selectedSet = new Set(miss.testsSelected);
        const missingCount = miss.expectedTests.filter((t) => !selectedSet.has(t)).length;
        const mech: LossMechanism =
          missingCount > 0 ? 'discovery_gap' : 'assertion_weakened';

        return {
          earlierBuild: prevPass,
          selectedBuild: miss,
          afterRepairBuild: laterPass,
          matchingDirectRun: directOnSameCommit,
          activeMechanism: mech,
        };
      }

      const latest = normalRevisions.at(-1) ?? null;
      const earlier = normalRevisions.length >= 2 ? normalRevisions[0]! : null;
      const mech: LossMechanism = matchedInvestigation?.mechanism ?? 'none';
      return {
        earlierBuild: earlier,
        selectedBuild: latest,
        afterRepairBuild: null,
        matchingDirectRun: latest
          ? (directRevisions.find((d) => d.commitSha === latest.commitSha) ?? null)
          : (directRevisions.at(-1) ?? null),
        activeMechanism: mech,
      };
    }, [normalRevisions, directRevisions, matchedInvestigation?.mechanism]);

  const latestNormalBuild = normalRevisions.at(-1) ?? null;
  const latestEvaluatedNormal = useMemo(
    () =>
      [...normalRevisions]
        .reverse()
        .find((r) => r.challengeResult === 'pass' || r.challengeResult === 'miss') ?? null,
    [normalRevisions],
  );
  const hasActiveSafeguardLoss = hole.safeguards.some((s) => s.status === 'protection_lost');
  const isLatestAlreadyRestored = Boolean(
    afterRepairBuild && afterRepairBuild.challengeResult === 'pass',
  );
  const hasActionableCurrentLoss = Boolean(
    hasActiveSafeguardLoss ||
      (!revisionMismatch && latestEvaluatedNormal?.challengeResult === 'miss'),
  );

  const effectiveRepairRef =
    createdKey ?? linkedRepairKey ?? matchedInvestigation?.repairArtifactRef ?? hole.artifactRef;
  const hasRealAccessibleRepair = Boolean(
    !readOnlySample && effectiveRepairRef && VALID_JIRA_KEY.test(effectiveRepairRef),
  );

  const handleConfirmCreateRepair = async () => {
    if (readOnlySample || submittingRef.current) return;
    submittingRef.current = true;
    setCreating(true);
    setRepairError(null);
    setRepairResult(null);
    try {
      const res = await invokeResolver<{ issueKey: string; created: boolean }>(
        'createRepairWorkItem',
        { holeId: hole.id },
      );
      setCreatedKey(res.issueKey);
      setConfirmingCreate(false);
      setRepairResult(
        res.created
          ? `Created Jira repair work item ${res.issueKey}.`
          : `Linked repair work item ${res.issueKey} already exists.`,
      );
      onRepairCreated?.(res.issueKey, res.created);
    } catch {
      setRepairError('Could not create a repair issue. Check Jira project permissions and try again.');
    } finally {
      submittingRef.current = false;
      setCreating(false);
    }
  };

  // Unverified / no-replay state for current revision: never inherit another case's or older revision's result.
  if (revisions.length === 0) {
    const hasSafeguard = hole.safeguards.length > 0 || Boolean(hole.patchedAt);
    const areaSubject = inventory ? 'Inventory' : hole.areaName ?? hole.faultVectorName ?? 'This area';
    const currentRevLabel = hole.challenge ? `revision ${hole.challenge.revision}` : null;
    return (
      <section className="cc-panel" aria-label="Protection evidence">
        <div className="cc-row" style={{ marginBottom: 6 }}>
          <span
            className={
              hasActiveSafeguardLoss ? 'cc-lozenge cc-lozenge-danger' : 'cc-lozenge'
            }
          >
            {hasActiveSafeguardLoss ? 'Protection lost' : 'Unverified'}
          </span>
          {currentRevLabel ? (
            <span className="cc-muted">Active challenge {currentRevLabel}</span>
          ) : null}
        </div>
        <h3 className="cc-section-title" style={{ marginBottom: 4 }}>
          {currentRevLabel
            ? `No replay has verified ${areaSubject} on challenge ${currentRevLabel} yet.`
            : hasSafeguard
              ? `${areaSubject} has a test, but no replay has verified it yet.`
              : `No replay has verified ${areaSubject} yet.`}
        </h3>
        <p className="cc-muted" style={{ marginTop: 0 }}>
          {hole.challenge?.status === 'active'
            ? `An active challenge (revision ${hole.challenge.revision}) is ready. Run the repository replay pipeline to verify whether today's normal build rejects both defective versions.`
            : 'No behavioral challenge has been replayed for this case yet. An unverified safeguard never inherits results from another case.'}
        </p>
        {hole.safeguards.length > 0 ? (
          <div style={{ marginBottom: 8 }}>
            {hole.safeguards.map((guard) => (
              <div key={guard.id} className="cc-row" style={{ marginBottom: 4 }}>
                <span className="cc-lozenge">{guard.status.replaceAll('_', ' ')}</span>
                <code className="cc-mono-wrap">{guard.identifier}</code>
              </div>
            ))}
          </div>
        ) : null}
        {hasRealAccessibleRepair ? (
          <div className="cc-row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="cc-btn"
              onClick={() =>
                void router.open('/browse/' + effectiveRepairRef!).catch(() => setLinkFailed(true))
              }
            >
              Open repair {effectiveRepairRef}
            </button>
          </div>
        ) : effectiveRepairRef && readOnlySample ? (
          <p className="cc-muted" style={{ marginBottom: 0 }}>
            Example work item reference: <span className="cc-lozenge">{effectiveRepairRef}</span>{' '}
            (inert in read-only example).
          </p>
        ) : null}
        {priorRevisionRevisions.length > 0 ? (
          <details className="cc-disclosure" style={{ marginTop: 10 }}>
            <summary>
              Older challenge revision history ({priorRevisionRevisions.length}{' '}
              {priorRevisionRevisions.length === 1 ? 'run' : 'runs'} from earlier revision)
            </summary>
            <div className="cc-disclosure-body">
              <p className="cc-muted" style={{ marginTop: 0 }}>
                Separated from active challenge revision {hole.challenge?.revision ?? ''}. Earlier
                revisions never verify the current challenge.
              </p>
              {priorRevisionRevisions.map((rev) => (
                <div key={rev.id} className="cc-row" style={{ marginBottom: 4 }}>
                  <span className="cc-lozenge">r{rev.challengeRevision ?? '?'}</span>
                  <span className="cc-lozenge">{rev.path}</span>
                  <span className="cc-lozenge">{rev.challengeResult}</span>
                  <code>{rev.commitSha}</code>
                  <span className="cc-muted">{rev.recordedAt.slice(0, 10)}</span>
                </div>
              ))}
            </div>
          </details>
        ) : null}
        {linkFailed ? (
          <p role="alert" className="cc-muted">
            Could not open the work item. Check Jira project permissions.
          </p>
        ) : null}
      </section>
    );
  }

  // Headline & concise plain-language summary tailored to the actual diagnosis & domain.
  const isLost = selectedBuild?.challengeResult === 'miss';
  const isPending = !isLost && selectedBuild?.challengeResult === 'unevaluated';
  const isDiagnosticOnly = !selectedBuild && directRevisions.length > 0;
  const isCurrentProtected = Boolean(
    !revisionMismatch &&
      !hasActiveSafeguardLoss &&
      selectedBuild?.challengeResult === 'pass' &&
      latestNormalBuild?.challengeResult === 'pass',
  );
  const expectedCount = selectedBuild?.expectedTests.length ?? 0;
  const selectedCount = selectedBuild?.testsSelected.length ?? 0;
  const bothNormalBuildsPassed =
    earlierBuild?.normalBuildPassed === true && selectedBuild?.normalBuildPassed === true;
  const earlierOrdinaryCount = earlierBuild?.ordinaryTotalCases ?? null;
  const selectedOrdinaryCount = selectedBuild?.ordinaryTotalCases ?? null;

  let badgeLabel = 'Unverified';
  let badgeTone = 'cc-lozenge';
  if (isLost || hasActiveSafeguardLoss) {
    badgeLabel = 'Protection lost';
    badgeTone = 'cc-lozenge cc-lozenge-danger';
  } else if (isCurrentProtected) {
    badgeLabel = 'Protected';
    badgeTone = 'cc-lozenge cc-lozenge-success';
  } else if (selectedBuild?.challengeResult === 'inconclusive') {
    badgeLabel = 'Inconclusive';
    badgeTone = 'cc-lozenge cc-lozenge-warning';
  } else if (isPending) {
    badgeLabel = 'Pending replay';
    badgeTone = 'cc-lozenge';
  } else if (isDiagnosticOnly) {
    badgeLabel = 'Diagnostic only';
    badgeTone = 'cc-lozenge';
  }

  let todayStatusBadge: { label: string; tone: string } | null = null;
  if (isLost && isLatestAlreadyRestored && !hasActiveSafeguardLoss) {
    todayStatusBadge = {
      label: 'Today: Restored (Demonstrated)',
      tone: 'cc-lozenge cc-lozenge-success',
    };
  } else if (isLost && latestNormalBuild?.challengeResult === 'unevaluated') {
    todayStatusBadge = {
      label: 'Today: Protection lost (recheck queued)',
      tone: 'cc-lozenge cc-lozenge-danger',
    };
  } else if (isLost && latestNormalBuild?.challengeResult === 'inconclusive') {
    todayStatusBadge = {
      label: 'Today: Protection lost (latest recheck inconclusive)',
      tone: 'cc-lozenge cc-lozenge-danger',
    };
  } else if (isLost && !isLatestAlreadyRestored) {
    todayStatusBadge = {
      label: 'Today: Protection lost',
      tone: 'cc-lozenge cc-lozenge-danger',
    };
  }

  let decisionHeadline = matchedInvestigation?.headline ?? 'Protection summary';
  let decisionLead = matchedInvestigation?.narrative ?? '';

  if (isLost && activeMechanism === 'assertion_weakened') {
    decisionHeadline = payments
      ? 'Protection lost · A duplicate charge passed the tests'
      : 'Protection lost · The defect slipped past passing tests';
    if (
      hasCompleteAllPassOrdinaryBuild(earlierBuild) &&
      hasCompleteAllPassOrdinaryBuild(selectedBuild) &&
      earlierOrdinaryCount &&
      selectedOrdinaryCount &&
      earlierOrdinaryCount === selectedOrdinaryCount
    ) {
      decisionLead = shipmentLedgerSupported
        ? `Both builds passed all ${selectedOrdinaryCount} tests. The newer check only compared the total.`
        : `Both builds passed all ${selectedOrdinaryCount} tests. The newer assertion no longer caught the original defect.`;
    } else if (bothNormalBuildsPassed) {
      decisionLead = shipmentLedgerSupported
        ? 'Both ordinary builds succeeded. The newer check only compared the total.'
        : 'Both ordinary builds succeeded. The newer assertion no longer caught the original defect.';
    } else if (selectedBuild?.ordinaryBuildState === 'STOPPED') {
      decisionLead = `All ${selectedCount} expected tests ran during replay, yet the original defect slipped through. The ordinary build was stopped for this commit.`;
    } else if (selectedBuild?.normalBuildPassed === null) {
      decisionLead = `All ${selectedCount} expected tests ran during replay, yet the original defect slipped through. Ordinary build status is unknown for this commit.`;
    } else {
      decisionLead = selectedBuild?.explanation ?? decisionLead;
    }
  } else if (isLost && activeMechanism === 'discovery_gap') {
    decisionHeadline = `Protection lost · Only ${selectedCount} of ${expectedCount || selectedCount} expected tests ran`;
    decisionLead = matchingDirectRun?.originalOutcome === 'fail'
      ? `The normal build skipped expected checks so the original defect slipped through. Running the test file directly on commit ${selectedBuild.commitSha} still caught it, isolating a test discovery gap.`
      : `Expected safeguard checks were missing from normal build selection on commit ${selectedBuild.commitSha}.`;
  } else if (selectedBuild?.challengeResult === 'inconclusive') {
    decisionHeadline = 'Inconclusive · Replay could not confirm protection';
    decisionLead = selectedBuild.explanation;
  } else if (isPending) {
    decisionHeadline = 'Pending · Normal-build replay is queued';
    decisionLead =
      'No replay test results have arrived yet. Protection is not confirmed until the normal build rejects both defective variants.';
  } else if (isDiagnosticOnly) {
    decisionHeadline = 'Diagnostic only · Direct file run does not confirm normal-build protection';
    decisionLead =
      'Only a direct file run has been recorded so far. Run the normal repository replay pipeline to verify whether the ordinary build discovers and enforces this safeguard.';
  } else if (isCurrentProtected) {
    decisionHeadline = 'Protected · Latest normal-build replay caught both bad variants';
    decisionLead =
      'The normal build rejected both the original defect and the over-broad fix while passing the corrected implementation. Replays establish Demonstrated evidence and do not grant Observed credit.';
  }

  const renderOrdinaryBuildText = (rev: RevisionReplayPoint | null) => {
    if (!rev) return 'No earlier build';
    return formatOrdinaryBuild(rev.normalBuildPassed, rev).label;
  };

  const renderReplayCatchText = (rev: RevisionReplayPoint | null) => {
    if (!rev) return 'Not evaluated';
    if (rev.originalOutcome === 'fail') {
      return payments ? 'Duplicate caught' : 'Bug caught';
    }
    if (rev.originalOutcome === 'pass') {
      return payments ? 'Duplicate missed' : 'Bug slipped through';
    }
    return 'Not checked';
  };

  const advice = repairAdviceForMechanism(activeMechanism, shipmentLedgerSupported);
  const displayRun = selectedBuild ?? matchingDirectRun;
  const provenanceLabel =
    displayRun?.provenance === 'ci_confirmed'
      ? 'CI-confirmed'
      : displayRun?.provenance === 'recorded'
        ? 'Recorded run'
        : displayRun?.provenance === 'attested'
          ? 'Attested'
          : (displayRun?.provenance ?? 'Recorded');

  return (
    <section className="cc-decision-section" aria-label="Protection comparison decision">
      {revisionMismatch ? (
        <div className="cc-banner cc-banner-warning" role="alert">
          This replay evidence is from challenge revision {matchedInvestigation?.challengeRevision},
          while the active challenge is revision {hole.challenge?.revision}. Rerun the replay on the
          current revision before treating it as current protection.
        </div>
      ) : null}

      {/* Primary decision header */}
      <div className="cc-panel cc-decision-card">
        <div className="cc-row" style={{ marginBottom: 6 }}>
          <span className={badgeTone}>{badgeLabel}</span>
          {todayStatusBadge ? (
            <span className={todayStatusBadge.tone}>{todayStatusBadge.label}</span>
          ) : null}
          <span className="cc-lozenge">{provenanceLabel}</span>
          {selectedBuild ? (
            <span className="cc-muted">
              At the selected build · {selectedBuild.recordedAt.slice(0, 10)} ·{' '}
              <code>{selectedBuild.commitSha}</code>
            </span>
          ) : matchingDirectRun ? (
            <span className="cc-muted">
              Diagnostic direct run · {matchingDirectRun.recordedAt.slice(0, 10)} ·{' '}
              <code>{matchingDirectRun.commitSha}</code>
            </span>
          ) : null}
        </div>

        <h3 className="cc-decision-title">{decisionHeadline}</h3>
        <p className="cc-decision-lead">{decisionLead}</p>

        {/* Compact side-by-side comparison — readable without horizontal scrolling even at 320px */}
        {selectedBuild ? (
          <div className="cc-compare-grid" role="region" aria-label="Build comparison summary">
            <div className="cc-compare-col">
              <div className="cc-compare-col-title">
                Earlier build
                {earlierBuild ? (
                  <span className="cc-muted">
                    {' '}
                    · {earlierBuild.recordedAt.slice(0, 10)} · <code>{earlierBuild.commitSha}</code>
                  </span>
                ) : null}
              </div>
              <dl className="cc-kv-compact">
                <dt>Ordinary tests</dt>
                <dd>{renderOrdinaryBuildText(earlierBuild)}</dd>
                <dt>Old bug replayed</dt>
                <dd>
                  <span className={formatOriginalOutcome(earlierBuild?.originalOutcome ?? 'unchecked').tone}>
                    {renderReplayCatchText(earlierBuild)}
                  </span>
                </dd>
                {earlierBuild ? (
                  <>
                    <dt>Broad fix replayed</dt>
                    <dd>{formatBroadFixOutcome(earlierBuild.overcorrectionOutcome, payments).label}</dd>
                  </>
                ) : null}
              </dl>
            </div>

            <div className="cc-compare-col cc-compare-col-active">
              <div className="cc-compare-col-title">
                At the selected build
                <span className="cc-muted">
                  {' '}
                  · {selectedBuild.recordedAt.slice(0, 10)} · <code>{selectedBuild.commitSha}</code>
                </span>
              </div>
              <dl className="cc-kv-compact">
                <dt>Ordinary tests</dt>
                <dd>{renderOrdinaryBuildText(selectedBuild)}</dd>
                <dt>Old bug replayed</dt>
                <dd>
                  <span className={formatOriginalOutcome(selectedBuild.originalOutcome).tone}>
                    {renderReplayCatchText(selectedBuild)}
                  </span>
                </dd>
                <dt>Broad fix replayed</dt>
                <dd>{formatBroadFixOutcome(selectedBuild.overcorrectionOutcome, payments).label}</dd>
              </dl>
            </div>
          </div>
        ) : null}

        {/* Concrete $60 ledger comparison ONLY when the case itself supports $60/shipment evidence */}
        {shipmentLedgerSupported && isLost && activeMechanism === 'assertion_weakened' ? (
          <div className="cc-ledger-compare" role="region" aria-label="Expected versus replayed ledger">
            <div className="cc-ledger-row">
              <span className="cc-ledger-tag">Expected</span>
              <code>A + B</code>
              <strong>$60</strong>
              <span className="cc-muted">Each authorized $30 shipment charged once</span>
            </div>
            <div className="cc-ledger-row cc-ledger-row-bad">
              <span className="cc-ledger-tag">Replayed</span>
              <code className="cc-diff-emphasis">A + A</code>
              <strong>$60</strong>
              <span className="cc-muted">Shipment A charged twice ($30 + $30) and B missed</span>
            </div>
          </div>
        ) : null}

        {/* Direct-file diagnostic note for discovery gaps */}
        {matchingDirectRun ? (
          <div className="cc-banner" style={{ marginTop: 10, marginBottom: 10 }}>
            <strong>Diagnostic direct-file run ({matchingDirectRun.commitSha}):</strong>{' '}
            {matchingDirectRun.originalOutcome === 'fail'
              ? `Running the test file directly caught the defect (${matchingDirectRun.testsSelected.length} tests selected). A direct run diagnoses test discovery loss and never clears a normal-build alert.`
              : matchingDirectRun.explanation}
          </div>
        ) : null}

        {/* Single primary next action + direct Refunds link */}
        <div className="cc-row" style={{ marginTop: 12 }}>
          {hasRealAccessibleRepair ? (
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              onClick={() =>
                void router.open('/browse/' + effectiveRepairRef!).catch(() => setLinkFailed(true))
              }
            >
              Open repair ({effectiveRepairRef})
            </button>
          ) : isLatestAlreadyRestored && (readOnlySample || hole.isDemo) ? (
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              aria-expanded={showAfterRepair}
              onClick={() => setShowAfterRepair((v) => !v)}
            >
              {showAfterRepair ? 'Hide recorded repair' : 'View recorded repair'}
            </button>
          ) : !readOnlySample && !hole.isDemo && hasActionableCurrentLoss ? (
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              disabled={creating}
              onClick={() => setConfirmingCreate((v) => !v)}
            >
              Create repair issue
            </button>
          ) : readOnlySample || hole.isDemo ? (
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              aria-expanded={showRerunSteps}
              onClick={() => setShowRerunSteps((v) => !v)}
            >
              Review repair steps
            </button>
          ) : null}

          {payments && onOpenRefundsException ? (
            <button type="button" className="cc-btn" onClick={onOpenRefundsException}>
              Why one charge per order breaks Refunds
            </button>
          ) : null}

          {!readOnlySample && !hole.isDemo ? (
            <button
              type="button"
              className="cc-btn"
              aria-expanded={showRerunSteps}
              onClick={() => setShowRerunSteps((v) => !v)}
            >
              How to rerun in Bitbucket
            </button>
          ) : null}
        </div>

        {/* Explicit confirmation before creating a Jira repair work item */}
        {confirmingCreate && !readOnlySample && !hole.isDemo ? (
          <div className="cc-banner" style={{ marginTop: 10 }}>
            <p style={{ margin: '0 0 8px' }}>
              <strong>Confirm repair issue creation:</strong> This will create one Jira work item in
              your project linked to this safeguard loss. Existing linked issues are reused
              idempotently.
            </p>
            <div className="cc-row">
              <button
                type="button"
                className="cc-btn cc-btn-primary"
                disabled={creating}
                onClick={() => void handleConfirmCreateRepair()}
              >
                {creating ? 'Creating repair work item...' : 'Confirm create repair issue'}
              </button>
              <button
                type="button"
                className="cc-btn"
                disabled={creating}
                onClick={() => setConfirmingCreate(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {repairResult ? (
          <div role="status" className="cc-banner" style={{ marginTop: 10 }}>
            {repairResult}
          </div>
        ) : null}
        {repairError ? (
          <div role="alert" className="cc-banner cc-banner-danger" style={{ marginTop: 10 }}>
            {repairError}
          </div>
        ) : null}
        {linkFailed ? (
          <div role="alert" className="cc-banner cc-banner-danger" style={{ marginTop: 10 }}>
            Could not open repair work item {effectiveRepairRef}. Check Jira project permissions.
          </div>
        ) : null}

        {/* Dated "After repair" section (strictly separated from "At the selected build") */}
        {showAfterRepair && afterRepairBuild ? (
          <div className="cc-banner" style={{ marginTop: 12 }} role="region" aria-label="After repair">
            <div className="cc-row" style={{ marginBottom: 4 }}>
              <strong>
                After repair · {afterRepairBuild.recordedAt.slice(0, 10)} ·{' '}
                <code>{afterRepairBuild.commitSha}</code>
              </strong>
              <span className="cc-lozenge cc-lozenge-success">Restored (Demonstrated)</span>
              {effectiveRepairRef && readOnlySample ? (
                <span className="cc-lozenge">Example artifact {effectiveRepairRef}</span>
              ) : null}
            </div>
            <p style={{ margin: '4px 0' }}>{afterRepairBuild.explanation}</p>
            <p className="cc-muted" style={{ margin: '4px 0 0' }}>
              Restoring a safeguard clears <strong>protection lost</strong> as{' '}
              <strong>Demonstrated</strong> evidence. A replay alone never grants{' '}
              <strong>Observed</strong> credit, which requires a later, distinct change caught in
              ordinary work.
            </p>
          </div>
        ) : null}

        {/* Diagnosis-derived repair / Bitbucket rerun instructions */}
        {showRerunSteps ? (
          <div className="cc-banner" style={{ marginTop: 12 }}>
            <strong>Next steps ({activeMechanism.replaceAll('_', ' ')}):</strong>
            <p style={{ margin: '4px 0' }}>{advice}</p>
            {hole.challenge?.status === 'active' && !readOnlySample ? (
              <p className="cc-muted" style={{ margin: '4px 0 0' }}>
                After pushing the fix to your watched branch, run the configured{' '}
                <code>close-call-replay</code> pipeline for challenge{' '}
                <code>{hole.challenge.id}</code> (revision {hole.challenge.revision}). A direct file
                run or inconclusive replay will not clear an active loss.
              </p>
            ) : !hole.challenge && !readOnlySample ? (
              <p className="cc-muted" style={{ margin: '4px 0 0' }}>
                An active challenge is required to rerun automated replay verification in Bitbucket.
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Expandable technical disclosures — keeps the decision screen concise and scannable */}
        <details className="cc-disclosure" style={{ marginTop: 12 }}>
          <summary>Which checks changed? (diagnosis &amp; safeguard details)</summary>
          <div className="cc-disclosure-body">
            <p style={{ margin: '0 0 8px' }}>{advice}</p>
            {hole.safeguards.map((guard) => (
              <div key={guard.id} style={{ marginBottom: 10 }}>
                <div className="cc-row" style={{ marginBottom: 4 }}>
                  <span
                    className={
                      'cc-lozenge' +
                      (guard.status === 'protection_lost'
                        ? ' cc-lozenge-danger'
                        : guard.status === 'protected'
                          ? ' cc-lozenge-success'
                          : '')
                    }
                  >
                    {guard.status.replaceAll('_', ' ')}
                  </span>
                  <code className="cc-mono-wrap">{guard.identifier}</code>
                  <span className="cc-muted">
                    Last checked {guard.lastCheckedAt?.slice(0, 10) ?? '—'}
                  </span>
                </div>
                {guard.reason ? <p className="cc-muted" style={{ margin: '0 0 6px' }}>{guard.reason}</p> : null}
                {guard.selectionDiff ? (
                  <dl className="cc-selection">
                    <dt>Selected in normal run ({guard.selectionDiff.selected.length})</dt>
                    <dd>
                      <code className="cc-mono-wrap">
                        {guard.selectionDiff.selected.join(', ') || 'None'}
                      </code>
                    </dd>
                    <dt>Missing from normal run ({guard.selectionDiff.missing.length})</dt>
                    <dd>
                      <code className="cc-mono-wrap">
                        {guard.selectionDiff.missing.join(', ') || 'None'}
                      </code>
                    </dd>
                  </dl>
                ) : null}
              </div>
            ))}
          </div>
        </details>

        <details className="cc-disclosure" style={{ marginTop: 8 }}>
          <summary>
            Run history and exact test identifiers ({revisions.length}{' '}
            {revisions.length === 1 ? 'run' : 'runs'})
          </summary>
          <div className="cc-disclosure-body">
            {matchedInvestigation && matchedInvestigation.transitions.length > 0 ? (
              <div style={{ marginBottom: 10 }}>
                <strong style={{ display: 'block', marginBottom: 4 }}>Detected transitions</strong>
                {matchedInvestigation.transitions.map((t, idx) => (
                  <div key={idx} className="cc-banner">
                    <div className="cc-row" style={{ marginBottom: 2 }}>
                      <span
                        className={
                          t.kind === 'lost'
                            ? 'cc-lozenge cc-lozenge-danger'
                            : 'cc-lozenge cc-lozenge-success'
                        }
                      >
                        {t.kind === 'lost' ? 'Protection lost' : 'Restored'}
                      </span>
                      <code>{t.fromCommit ? `${t.fromCommit} -> ${t.toCommit}` : t.toCommit}</code>
                      {!t.exactTransition ? (
                        <span className="cc-muted">
                          Interval ({t.unevaluatedGapCount} unevaluated intermediate revision(s))
                        </span>
                      ) : null}
                    </div>
                    <div>{t.summary}</div>
                  </div>
                ))}
              </div>
            ) : null}

            <ScrollTable label="Replay chronology and raw variant outcomes">
              <thead>
                <tr>
                  <th scope="col">Revision &amp; stage</th>
                  <th scope="col">Ordinary build</th>
                  <th scope="col">Replay result</th>
                  <th scope="col">Tests selected</th>
                  <th scope="col">Original defect</th>
                  <th scope="col">Broad fix</th>
                  <th scope="col">Corrected</th>
                </tr>
              </thead>
              <tbody>
                {revisions.map((rev, idx) => {
                  const stage = stageByRunId.get(rev.id);
                  const stageLabel =
                    stage === 'before'
                      ? 'Earlier baseline'
                      : stage === 'moved'
                        ? 'After move'
                        : stage === 'direct'
                          ? 'Direct file (diagnostic)'
                          : stage === 'weakened'
                            ? 'Weakened assertion'
                            : stage === 'restored'
                              ? 'After repair'
                              : rev.path === 'direct'
                                ? 'Direct file (diagnostic)'
                                : rev.path === 'local'
                                  ? 'Local attested'
                                  : 'Normal build';
                  const ord = formatOrdinaryBuild(rev.normalBuildPassed, rev);
                  const orig = formatOriginalOutcome(rev.originalOutcome);
                  const broad = formatBroadFixOutcome(rev.overcorrectionOutcome, payments);
                  const isSelected = selectedBuild?.id === rev.id;
                  return (
                    <tr key={rev.id ?? `${rev.commitSha}-${idx}`} aria-current={isSelected ? 'true' : undefined}>
                      <th scope="row">
                        <div>
                          <strong>{stageLabel}</strong>
                          {isSelected ? <span className="cc-lozenge"> Selected</span> : null}
                        </div>
                        <div className="cc-muted">
                          {rev.recordedAt.slice(0, 16).replace('T', ' ')} UTC ·{' '}
                          <code>{rev.commitSha}</code> · {rev.provenance.replaceAll('_', ' ')}
                        </div>
                      </th>
                      <td>
                        <span className={ord.tone}>{ord.label}</span>
                      </td>
                      <td>
                        <span
                          className={
                            rev.path === 'direct' || rev.challengeResult === 'unevaluated'
                              ? 'cc-lozenge'
                              : rev.challengeResult === 'pass'
                                ? 'cc-lozenge cc-lozenge-success'
                                : rev.challengeResult === 'miss'
                                  ? 'cc-lozenge cc-lozenge-danger'
                                  : 'cc-lozenge cc-lozenge-warning'
                          }
                        >
                          {rev.path === 'direct'
                            ? rev.challengeResult === 'pass'
                              ? 'Direct pass (diagnostic)'
                              : rev.challengeResult === 'miss'
                                ? 'Direct miss (diagnostic)'
                                : rev.challengeResult === 'unevaluated'
                                  ? 'Pending (queued)'
                                  : 'Inconclusive'
                            : rev.challengeResult === 'pass'
                              ? 'Protected'
                              : rev.challengeResult === 'miss'
                                ? 'Protection lost'
                                : rev.challengeResult === 'unevaluated'
                                  ? 'Pending (queued)'
                                  : 'Inconclusive'}
                        </span>
                        <div className="cc-muted">{rev.explanation}</div>
                      </td>
                      <td>
                        <details className="cc-selected-tests">
                          <summary>
                            {rev.testsSelected.length}{' '}
                            {rev.testsSelected.length === 1 ? 'test' : 'tests'}
                          </summary>
                          {rev.testsSelected.map((test) => (
                            <div key={test}>
                              <code className="cc-mono-wrap">{test}</code>
                            </div>
                          ))}
                        </details>
                      </td>
                      <td>
                        <span className={orig.tone}>{orig.label}</span>
                        <div className="cc-muted">raw: {rev.originalOutcome.toUpperCase()}</div>
                      </td>
                      <td>
                        <span className={broad.tone}>{broad.label}</span>
                        <div className="cc-muted">raw: {rev.overcorrectionOutcome.toUpperCase()}</div>
                      </td>
                      <td>
                        <code>{rev.correctedOutcome.toUpperCase()}</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </ScrollTable>
          </div>
        </details>

        {priorRevisionRevisions.length > 0 ? (
          <details className="cc-disclosure" style={{ marginTop: 8 }}>
            <summary>
              Older challenge revision history ({priorRevisionRevisions.length}{' '}
              {priorRevisionRevisions.length === 1 ? 'run' : 'runs'} from earlier revision)
            </summary>
            <div className="cc-disclosure-body">
              <p className="cc-muted" style={{ marginTop: 0 }}>
                Separated from active challenge revision {hole.challenge?.revision ?? ''}. Earlier
                revisions never verify or clear the current challenge.
              </p>
              {priorRevisionRevisions.map((rev) => (
                <div key={rev.id} className="cc-row" style={{ marginBottom: 4 }}>
                  <span className="cc-lozenge">r{rev.challengeRevision ?? '?'}</span>
                  <span className="cc-lozenge">{rev.path}</span>
                  <span className="cc-lozenge">{rev.challengeResult}</span>
                  <code>{rev.commitSha}</code>
                  <span className="cc-muted">{rev.recordedAt.slice(0, 10)}</span>
                </div>
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </section>
  );
}
