import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CrossTeamVerificationMatrix,
  DecisionDriftEvent,
  DependencyIntelligenceResponse,
  VerificationOutcome,
} from '@close-call/contracts';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';

interface Props {
  projectId: string;
  readOnlySample?: boolean;
  sampleData?: {
    deps: DependencyIntelligenceResponse;
    matrix: CrossTeamVerificationMatrix | null;
    drift: DecisionDriftEvent[];
  } | null;
}

function outcomeClass(outcome: VerificationOutcome): string {
  if (outcome === 'passed') return 'cc-lozenge cc-lozenge-success';
  if (outcome === 'failed') return 'cc-lozenge cc-lozenge-danger';
  if (outcome === 'inconclusive') return 'cc-lozenge cc-lozenge-warning';
  return 'cc-lozenge';
}

export function IntelligenceView({ projectId, readOnlySample = false, sampleData = null }: Props) {
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [verExampleIdx, setVerExampleIdx] = useState(0);
  // Deliberate choice required: start unset ("Choose outcome") and team-only (never pre-approved).
  const [verOutcome, setVerOutcome] = useState<VerificationOutcome | ''>('');
  const [verShare, setVerShare] = useState(false);

  const loadDeps = useCallback(
    () => invokeResolver<DependencyIntelligenceResponse>('getDependencyIntelligence', { projectId }),
    [projectId],
  );
  const loadMatrix = useCallback(
    () =>
      invokeResolver<CrossTeamVerificationMatrix | null>('getCrossTeamVerificationMatrix', {
        projectId,
      }),
    [projectId],
  );
  const loadDrift = useCallback(
    () => invokeResolver<DecisionDriftEvent[]>('getDecisionDriftEvents', { projectId }),
    [projectId],
  );

  const depsReq = useRequest(!readOnlySample ? loadDeps : null);
  const matrixReq = useRequest(!readOnlySample ? loadMatrix : null);
  const driftReq = useRequest(!readOnlySample ? loadDrift : null);

  const deps = readOnlySample
    ? { loading: false, failed: false, data: sampleData?.deps ?? null, retry: () => undefined }
    : depsReq;
  const matrix = readOnlySample
    ? { loading: false, failed: false, data: sampleData?.matrix ?? null, retry: () => undefined }
    : matrixReq;
  const drift = readOnlySample
    ? { loading: false, failed: false, data: sampleData?.drift ?? null, retry: () => undefined }
    : driftReq;

  const challengeKey = matrix.data
    ? `${matrix.data.challengeId}:${matrix.data.challengeRevision}`
    : '';
  const prevChallengeKeyRef = useRef<string>('');

  // Clear banners when switching project or sample mode.
  useEffect(() => {
    setVerExampleIdx(0);
    setVerOutcome('');
    setVerShare(false);
    setStatusMsg(null);
    setErrMsg(null);
    prevChallengeKeyRef.current = '';
  }, [projectId, readOnlySample]);

  // Reset outcome & sharing consent when challenge or revision genuinely changes (never on loading flash).
  useEffect(() => {
    if (!challengeKey) return;
    if (prevChallengeKeyRef.current && prevChallengeKeyRef.current !== challengeKey) {
      setVerExampleIdx(0);
      setVerOutcome('');
      setVerShare(false);
    }
    prevChallengeKeyRef.current = challengeKey;
  }, [challengeKey]);

  const handleExampleChange = (nextIdx: number) => {
    setVerExampleIdx(nextIdx);
    // Reset outcome & cross-team sharing consent whenever switching cases.
    setVerOutcome('');
    setVerShare(false);
    setErrMsg(null);
  };

  const refreshAll = () => {
    if (readOnlySample) return;
    depsReq.retry();
    matrixReq.retry();
    driftReq.retry();
  };

  const handleRecordVerification = async () => {
    if (readOnlySample || !matrix.data || submittingRef.current) return;
    if (!verOutcome) {
      setErrMsg('Choose an outcome (Passed, Failed, or Inconclusive) before saving.');
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const saved = await invokeResolver<{ id?: string; sharedApproved?: boolean }>(
        'recordTeamVerification',
        {
          challengeId: matrix.data.challengeId,
          projectId,
          exampleIndex: verExampleIdx,
          outcome: verOutcome,
          provenance: 'attested',
          sharedApproved: verShare,
        },
      );
      const actuallyShared = saved?.sharedApproved ?? verShare;
      setStatusMsg(
        actuallyShared
          ? `Saved ${verOutcome} outcome with de-identified cross-team sharing enabled.`
          : `Saved ${verOutcome} outcome for ${projectId} only (not shared with other teams).`,
      );
      // Reset deliberate choice & consent after successful save.
      setVerOutcome('');
      setVerShare(false);
      matrix.retry();
    } catch {
      // Keep the user's selected outcome and sharing choice intact so they can retry cleanly.
      setErrMsg('Could not save team verification. Your selections were kept — check team permissions and try again.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const handleReviewDrift = async (
    driftId: string,
    action: 'confirm_editorial' | 'approve_revision',
  ) => {
    if (readOnlySample || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const res = await invokeResolver<{
        status: string;
        newChallengeRevision: number | null;
        revalidationQueued?: boolean;
      }>('reviewDecisionDrift', { driftId, action });
      if (action === 'confirm_editorial') {
        setStatusMsg('Confirmed editorial edit. Existing verification evidence remains intact.');
      } else if (res.revalidationQueued === true) {
        setStatusMsg(
          `Approved revised behavioral challenge${res.newChallengeRevision ? ` (revision ${res.newChallengeRevision})` : ''} and queued revalidation.`,
        );
      } else {
        setStatusMsg(
          `Revalidation needed — approved revised behavioral challenge${res.newChallengeRevision ? ` (revision ${res.newChallengeRevision})` : ''}. Safeguards are marked for recheck until the next replay passes.`,
        );
      }
      drift.retry();
      matrix.retry();
    } catch {
      setErrMsg('Could not complete drift review. Check page and team permissions.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="cc-toolbar">
        <div>
          <h2 className="cc-section-title" style={{ marginBottom: 2 }}>
            Changes at risk &amp; team verification — {projectId}
          </h2>
          <span className="cc-muted">
            Affected open work, cross-team verification matrix, and Confluence policy drift.
          </span>
        </div>
        {!readOnlySample ? (
          <button type="button" className="cc-btn" disabled={busy} onClick={refreshAll}>
            Refresh
          </button>
        ) : (
          <span className="cc-lozenge cc-lozenge-info">Read-only example</span>
        )}
      </div>

      {errMsg ? (
        <div role="alert" className="cc-banner cc-banner-danger">
          {errMsg}
        </div>
      ) : null}
      {statusMsg ? (
        <div role="status" className="cc-banner">
          {statusMsg}
        </div>
      ) : null}

      {/* Open work depending on degraded safeguards */}
      <section className="cc-panel" aria-label="Changes at risk">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Which changes in review depend on a safeguard that stopped working?
            </h3>
            <span className="cc-muted">
              Separates direct Teamwork Graph links from Jira area/clue fallbacks. Permissions are
              checked at view time.
            </span>
          </div>
          {deps.data ? (
            <span
              className={
                deps.data.graphAvailable ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge cc-lozenge-warning'
              }
            >
              {deps.data.graphAvailable ? 'Teamwork Graph active' : 'Using Jira fallback'}
            </span>
          ) : null}
        </div>

        {deps.loading ? (
          <p role="status" className="cc-muted">
            Checking open work at risk...
          </p>
        ) : deps.failed ? (
          <RetryNotice retry={deps.retry}>Could not load dependency intelligence.</RetryNotice>
        ) : deps.data ? (
          <>
            {deps.data.graphFallbackNotice ? (
              <div className="cc-banner cc-banner-warning">{deps.data.graphFallbackNotice}</div>
            ) : null}
            {deps.data.restrictedCount > 0 ? (
              <div className="cc-banner">
                {deps.data.restrictedCount} restricted record(s) excluded from this view.
              </div>
            ) : null}

            {deps.data.openWorkAtRisk.length > 0 ? (
              <ScrollTable label="Open work items depending on degraded or unverified safeguards">
                <thead>
                  <tr>
                    <th>Open work item</th>
                    <th>Area</th>
                    <th>Safeguard status</th>
                    <th>Source</th>
                    <th>Why it matters &amp; next step</th>
                  </tr>
                </thead>
                <tbody>
                  {deps.data.openWorkAtRisk.map((item) => (
                    <tr key={`${item.projectId}:${item.issueKey}`}>
                      <td>
                        <strong>{item.issueKey}</strong>
                        <div className="cc-muted">{item.summary}</div>
                      </td>
                      <td>{item.areaName}</td>
                      <td>
                        <span
                          className={
                            item.safeguardStatus === 'protection_lost'
                              ? 'cc-lozenge cc-lozenge-danger'
                              : item.safeguardStatus === 'needs_recheck'
                                ? 'cc-lozenge cc-lozenge-warning'
                                : 'cc-lozenge'
                          }
                        >
                          {item.safeguardStatus.replaceAll('_', ' ')}
                        </span>
                      </td>
                      <td>
                        <span className="cc-lozenge">
                          {item.directness === 'direct_graph'
                            ? 'Direct Graph'
                            : item.directness === 'subscription'
                              ? 'Subscription'
                              : 'Area/clue fallback'}
                        </span>
                      </td>
                      <td>
                        <div>{item.whyItMatters}</div>
                        <div className="cc-muted">Next: {item.recommendedNextAction}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </ScrollTable>
            ) : (
              <p className="cc-muted">
                No open Jira work items currently match a degraded safeguard in this project scope.
              </p>
            )}

            {deps.data.edges.length > 0 ? (
              <details className="cc-disclosure">
                <summary>Supporting dependency links ({deps.data.edges.length})</summary>
                <div className="cc-disclosure-body">
                  <ScrollTable label="Dependency relationships">
                    <thead>
                      <tr>
                        <th>Relationship</th>
                        <th>Source</th>
                        <th>Why it matters</th>
                        <th>Next step</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deps.data.edges.slice(0, 12).map((edge, idx) => {
                        const fromNode = deps.data!.nodes.find((n) => n.id === edge.fromId);
                        const toNode = deps.data!.nodes.find((n) => n.id === edge.toId);
                        return (
                          <tr key={idx}>
                            <td>
                              <strong>{fromNode?.label ?? edge.fromId}</strong>
                              <div className="cc-muted">→ {toNode?.label ?? edge.toId}</div>
                            </td>
                            <td>
                              <span className="cc-lozenge">
                                {edge.directness === 'direct_graph'
                                  ? 'Direct Graph'
                                  : edge.directness === 'subscription'
                                    ? 'Subscription'
                                    : 'Area/clue fallback'}
                              </span>
                            </td>
                            <td>{edge.whyItMatters}</td>
                            <td className="cc-muted">{edge.recommendedNextAction}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </ScrollTable>
                </div>
              </details>
            ) : null}
          </>
        ) : null}
      </section>

      {/* Cross-team verification matrix with deliberate outcome & opt-in sharing consent */}
      <section className="cc-panel" aria-label="Cross-team verification matrix">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Cross-team verification matrix
            </h3>
            <span className="cc-muted">
              Each team verifies shared behavioral cases in its own CI. Results stay team-only
              unless you explicitly approve de-identified sharing.
            </span>
          </div>
          {matrix.data ? (
            <div className="cc-row">
              <span className="cc-lozenge cc-lozenge-info">
                Rule revision {matrix.data.challengeRevision}
              </span>
              {matrix.data.isDemo ? (
                <span className="cc-lozenge">
                  {readOnlySample ? 'Read-only example' : 'Demo data'}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {matrix.loading ? (
          <p role="status" className="cc-muted">
            Loading cross-team verification matrix...
          </p>
        ) : matrix.failed ? (
          <RetryNotice retry={matrix.retry}>Could not load verification matrix.</RetryNotice>
        ) : matrix.data && matrix.data.rows.length > 0 ? (
          <>
            <ScrollTable label="Approved behavioral cases verified across teams">
              <thead>
                <tr>
                  <th>Approved behavior</th>
                  {matrix.data.teams.map((t) => (
                    <th key={t.projectId}>{t.teamLabel}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.data.rows.map((row) => (
                  <tr key={row.exampleIndex}>
                    <td>
                      <strong>{row.exampleLabel}</strong>
                      <div className="cc-muted">
                        <code>{row.sequence.join(', ')}</code> →{' '}
                        <code>{row.expected.join(', ')}</code>
                      </div>
                    </td>
                    {row.cells.map((cell) => (
                      <td key={cell.projectId}>
                        <span className={outcomeClass(cell.outcome)}>{cell.outcome}</span>
                        <div className="cc-muted">
                          rev {cell.challengeRevision} · {cell.provenance.replaceAll('_', ' ')}
                          {cell.viewerCanInspectDetails && cell.commitSha
                            ? ` · ${cell.commitSha}`
                            : ''}
                          {' · '}
                          {cell.sharedApproved ? 'Shared (de-identified)' : 'Team-only'}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </ScrollTable>

            {readOnlySample ? (
              <div className="cc-banner" style={{ marginTop: 8 }}>
                <strong>Read-only example:</strong> Recording new team verification rows requires a
                connected Jira project and team permissions.
              </div>
            ) : (
              <fieldset className="cc-fieldset" style={{ marginTop: 10 }} disabled={busy}>
                <legend className="cc-muted">
                  Record verification for {projectId} (rule revision {matrix.data.challengeRevision})
                </legend>
                <div className="cc-row" style={{ marginBottom: 8 }}>
                  <label htmlFor="cc-tv-ex" className="cc-muted">
                    Case:
                  </label>
                  <select
                    id="cc-tv-ex"
                    className="cc-select"
                    value={verExampleIdx}
                    onChange={(e) => handleExampleChange(Number(e.target.value))}
                  >
                    {matrix.data.rows.map((r) => (
                      <option key={r.exampleIndex} value={r.exampleIndex}>
                        {r.exampleLabel}
                      </option>
                    ))}
                  </select>

                  <label htmlFor="cc-tv-outcome" className="cc-muted">
                    Outcome:
                  </label>
                  <select
                    id="cc-tv-outcome"
                    aria-label="Verification outcome"
                    className="cc-select"
                    value={verOutcome}
                    onChange={(e) => setVerOutcome(e.target.value as VerificationOutcome | '')}
                  >
                    <option value="">Choose outcome…</option>
                    <option value="passed">Passed</option>
                    <option value="failed">Failed</option>
                    <option value="inconclusive">Inconclusive</option>
                  </select>
                </div>

                <div style={{ marginBottom: 8 }}>
                  <label className="cc-checkbox-row">
                    <input
                      type="checkbox"
                      checked={verShare}
                      onChange={(e) => setVerShare(e.target.checked)}
                    />
                    <span>Share de-identified outcome with linked teams (optional)</span>
                  </label>
                  <p className="cc-muted" style={{ margin: '4px 0 0' }}>
                    {verShare
                      ? `What leaves ${projectId}: only the outcome (${verOutcome || 'chosen status'}) and rule revision ${matrix.data.challengeRevision}, visible to teams sharing this challenge. Commit SHAs, source paths, and private pages never leave your team.`
                      : `Visibility: team-only inside ${projectId}. Nothing leaves your team unless you check the box above.`}
                  </p>
                </div>

                <div className="cc-row">
                  <button
                    type="button"
                    className="cc-btn cc-btn-primary"
                    disabled={busy || !verOutcome}
                    onClick={() => void handleRecordVerification()}
                  >
                    {busy
                      ? 'Saving...'
                      : verShare
                        ? 'Save & share de-identified outcome'
                        : 'Save for my team only'}
                  </button>
                  {!verOutcome ? (
                    <span className="cc-muted">Choose an outcome to enable saving.</span>
                  ) : null}
                </div>
              </fieldset>
            )}
          </>
        ) : (
          <p className="cc-muted">No shared active behavioral challenge found for this project yet.</p>
        )}
      </section>

      {/* Confluence decision drift detection */}
      <section className="cc-panel" aria-label="Confluence decision drift">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Confluence policy drift
            </h3>
            <span className="cc-muted">
              Detects when edited Confluence decision pages may make existing safeguards obsolete.
              Editorial edits keep evidence intact; substantive changes create a new challenge
              revision and mark safeguards as needing revalidation.
            </span>
          </div>
        </div>

        {drift.loading ? (
          <p role="status" className="cc-muted">
            Checking Confluence policy drift...
          </p>
        ) : drift.failed ? (
          <RetryNotice retry={drift.retry}>Could not load decision drift events.</RetryNotice>
        ) : drift.data && drift.data.length > 0 ? (
          drift.data.map((ev) => (
            <div key={ev.id} className="cc-banner">
              <div className="cc-row" style={{ marginBottom: 4 }}>
                <strong>{ev.pageTitle ?? ev.sourceRef}</strong>
                {ev.pageVersion ? <span className="cc-lozenge">v{ev.pageVersion}</span> : null}
                <span
                  className={
                    ev.classification === 'substantive'
                      ? 'cc-lozenge cc-lozenge-warning'
                      : 'cc-lozenge'
                  }
                >
                  {ev.classification.replaceAll('_', ' ')}
                </span>
                <span className="cc-lozenge">
                  {ev.status === 'revision_approved'
                    ? 'Revalidation needed'
                    : ev.status.replaceAll('_', ' ')}
                </span>
              </div>
              <p style={{ margin: '4px 0 8px' }}>{ev.proposedSummary}</p>
              {ev.status === 'pending_review' ? (
                readOnlySample ? (
                  <p className="cc-muted">
                    Read-only example: reviewing Confluence policy drift requires a live Confluence
                    page and team permissions.
                  </p>
                ) : (
                  <div className="cc-row">
                    <button
                      type="button"
                      className="cc-btn"
                      disabled={busy}
                      onClick={() => void handleReviewDrift(ev.id, 'confirm_editorial')}
                    >
                      Editorial / spelling only (keep evidence)
                    </button>
                    <button
                      type="button"
                      className="cc-btn cc-btn-primary"
                      disabled={busy}
                      onClick={() => void handleReviewDrift(ev.id, 'approve_revision')}
                    >
                      Approve revised challenge (revalidation needed)
                    </button>
                  </div>
                )
              ) : null}
            </div>
          ))
        ) : (
          <p className="cc-muted">
            No pending Confluence policy drift events for accessible cited pages.
          </p>
        )}
      </section>
    </div>
  );
}
