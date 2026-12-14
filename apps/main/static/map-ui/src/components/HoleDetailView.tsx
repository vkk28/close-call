import React, { useCallback, useState } from 'react';
import { router } from '@forge/bridge';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';
import type { HoleDetail, RecordedRunsResponse } from '@close-call/contracts';
import { runBuiltInSampleExercise } from '@close-call/core/sample-exercise';
import { CounterexamplePlayground } from './CounterexamplePlayground.js';
import { ProtectionClaimCardView } from './ProtectionClaimCardView.js';
import { ProtectionLossInvestigationView } from './ProtectionLossInvestigationView.js';

export type HoleSection = 'detail' | 'compare' | 'repair' | 'replay';

interface Props {
  holeId: string | null;
  section: HoleSection;
  onBack: () => void;
  onEvidenceChange: () => void;
  readOnlySample?: boolean;
  sampleHole?: HoleDetail | null;
  sampleRuns?: RecordedRunsResponse | null;
}

const TOKEN_CHOICES = ['A', 'B', 'C'] as const;
const MAX_OPERATIONS = 12;

function CurrentProtection({ hole, section }: { hole: HoleDetail; section: HoleSection }) {
  const [linkFailed, setLinkFailed] = useState(false);
  const repairRef = hole.artifactRef;
  const showRepair = section === 'repair';
  const showReplay = section === 'replay';
  return (
    <section className="cc-panel">
      <h2 className="cc-section-title">
        {showRepair
          ? 'Repair the safeguard'
          : showReplay
            ? 'Replay after repair'
            : section === 'compare'
              ? 'Compare runs'
              : 'Current protection'}
      </h2>
      {showRepair ? (
        <div className="cc-banner">
          <p>
            Check the normal build for missing tests, changed test discovery or weakened assertions.
          </p>
          {hole.isDemo ? (
            <p>
              Sample repair {repairRef}. Restore <code>test_operations.py</code> in the demo
              repository and check that the normal run selects all four tests.
            </p>
          ) : repairRef && /^(?:[A-Z][A-Z0-9_]*-)?[0-9]+$/.test(repairRef) ? (
            <button
              type="button"
              className="cc-btn"
              onClick={() =>
                void router.open('/browse/' + repairRef).catch(() => setLinkFailed(true))
              }
            >
              Open linked work item {repairRef}
            </button>
          ) : (
            <p>No Jira repair work item linked.</p>
          )}
          {linkFailed ? <p role="alert">Could not open the work item. Check Jira access.</p> : null}
        </div>
      ) : null}
      {showReplay ? (
        <div className="cc-banner">
          {hole.isDemo ? (
            <p>
              Compare the moved and restored stages in replay history. These are saved results.
              Opening this view does not run CI or change protection.
            </p>
          ) : hole.challenge?.status === 'active' ? (
            <p>
              Run the configured <code>close-call-replay</code> pipeline on the repaired revision
              for challenge <code>{hole.challenge.id}</code>. Refresh the map after it finishes.
            </p>
          ) : (
            <p>An active challenge is required for a replay.</p>
          )}
          A passing normal run must reject both bad versions for the intended reasons and accept the
          corrected version. Running a test directly cannot clear this warning.
        </div>
      ) : null}
      {hole.safeguards.length === 0 ? (
        <p className="cc-muted">No safeguard registered yet.</p>
      ) : null}
      {hole.safeguards.map((guard) => (
        <div key={guard.id}>
          <div className="cc-row">
            <span
              className={
                'cc-lozenge' + (guard.status === 'protection_lost' ? ' cc-lozenge-danger' : '')
              }
            >
              {guard.status.replaceAll('_', ' ')}
            </span>
            <code>{guard.identifier}</code>
            <span className="cc-muted">
              Last checked {guard.lastCheckedAt?.slice(0, 10) ?? '—'}
            </span>
          </div>
          <p>{guard.reason}</p>
          {guard.selectionDiff ? (
            <dl className="cc-selection">
              <dt>Selected in normal run</dt>
              <dd>
                <code>{guard.selectionDiff.selected.join(', ') || 'None'}</code>
              </dd>
              <dt>Missing from normal run</dt>
              <dd>
                <code>{guard.selectionDiff.missing.join(', ') || 'None'}</code>
              </dd>
            </dl>
          ) : null}
        </div>
      ))}
    </section>
  );
}

