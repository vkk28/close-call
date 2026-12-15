import React, { useCallback, useEffect, useRef, useState } from 'react';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';
import type {
  HoleDetail,
  PlaygroundDomain,
  ProtectionLossInvestigation,
  RecordedRunsResponse,
} from '@close-call/contracts';
import {
  investigateProtectionLoss as computeLocalInvestigation,
  runBuiltInSampleExercise,
} from '@close-call/core/sample-exercise';
import { CounterexamplePlayground } from './CounterexamplePlayground.js';
import { BlindChallengePanel } from './BlindChallengePanel.js';
import { ProtectionClaimCardView } from './ProtectionClaimCardView.js';
import { ProtectionLossInvestigationView } from './ProtectionLossInvestigationView.js';

export type HoleSection = 'detail' | 'compare' | 'repair' | 'replay';

interface Props {
  holeId: string | null;
  section: HoleSection;
  onBack: () => void;
  onEvidenceChange: () => void;
  onOpenRefundsException?: () => void;
  readOnlySample?: boolean;
  sampleHole?: HoleDetail | null;
  sampleRuns?: RecordedRunsResponse | null;
  sampleInvestigation?: ProtectionLossInvestigation | null;
  sampleExerciseDomain?: PlaygroundDomain | null;
}

const TOKEN_CHOICES = ['A', 'B', 'C'] as const;
const MAX_OPERATIONS = 12;

function inferDomainForHole(hole: HoleDetail | null): PlaygroundDomain {
  if (!hole) return 'payments';
  const hay = `${hole.areaName ?? ''} ${hole.faultVectorName ?? ''} ${hole.consequence}`.toLowerCase();
  if (hay.includes('inventory') || hay.includes('stock') || hay.includes('reservation')) {
    return 'inventory';
  }
  if (hay.includes('schedul') || hay.includes('calendar') || hay.includes('dst') || hay.includes('timezone')) {
    return 'scheduling';
  }
  return 'payments';
}

function domainTitle(domain: PlaygroundDomain): string {
  if (domain === 'inventory') return 'Inventory';
  if (domain === 'scheduling') return 'Scheduling';
  return 'Payments';
}

