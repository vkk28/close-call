import React, { useMemo, useState } from 'react';
import type { HoleDetail, RecordedRun, RevisionReplayPoint } from '@close-call/contracts';
import { investigateProtectionLoss } from '@close-call/core/sample-exercise';
import { invokeResolver } from '../bridge.js';
import { ScrollTable } from './Feedback.js';

interface Props {
  hole: HoleDetail;
  runs: RecordedRun[];
  readOnlySample?: boolean;
  onRepairCreated?: () => void;
}

export function ProtectionLossInvestigationView({
  hole,
  runs,
  readOnlySample = false,
  onRepairCreated,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [repairResult, setRepairResult] = useState<string | null>(null);
  const [repairError, setRepairError] = useState(false);

  const investigation = useMemo(() => {
    const expectedTests = Array.from(
      new Set([
        ...hole.safeguards.filter((s) => s.kind === 'test').map((s) => s.identifier),
        ...(hole.challenge?.versions.flatMap((v) => v.intendedTests) ?? []),
      ]),
    );
    const revisions: RevisionReplayPoint[] = runs.map((r) => ({
      id: r.id,
      commitSha: r.commitSha,
      recordedAt: r.recordedAt,
      normalBuildPassed: r.perVersion.corrected.outcome === 'pass',
      challengeResult: r.result === 'queued' ? 'unevaluated' : r.result,
      path: r.path,
      testsSelected: r.testsSelected,
      expectedTests,
      originalOutcome: r.perVersion.original.outcome,
      overcorrectionOutcome: r.perVersion.overcorrection.outcome,
      correctedOutcome: r.perVersion.corrected.outcome,
      explanation: r.reason,
      provenance: 'recorded',
    }));
    return investigateProtectionLoss({
      holeId: hole.id,
      areaName: hole.areaName,
      faultVectorName: hole.faultVectorName,
      repairArtifactRef: hole.artifactRef,
      isDemo: hole.isDemo,
      revisions,
    });
  }, [hole, runs]);

  const handleCreateRepair = async () => {
    if (readOnlySample || creating) return;
    setCreating(true);
    setRepairError(false);
    setRepairResult(null);
    try {
      const res = await invokeResolver<{ issueKey: string; created: boolean }>(
        'createRepairWorkItem',
        { holeId: hole.id },
      );
      setRepairResult(
        res.created
          ? `Created Jira repair work item ${res.issueKey}.`
          : `Linked repair work item ${res.issueKey} already exists.`,
      );
      onRepairCreated?.();
    } catch {
      setRepairError(true);
    } finally {
      setCreating(false);
    }
  };

  if (investigation.revisions.length === 0) return null;

  return (
    <section className="cc-panel" aria-label="Protection loss investigation">
      <div className="cc-toolbar" style={{ marginBottom: 8 }}>
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Protection loss investigation — When did we lose it?
          </h3>
          <span className="cc-muted">
            Replays approved behavioral challenges across revisions. Focuses on safeguards and
            assertions only (authors and personal rankings are omitted).
          </span>
        </div>
        {investigation.mechanism !== 'none' ? (
          <span className="cc-lozenge cc-lozenge-danger">
            {investigation.mechanism.replace('_', ' ')}
          </span>
        ) : (
          <span className="cc-lozenge cc-lozenge-success">No loss detected</span>
        )}
      </div>

      <div
        className={
          investigation.mechanism !== 'none' ? 'cc-banner cc-banner-danger' : 'cc-banner'
        }
      >
        <strong>{investigation.headline}</strong>
        <div>{investigation.narrative}</div>
      </div>

      {investigation.transitions.length > 0 ? (
        <div style={{ marginBottom: 12 }}>
          <h4 className="cc-section-title">Detected transitions</h4>
          {investigation.transitions.map((t, idx) => (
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
                <code>
                  {t.fromCommit ? `${t.fromCommit} -> ${t.toCommit}` : t.toCommit}
                </code>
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

      <ScrollTable label="Revision challenge timeline">
        <thead>
          <tr>
            <th>Revision</th>
            <th>Path</th>
            <th>Normal build</th>
            <th>Challenge</th>
            <th>Tests selected</th>
            <th>Explanation</th>
          </tr>
        </thead>
        <tbody>
          {investigation.revisions.map((rev) => (
            <tr key={rev.id}>
              <td>
                <code>{rev.commitSha}</code>
              </td>
              <td>{rev.path}</td>
              <td>
                <span
                  className={
                    rev.normalBuildPassed
                      ? 'cc-lozenge cc-lozenge-success'
                      : 'cc-lozenge cc-lozenge-danger'
                  }
                >
                  {rev.normalBuildPassed ? 'Passed' : 'Failed'}
                </span>
              </td>
              <td>
                <span
                  className={
                    rev.challengeResult === 'pass'
                      ? 'cc-lozenge cc-lozenge-success'
                      : rev.challengeResult === 'miss'
                        ? 'cc-lozenge cc-lozenge-danger'
                        : 'cc-lozenge cc-lozenge-warning'
                  }
                >
                  {rev.challengeResult === 'pass'
                    ? 'Protected'
                    : rev.challengeResult === 'miss'
                      ? 'Protection lost'
                      : rev.challengeResult}
                </span>
              </td>
              <td>{rev.testsSelected.length}</td>
              <td className="cc-muted">{rev.explanation}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>

      <div className="cc-row" style={{ marginTop: 8 }}>
        {!readOnlySample && !hole.isDemo ? (
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            disabled={creating}
            onClick={() => void handleCreateRepair()}
          >
            {creating ? 'Creating repair work item...' : 'Create Jira repair issue'}
          </button>
        ) : (
          <span className="cc-muted">
            {readOnlySample ? 'Read-only sample repair artifact:' : 'Demo repair work item:'}{' '}
            <code>{hole.artifactRef ?? 'CCBILL-204'}</code>
          </span>
        )}
        {repairResult ? <span role="status">{repairResult}</span> : null}
        {repairError ? (
          <span role="alert">Could not create a repair issue. Check Jira project permissions.</span>
        ) : null}
      </div>
    </section>
  );
}