export function HoleDetailView({
  holeId,
  section,
  onBack,
  onEvidenceChange,
  readOnlySample = false,
  sampleHole = null,
  sampleRuns = null,
}: Props) {
  const loadHole = useCallback(
    () => invokeResolver<HoleDetail | null>('getHole', { holeId }),
    [holeId],
  );
  const detail = useRequest(!readOnlySample && holeId ? loadHole : null);
  const hole = readOnlySample ? sampleHole : detail.data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [confirmMsg, setConfirmMsg] = useState<string | null>(null);

  const confirm = async (action: string, payload: Record<string, string>, message: string) => {
    if (readOnlySample || busy) return;
    setBusy(true);
    setConfirmMsg(null);
    setError(false);
    try {
      await invokeResolver(action, payload);
      setConfirmMsg(message);
      detail.retry();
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

  return (
    <div>
      <div className="cc-toolbar">
        <button type="button" className="cc-btn" onClick={onBack}>
          Back to defense map
        </button>
        {hole?.isDemo ? (
          <span className="cc-lozenge">{readOnlySample ? 'Read-only sample' : 'Demo data'}</span>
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
      {detail.loading ? (
        <p className="cc-muted" role="status">
          Loading hole detail...
        </p>
      ) : null}
      {holeId && !detail.loading && !hole ? (
        <RetryNotice retry={detail.retry}>
          This hole is unavailable. Check access or return to the map.
        </RetryNotice>
      ) : null}
      {hole ? <CurrentProtection hole={hole} section={section} /> : null}
      {hole?.claimCard ? <ProtectionClaimCardView card={hole.claimCard} /> : null}
      {hole && (section === 'compare' || section === 'replay') ? (
        <ReplayHistory
          hole={hole}
          onRepairCreated={onEvidenceChange}
          readOnlySample={readOnlySample}
          sampleRuns={sampleRuns}
        />
      ) : null}
      {hole ? (
        <div className="cc-panel">
          <h3 className="cc-section-title">
            Hole: {hole.layerName} — {hole.faultVectorName ?? 'Defense gap'}
          </h3>
          <p>{hole.consequence}</p>
          <div className="cc-row" style={{ marginBottom: 10 }}>
            <span className={hole.patchedAt ? 'cc-lozenge cc-lozenge-info' : 'cc-lozenge'}>
              Patched: {hole.patchedAt ? hole.patchedAt.slice(0, 10) : 'No'}
            </span>
            <span className={hole.demonstratedAt ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge'}>
              Demonstrated: {hole.demonstratedAt ? hole.demonstratedAt.slice(0, 10) : 'No'}
            </span>
            <span className={hole.observedAt ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge'}>
              Observed: {hole.observedAt ? hole.observedAt.slice(0, 10) : 'No'}
            </span>
          </div>

          {readOnlySample ? (
            <div className="cc-banner" style={{ marginBottom: 12 }}>
              <strong>Read-only example:</strong> Recording owner confirmations or confirming live
              fire drills requires a connected Jira project and team permissions.
            </div>
          ) : (
            <div className="cc-row" style={{ marginBottom: 12 }}>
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

          {/* Evidence label definitions (docs/ui/copy.md) */}
          <div className="cc-banner" style={{ marginBottom: 12 }}>
            <div>
              <strong>Patched:</strong> A specific safeguard is in place (a test present and passing
              in the normal build&apos;s test report, an approved guardrail served to agents or
              present in repository review instructions, or an owner-confirmed check).
            </div>
            <div>
              <strong>Demonstrated:</strong> A three-way fire drill or CI replay showed the
              safeguard rejects both bad versions for the intended reasons and passes the corrected
              version.
            </div>
            <div>
              <strong>Observed:</strong> A later, distinct problem was stopped in ordinary work and
              traced to this safeguard (same test ID failed on a PR build, reviewer cited the
              [CC-R&lt;n&gt;] tag, or owner confirmation).
            </div>
          </div>

          {/* Evidence table */}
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

          {/* Pending attested fire drills */}
          {hole.pendingDrills.length > 0 ? (
            <div style={{ marginBottom: 12 }}>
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

          {/* Challenge */}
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
      ) : !detail.loading && !holeId ? (
        <div className="cc-panel">
          <p className="cc-muted">
            Select a hole from the Defense map to inspect its evidence and safeguards, or try the
            built-in sample exercise below.
          </p>
        </div>
      ) : null}

      <SampleExercise />
      <CounterexamplePlayground />
      {hole && section !== 'compare' && section !== 'replay' ? (
        <ReplayHistory
          hole={hole}
          onRepairCreated={onEvidenceChange}
          readOnlySample={readOnlySample}
          sampleRuns={sampleRuns}
        />
      ) : null}
    </div>
  );
}

function SampleExercise() {
  const [sequence, updateSequence] = useState(['A', 'A', 'B']);
  // The bundled model is deterministic. Keep every edit local so a slow
  // resolver can never overwrite the expected ledger for a newer sequence.
  const exercise = runBuiltInSampleExercise({ sequence });
  const original = exercise.versions.find((v) => v.key === 'attempt')!;
  return (
    <div className="cc-panel">
      <div className="cc-toolbar">
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Three-way fire drill exercise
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
            {tok}
            {sequence.length > 1 ? (
              <button
                type="button"
                className="cc-btn"
                style={{ padding: '0 4px', fontSize: 11 }}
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

function ReplayHistory({
  hole,
  onRepairCreated,
  readOnlySample = false,
  sampleRuns = null,
}: {
  hole: HoleDetail;
  onRepairCreated?: () => void;
  readOnlySample?: boolean;
  sampleRuns?: RecordedRunsResponse | null;
}) {
  const holeId = hole.id;
  const loadRuns = useCallback(
    () => invokeResolver<RecordedRunsResponse>('getRecordedRuns', { holeId }),
    [holeId],
  );
  const history = useRequest(!readOnlySample ? loadRuns : null);
  if (!readOnlySample && history.loading) return <p role="status">Loading recorded runs...</p>;
  if (!readOnlySample && history.failed) {
    return <RetryNotice retry={history.retry}>Could not load replay history.</RetryNotice>;
  }
  const runs = (readOnlySample ? sampleRuns?.runs : history.data?.runs) ?? [];
  if (!runs.length) return <p className="cc-muted">No recorded runs for this challenge.</p>;
  const moved = runs.find((run) => run.stage === 'moved');
  const direct = runs.find((run) => run.stage === 'direct');
  const weakened = runs.find((run) => run.stage === 'weakened');
  const restored = runs.find((run) => run.stage === 'restored');
  const selectionGap =
    moved?.result === 'miss' &&
    moved.perVersion.original.outcome === 'pass' &&
    direct?.result === 'pass' &&
    direct.commitSha === moved.commitSha &&
    direct.perVersion.original.outcome === 'fail';
  return (
    <>
      <ProtectionLossInvestigationView
        hole={hole}
        runs={runs}
        readOnlySample={readOnlySample}
        onRepairCreated={onRepairCreated}
      />
      <div className="cc-panel">
        <div className="cc-toolbar">
          <h3 className="cc-section-title" style={{ marginBottom: 0 }}>
            Replay history
          </h3>
          <span className="cc-lozenge">Recorded run</span>
        </div>
        {selectionGap && (
          <div className="cc-banner">
            <strong>The normal build missed the defect.</strong> Running the file directly on the
            same commit caught it.
            {restored?.result === 'pass' &&
              restored.path === 'normal' &&
              ' The recorded repair restored test discovery. This sample map stays at the earlier miss.'}
          </div>
        )}
        {weakened && weakened.result === 'miss' ? (
          <div className="cc-banner cc-banner-danger">
            <strong>Weakened assertion case:</strong> Every test passed. Every test ran (
            {weakened.testsSelected.length} selected). Yet the original duplicate-payment defect
            survived undetected because only the total amount was checked.
          </div>
        ) : null}
        <p className="cc-muted">
          A passing replay rejects both flawed versions and accepts the corrected version. Restoring
          a safeguard clears protection lost (Demonstrated) without granting Observed credit, which
          is reserved for a later, distinct change caught in ordinary work. Expand a test count to
          see the exact selection.
        </p>
        <ScrollTable label="Recorded replay results">
          <thead>
            <tr>
              <th scope="col">Stage &amp; path</th>
              <th scope="col">Replay</th>
              <th scope="col">Tests selected</th>
              <th scope="col">Original</th>
              <th scope="col">Broad fix</th>
              <th scope="col">Corrected</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  {r.stage === 'direct'
                    ? 'Direct file'
                    : r.stage === 'moved'
                      ? 'After move'
                      : r.stage === 'weakened'
                        ? 'Weakened assertion'
                        : r.stage === 'restored'
                          ? 'After repair'
                          : 'Before move'}{' '}
                  · {r.path}
                  <div className="cc-muted">
                    {r.recordedAt.slice(0, 16).replace('T', ' ')} UTC · <code>{r.commitSha}</code>
                  </div>
                </th>
                <td>
                  <span
                    className={
                      r.result === 'pass'
                        ? 'cc-lozenge cc-lozenge-success'
                        : 'cc-lozenge cc-lozenge-danger'
                    }
                  >
                    {r.result}
                  </span>
                  <div className="cc-muted">{r.reason}</div>
                </td>
                <td>
                  <details className="cc-selected-tests">
                    <summary>
                      {r.testsSelected.length} {r.testsSelected.length === 1 ? 'test' : 'tests'}
                    </summary>
                    {r.testsSelected.map((test) => (
                      <div key={test}>
                        <code>{test}</code>
                      </div>
                    ))}
                  </details>
                </td>
                {(['original', 'overcorrection', 'corrected'] as const).map((version) => (
                  <td key={version}>
                    <code>{r.perVersion[version].outcome.toUpperCase()}</code>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      </div>
    </>
  );
}