export function HoleDetailView({
  holeId,
  section,
  onBack,
  onEvidenceChange,
  onOpenRefundsException,
  readOnlySample = false,
  sampleHole = null,
  sampleRuns = null,
  sampleInvestigation = null,
  sampleExerciseDomain = null,
}: Props) {
  const loadHole = useCallback(
    () => invokeResolver<HoleDetail | null>('getHole', { holeId }),
    [holeId],
  );
  const loadInvestigation = useCallback(
    () => invokeResolver<ProtectionLossInvestigation | null>('investigateProtectionLoss', { holeId }),
    [holeId],
  );
  const loadRecordedRuns = useCallback(
    () => invokeResolver<RecordedRunsResponse>('getRecordedRuns', { holeId }),
    [holeId],
  );

  const detail = useRequest(!readOnlySample && holeId ? loadHole : null);
  const liveInvestigation = useRequest(!readOnlySample && holeId ? loadInvestigation : null);
  const liveRecordedRuns = useRequest(!readOnlySample && holeId ? loadRecordedRuns : null);

  // Strictly tie sample data to the requested holeId — never fall back to another case.
  const matchedSampleHole =
    readOnlySample && sampleHole && (!holeId || sampleHole.id === holeId) ? sampleHole : null;
  const hole = readOnlySample ? matchedSampleHole : detail.data;

  const matchedSampleRuns =
    readOnlySample && sampleRuns && hole && sampleRuns.holeId === hole.id ? sampleRuns.runs : [];
  const recordedRuns = readOnlySample
    ? matchedSampleRuns
    : liveRecordedRuns.data && hole && liveRecordedRuns.data.holeId === hole.id
      ? liveRecordedRuns.data.runs
      : [];

  // Reconcile live investigation from authorized resolver; fallback to local recorded-run
  // derivation ONLY when live investigateProtectionLoss is unavailable (e.g. legacy mock tests)
  // AND matching recorded runs exist for this exact holeId.
  const resolvedInvestigation: ProtectionLossInvestigation | null = (() => {
    if (!hole) return null;
    if (readOnlySample) {
      if (sampleInvestigation && sampleInvestigation.holeId === hole.id) {
        return sampleInvestigation;
      }
      return null;
    }
    if (liveInvestigation.data && liveInvestigation.data.holeId === hole.id) {
      if (
        liveInvestigation.data.revisions.length > 0 ||
        recordedRuns.length === 0
      ) {
        return liveInvestigation.data;
      }
    }
    if (recordedRuns.length > 0) {
      const expectedTests = Array.from(
        new Set([
          ...hole.safeguards.filter((s) => s.kind === 'test').map((s) => s.identifier),
          ...(hole.challenge?.versions.flatMap((v) => v.intendedTests) ?? []),
        ]),
      );
      return computeLocalInvestigation({
        holeId: hole.id,
        areaName: hole.areaName,
        faultVectorName: hole.faultVectorName,
        challengeRevision: hole.challenge?.revision ?? null,
        repairArtifactRef: hole.artifactRef,
        isDemo: hole.isDemo,
        revisions: recordedRuns.map((r) => ({
          id: r.id,
          commitSha: r.commitSha,
          recordedAt: r.recordedAt,
          // Never assume a passing corrected replay variant proves the ordinary build passed.
          normalBuildPassed: null,
          challengeResult: r.result === 'queued' ? 'unevaluated' : r.result,
          path: r.path,
          testsSelected: r.testsSelected,
          expectedTests,
          originalOutcome: r.perVersion.original.outcome,
          overcorrectionOutcome: r.perVersion.overcorrection.outcome,
          correctedOutcome: r.perVersion.corrected.outcome,
          explanation: r.reason,
          provenance: 'recorded',
        })),
      });
    }
    return liveInvestigation.data && liveInvestigation.data.holeId === hole.id
      ? liveInvestigation.data
      : null;
  })();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [confirmMsg, setConfirmMsg] = useState<string | null>(null);
  const [createdRepairKey, setCreatedRepairKey] = useState<string | null>(null);
  const [showPractice, setShowPractice] = useState(false);
  const [exerciseTab, setExerciseTab] = useState<'counterexample' | 'blind' | 'simulator'>(
    'counterexample',
  );
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  // Clear stale action messages and practice drawer whenever the selected hole changes.
  useEffect(() => {
    setBusy(false);
    setError(false);
    setConfirmMsg(null);
    setCreatedRepairKey(null);
    setShowPractice(false);
  }, [holeId]);

  // Focus the comparison/hole heading and bring it into view on entry.
  useEffect(() => {
    if (holeId && headingRef.current) {
      headingRef.current.focus();
      if (typeof headingRef.current.scrollIntoView === 'function') {
        headingRef.current.scrollIntoView({ block: 'start' });
      }
    }
  }, [holeId, section]);

  const confirm = async (action: string, payload: Record<string, string>, message: string) => {
    if (readOnlySample || busy) return;
    setBusy(true);
    setConfirmMsg(null);
    setError(false);
    try {
      await invokeResolver(action, payload);
      setConfirmMsg(message);
      detail.retry();
      liveInvestigation.retry();
      onEvidenceChange();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDrill = (drillId: string) =>
    confirm('confirmDrill', { drillId }, 'Drill confirmed and Demonstrated evidence recorded.');

  const handleOwnerConfirm = (label: 'patched' | 'observed') =>
    holeId &&
    confirm(
      'recordOwnerConfirmation',
      { holeId, label },
      'Owner confirmation recorded for ' + label + '.',
    );

  // Standalone challenge mode when opened directly ("Try a challenge" / no hole selected).
  if (!holeId) {
    return (
      <div>
        <div className="cc-toolbar" style={{ marginBottom: 12 }}>
          <div>
            <h2 className="cc-section-title" style={{ marginBottom: 2 }}>
              Interactive challenges
            </h2>
            <span className="cc-muted">
              Choose one short offline exercise. Nothing here changes your Jira project.
            </span>
          </div>
          <div className="cc-row" role="tablist" aria-label="Challenge mode">
            <button
              type="button"
              role="tab"
              aria-selected={exerciseTab === 'counterexample'}
              className={`cc-btn ${exerciseTab === 'counterexample' ? 'cc-btn-primary' : ''}`}
              onClick={() => setExerciseTab('counterexample')}
            >
              Counterexample discovery
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={exerciseTab === 'blind'}
              className={`cc-btn ${exerciseTab === 'blind' ? 'cc-btn-primary' : ''}`}
              onClick={() => setExerciseTab('blind')}
            >
              Blind challenge mode
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={exerciseTab === 'simulator'}
              className={`cc-btn ${exerciseTab === 'simulator' ? 'cc-btn-primary' : ''}`}
              onClick={() => setExerciseTab('simulator')}
            >
              Ledger simulator
            </button>
          </div>
        </div>

        {exerciseTab === 'counterexample' ? (
          <CounterexamplePlayground hideModeSwitcher />
        ) : exerciseTab === 'blind' ? (
          <BlindChallengePanel />
        ) : (
          <SampleExercise />
        )}
      </div>
    );
  }

  const activeDomain = sampleExerciseDomain ?? inferDomainForHole(hole);
  const investigationFailed =
    !readOnlySample && liveInvestigation.failed && recordedRuns.length === 0;
  const investigationLoading = !readOnlySample && liveInvestigation.loading && !resolvedInvestigation;

  return (
    <div>
      {/* Compact navigation header */}
      <div className="cc-toolbar" style={{ marginBottom: 12 }}>
        <div className="cc-row">
          <button type="button" className="cc-btn" onClick={onBack}>
            ← Back to map
          </button>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="cc-section-title"
            style={{ marginBottom: 0 }}
          >
            {hole
              ? `${hole.areaName ?? hole.layerName} / ${hole.faultVectorName ?? 'Protection gap'}`
              : 'Protection gap'}
          </h2>
        </div>
        {hole?.isDemo ? (
          <span className="cc-lozenge">
            {readOnlySample ? 'Read-only example' : 'Demo data'}
          </span>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="cc-banner cc-banner-danger">
          Could not confirm this evidence. Check your permissions and try again.
        </div>
      ) : null}
      {confirmMsg ? (
        <div role="status" className="cc-banner">
          {confirmMsg}
        </div>
      ) : null}

      {!readOnlySample && detail.loading ? (
        <p className="cc-muted" role="status">
          Loading protection gap details...
        </p>
      ) : null}

      {holeId && (!readOnlySample ? !detail.loading : true) && !hole ? (
        <RetryNotice retry={readOnlySample ? onBack : detail.retry}>
          {readOnlySample
            ? 'This example case ID does not match a known example scenario. Return to the map to select a case.'
            : 'This protection gap is unavailable. Check project permissions or return to the map.'}
        </RetryNotice>
      ) : null}

      {hole ? (
        <>
          {investigationLoading ? (
            <p role="status" className="cc-muted">
              Loading replay evidence...
            </p>
          ) : investigationFailed ? (
            <RetryNotice retry={liveInvestigation.retry}>
              Could not load replay evidence for this safeguard.
            </RetryNotice>
          ) : (
            <ProtectionLossInvestigationView
              hole={hole}
              investigation={resolvedInvestigation}
              recordedRuns={recordedRuns}
              readOnlySample={readOnlySample}
              section={section}
              linkedRepairKey={createdRepairKey}
              onRepairCreated={(issueKey, created) => {
                setCreatedRepairKey(issueKey);
                setConfirmMsg(
                  created
                    ? `Created Jira repair work item ${issueKey}.`
                    : `Linked repair work item ${issueKey} already exists.`,
                );
                detail.retry();
                liveInvestigation.retry();
                onEvidenceChange();
              }}
              onOpenRefundsException={onOpenRefundsException}
            />
          )}

          {/* Evidence milestones, claim card & challenge details collapsed neatly below the decision */}
          <details className="cc-panel cc-disclosure" open={section === 'detail'}>
            <summary className="cc-section-title" style={{ marginBottom: 0 }}>
              Safeguard milestones, challenge rules &amp; evidence ({hole.layerName})
            </summary>
            <div className="cc-disclosure-body" style={{ marginTop: 10 }}>
              <p style={{ marginTop: 0 }}>{hole.consequence}</p>
              <div className="cc-row" style={{ marginBottom: 10 }}>
                <span className={hole.patchedAt ? 'cc-lozenge cc-lozenge-info' : 'cc-lozenge'}>
                  Patched: {hole.patchedAt ? hole.patchedAt.slice(0, 10) : 'No'}
                </span>
                <span
                  className={hole.demonstratedAt ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge'}
                >
                  Demonstrated: {hole.demonstratedAt ? hole.demonstratedAt.slice(0, 10) : 'No'}
                </span>
                <span className={hole.observedAt ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge'}>
                  Observed: {hole.observedAt ? hole.observedAt.slice(0, 10) : 'No'}
                </span>
              </div>

              {readOnlySample ? (
                <div className="cc-banner" style={{ marginBottom: 10 }}>
                  <strong>Read-only example:</strong> Recording owner confirmations or confirming
                  live fire drills requires a connected Jira project and team permissions.
                </div>
              ) : (
                <div className="cc-row" style={{ marginBottom: 10 }}>
                  <button
                    type="button"
                    className="cc-btn"
                    disabled={busy || Boolean(hole.patchedAt)}
                    onClick={() => handleOwnerConfirm('patched')}
                  >
                    Owner-confirm Patched
                  </button>
                  <button
                    type="button"
                    className="cc-btn"
                    disabled={busy || Boolean(hole.observedAt)}
                    onClick={() => handleOwnerConfirm('observed')}
                  >
                    Owner-confirm Observed
                  </button>
                </div>
              )}

              {hole.claimCard ? <ProtectionClaimCardView card={hole.claimCard} /> : null}

              <details className="cc-disclosure" style={{ marginBottom: 10 }}>
                <summary>What Patched, Demonstrated, and Observed mean</summary>
                <div className="cc-disclosure-body">
                  <div>
                    <strong>Patched:</strong> A specific safeguard is in place (a test present and
                    passing in the normal build&apos;s test report, an approved guardrail served to
                    agents or present in repository review instructions, or an owner-confirmed
                    check).
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <strong>Demonstrated:</strong> A three-way fire drill or CI replay showed the
                    safeguard rejects both bad versions for the intended reasons and passes the
                    corrected version.
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <strong>Observed:</strong> A later, distinct problem was stopped in ordinary
                    work and traced to this safeguard (same test ID failed on a PR build, reviewer
                    cited the [CC-R&lt;n&gt;] tag, or owner confirmation).
                  </div>
                </div>
              </details>

              {hole.evidence.length > 0 ? (
                <ScrollTable label="Evidence by date and source">
                  <thead>
                    <tr>
                      <th>Label</th>
                      <th>Provenance</th>
                      <th>Reference</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hole.evidence.map((ev) => (
                      <tr key={ev.id}>
                        <td>{ev.label}</td>
                        <td>
                          {ev.provenance === 'ci_confirmed'
                            ? 'CI-confirmed'
                            : ev.provenance === 'attested'
                              ? 'Attested'
                              : ev.provenance}
                        </td>
                        <td className="cc-muted">{ev.ref ?? '—'}</td>
                        <td className="cc-muted">{ev.recordedAt.slice(0, 10)}</td>
                      </tr>
                    ))}
                  </tbody>
                </ScrollTable>
              ) : null}

              {hole.pendingDrills.length > 0 ? (
                <div style={{ marginBottom: 10 }}>
                  <h4 className="cc-section-title">Fire drill runs</h4>
                  {hole.pendingDrills.map((d) => (
                    <div key={d.id} className="cc-row" style={{ marginBottom: 6 }}>
                      <span className="cc-lozenge">Attested</span>
                      <span>
                        Outcome: <strong>{d.outcome ?? 'unknown'}</strong>
                      </span>
                      {d.confirmedBy ? (
                        <span className="cc-muted">Confirmed</span>
                      ) : !readOnlySample && d.outcome === 'demonstrated' ? (
                        <button
                          type="button"
                          className="cc-btn cc-btn-primary"
                          disabled={busy}
                          onClick={() => handleConfirmDrill(d.id)}
                        >
                          Confirm drill
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {hole.challenge ? (
                <div>
                  <h4 className="cc-section-title">
                    Challenge (revision {hole.challenge.revision} · {hole.challenge.status})
                  </h4>
                  <ScrollTable label="Challenge examples">
                    <thead>
                      <tr>
                        <th>Example</th>
                        <th>Operation sequence</th>
                        <th>Expected effects</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hole.challenge.examples.map((ex, idx) => (
                        <tr key={idx}>
                          <td>{ex.label}</td>
                          <td>
                            <code>{ex.sequence.join(', ')}</code>
                          </td>
                          <td>
                            <code>{ex.expected.join(', ')}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </ScrollTable>
                </div>
              ) : (
                <p className="cc-muted">No challenge recorded yet</p>
              )}
            </div>
          </details>

          {/* Deliberate domain-matched practice exercise (never mixes Payments into Inventory) */}
          <div className="cc-panel">
            <div className="cc-toolbar" style={{ marginBottom: showPractice ? 10 : 0 }}>
              <div>
                <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
                  Practice this scenario ({domainTitle(activeDomain)})
                </h3>
                <span className="cc-muted">
                  Try the matching built-in {domainTitle(activeDomain).toLowerCase()} model offline
                  without modifying any live safeguard or replay evidence.
                </span>
              </div>
              <button
                type="button"
                className="cc-btn"
                aria-expanded={showPractice}
                onClick={() => setShowPractice((v) => !v)}
              >
                {showPractice ? 'Hide practice exercise' : `Practice ${domainTitle(activeDomain)} scenario`}
              </button>
            </div>
            {showPractice ? (
              <CounterexamplePlayground
                key={`${hole.id}:${activeDomain}`}
                initialDomain={activeDomain}
                lockedDomain={activeDomain}
                hideModeSwitcher
              />
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

export function SampleExercise() {
  const [sequence, updateSequence] = useState(['A', 'A', 'B']);
  const exercise = runBuiltInSampleExercise({ sequence });
  const original = exercise.versions.find((v) => v.key === 'attempt')!;
  return (
    <div className="cc-panel">
      <div className="cc-toolbar">
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Three-way ledger simulator (Payments)
          </h3>
          <span className="cc-muted">
            $60 order with two $30 shipments (max 2 effects). Repeated letter = retry of the same
            operation.
          </span>
        </div>
        <span className="cc-lozenge cc-lozenge-info">{exercise.label}</span>
      </div>

      <div className="cc-row" style={{ marginBottom: 10 }}>
        <span className="cc-muted">Operation sequence:</span>
        {sequence.map((tok, idx) => (
          <span key={`${tok}-${idx}`} className="cc-token-chip">
            <span>{tok}</span>
            {sequence.length > 1 ? (
              <button
                type="button"
                className="cc-btn cc-token-remove"
                aria-label={`Remove token ${tok} at position ${idx + 1}`}
                onClick={() => updateSequence(sequence.filter((_, i) => i !== idx))}
              >
                ×
              </button>
            ) : null}
          </span>
        ))}
      </div>

      <div className="cc-row" style={{ marginBottom: 12 }}>
        <span className="cc-muted">
          Append token ({sequence.length} of {MAX_OPERATIONS}):
        </span>
        {TOKEN_CHOICES.map((tok) => (
          <button
            key={tok}
            type="button"
            className="cc-btn"
            disabled={sequence.length >= MAX_OPERATIONS}
            onClick={() => updateSequence([...sequence, tok])}
          >
            + {tok}
          </button>
        ))}
        <button type="button" className="cc-btn" onClick={() => updateSequence(['A', 'A', 'B'])}>
          Reset A, A, B
        </button>
        <button type="button" className="cc-btn" onClick={() => updateSequence(['A', 'A', 'A'])}>
          Try A, A, A
        </button>
      </div>

      <div
        role="status"
        className={exercise.sameTotalDifferentLedger ? 'cc-banner cc-banner-warning' : 'cc-banner'}
      >
        {exercise.sameTotalDifferentLedger ? (
          <>
            <strong>Same ${original.totalDollars} total, different ledger.</strong> Original applied{' '}
            <code>{original.effects.join(', ')}</code>.
          </>
        ) : null}{' '}
        Expected effects <code>{exercise.expectedEffects.join(', ')}</code>.
      </div>

      <ScrollTable label="Effects for each version">
        <thead>
          <tr>
            <th>Version</th>
            <th>Effects applied</th>
            <th>Expected</th>
            <th>Total</th>
            <th>Result</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          {exercise.versions.map((v) => (
            <tr key={v.key}>
              <td>
                <strong>{v.label}</strong>
              </td>
              <td>
                <code>
                  {v.effects.map((effect, index) => (
                    <React.Fragment key={index}>
                      {index > 0 ? ', ' : null}
                      {effect !== v.expectedEffects[index] ? <mark>{effect}</mark> : effect}
                    </React.Fragment>
                  ))}
                </code>
              </td>
              <td>
                <code>{v.expectedEffects.join(', ')}</code>
              </td>
              <td>${v.totalDollars}</td>
              <td>
                <span
                  className={
                    v.pass ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge cc-lozenge-danger'
                  }
                >
                  {v.pass ? 'Pass' : 'Fail'}
                </span>
              </td>
              <td className="cc-muted">{v.note}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </div>
  );
}
