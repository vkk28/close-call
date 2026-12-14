import React, { useCallback, useState } from 'react';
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
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [verExampleIdx, setVerExampleIdx] = useState(0);
  const [verOutcome, setVerOutcome] = useState<VerificationOutcome>('passed');
  const [verShare, setVerShare] = useState(true);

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

  const refreshAll = () => {
    if (readOnlySample) return;
    depsReq.retry();
    matrixReq.retry();
    driftReq.retry();
  };

  const handleRecordVerification = async () => {
    if (readOnlySample || !matrix.data || busy) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      await invokeResolver('recordTeamVerification', {
        challengeId: matrix.data.challengeId,
        projectId,
        exampleIndex: verExampleIdx,
        outcome: verOutcome,
        provenance: 'attested',
        sharedApproved: verShare,
      });
      setStatusMsg(
        verShare
          ? 'Verification outcome recorded and approved for deidentified cross-team sharing.'
          : 'Verification outcome recorded locally for this team only.',
      );
      matrix.retry();
    } catch {
      setErrMsg('Could not record team verification. Check team permissions and try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewDrift = async (
    driftId: string,
    action: 'confirm_editorial' | 'approve_revision',
  ) => {
    if (readOnlySample || busy) return;
    setBusy(true);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const res = await invokeResolver<{ status: string; newChallengeRevision: number | null }>(
        'reviewDecisionDrift',
        { driftId, action },
      );
      setStatusMsg(
        action === 'confirm_editorial'
          ? 'Confirmed editorial edit. Existing verification evidence remains intact.'
          : `Approved revised behavioral challenge${res.newChallengeRevision ? ` (revision ${res.newChallengeRevision})` : ''} and queued revalidation.`,
      );
      drift.retry();
      matrix.retry();
    } catch {
      setErrMsg('Could not complete drift review. Check page and team permissions.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="cc-toolbar">
        <div>
          <h2 className="cc-section-title" style={{ marginBottom: 2 }}>
            Organizational intelligence — {projectId}
          </h2>
          <span className="cc-muted">
            Affected open work, cross-team executable verification, and Confluence decision drift.
          </span>
        </div>
        {!readOnlySample ? (
          <button type="button" className="cc-btn" disabled={busy} onClick={refreshAll}>
            Refresh intelligence
          </button>
        ) : (
          <span className="cc-lozenge cc-lozenge-info">Read-only sample</span>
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

      {/* #4: Live organizational dependency intelligence */}
      <section className="cc-panel" aria-label="Organizational dependency intelligence">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Which changes in review depend on a safeguard that has stopped working?
            </h3>
            <span className="cc-muted">
              Distinguishes direct Teamwork Graph links from approximate area/clue fallbacks.
              Permissions checked at viewing time.
            </span>
          </div>
          {deps.data ? (
            <span
              className={
                deps.data.graphAvailable ? 'cc-lozenge cc-lozenge-success' : 'cc-lozenge cc-lozenge-warning'
              }
            >
              {deps.data.graphAvailable ? 'Teamwork Graph active' : 'Fallback matching active'}
            </span>
          ) : null}
        </div>

        {deps.loading ? (
          <p role="status" className="cc-muted">
            Analyzing organizational dependencies...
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
                    <th>Evidence directness</th>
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
              <ScrollTable label="Dependency relationships">
                <thead>
                  <tr>
                    <th>Relationship</th>
                    <th>Directness</th>
                    <th>Why it matters</th>
                    <th>Recommended next action</th>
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
                          <div className="cc-muted">-&gt; {toNode?.label ?? edge.toId}</div>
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
            ) : null}
          </>
        ) : null}
      </section>

      {/* #2: Cross-team executable safety knowledge matrix */}
      <section className="cc-panel" aria-label="Cross-team executable verification matrix">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Cross-team executable verification matrix
            </h3>
            <span className="cc-muted">
              Each team independently verifies shared behavioral cases in its own CI environment.
              Only deidentified outcomes with explicit sharing approval cross team boundaries.
            </span>
          </div>
          {matrix.data ? (
            <div className="cc-row">
              <span className="cc-lozenge cc-lozenge-info">
                Rule revision {matrix.data.challengeRevision}
              </span>
              {matrix.data.isDemo ? <span className="cc-lozenge">Demo data</span> : null}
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
                        <code>{row.sequence.join(', ')}</code> -&gt;{' '}
                        <code>{row.expected.join(', ')}</code>
                      </div>
                    </td>
                    {row.cells.map((cell) => (
                      <td key={cell.projectId}>
                        <span className={outcomeClass(cell.outcome)}>{cell.outcome}</span>
                        <div className="cc-muted">
                          rev {cell.challengeRevision} · {cell.provenance.replace('_', ' ')}
                          {cell.viewerCanInspectDetails && cell.commitSha
                            ? ` · ${cell.commitSha}`
                            : ''}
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
              <div className="cc-row" style={{ marginTop: 8 }}>
                <label htmlFor="cc-tv-ex" className="cc-muted">
                  Record {projectId} verification:
                </label>
                <select
                  id="cc-tv-ex"
                  className="cc-select"
                  value={verExampleIdx}
                  onChange={(e) => setVerExampleIdx(Number(e.target.value))}
                >
                  {matrix.data.rows.map((r) => (
                    <option key={r.exampleIndex} value={r.exampleIndex}>
                      {r.exampleLabel}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Verification outcome"
                  className="cc-select"
                  value={verOutcome}
                  onChange={(e) => setVerOutcome(e.target.value as VerificationOutcome)}
                >
                  <option value="passed">Passed</option>
                  <option value="failed">Failed</option>
                  <option value="inconclusive">Inconclusive</option>
                </select>
                <label className="cc-checkbox-row">
                  <input
                    type="checkbox"
                    checked={verShare}
                    onChange={(e) => setVerShare(e.target.checked)}
                  />
                  <span>Approve deidentified cross-team sharing</span>
                </label>
                <button
                  type="button"
                  className="cc-btn cc-btn-primary"
                  disabled={busy}
                  onClick={() => void handleRecordVerification()}
                >
                  Record verification
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="cc-muted">No shared active behavioral challenge found for this project yet.</p>
        )}
      </section>

      {/* #9: Confluence decision drift detection */}
      <section className="cc-panel" aria-label="Confluence decision drift">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <div>
            <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
              Confluence decision drift
            </h3>
            <span className="cc-muted">
              Detects when edited Confluence decision pages make existing safeguards obsolete.
              Editorial edits keep evidence intact; substantive changes propose a challenge
              revision.
            </span>
          </div>
        </div>

        {drift.loading ? (
          <p role="status" className="cc-muted">
            Checking Confluence decision drift...
          </p>
        ) : drift.failed ? (
          <RetryNotice retry={drift.retry}>Could not load decision drift events.</RetryNotice>
        ) : drift.data && drift.data.length > 0 ? (
          drift.data.map((ev) => (
            <div key={ev.id} className="cc-banner">
              <div className="cc-row" style={{ marginBottom: 4 }}>
                <strong>{ev.sourceRef}</strong>
                {ev.pageVersion ? <span className="cc-lozenge">v{ev.pageVersion}</span> : null}
                <span
                  className={
                    ev.classification === 'substantive'
                      ? 'cc-lozenge cc-lozenge-warning'
                      : 'cc-lozenge'
                  }
                >
                  {ev.classification.replace('_', ' ')}
                </span>
                <span className="cc-lozenge">{ev.status.replace('_', ' ')}</span>
              </div>
              <p style={{ margin: '4px 0 8px' }}>{ev.proposedSummary}</p>
              {ev.status === 'pending_review' ? (
                readOnlySample ? (
                  <p className="cc-muted">
                    Read-only example: reviewing Confluence decision drift requires a live
                    Confluence page and team permissions.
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
                      Approve revised challenge &amp; revalidate
                    </button>
                  </div>
                )
              ) : null}
            </div>
          ))
        ) : (
          <p className="cc-muted">
            No pending Confluence decision drift events for accessible cited pages.
          </p>
        )}
      </section>
    </div>
  );
}
