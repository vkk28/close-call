import React, { useCallback } from 'react';
import type {
  EffectivenessAction,
  ProtectionEffectivenessResponse,
  ProtectionStatus,
} from '@close-call/contracts';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';
import type { HoleSection } from './HoleDetailView.js';

function statusBadgeClass(status: ProtectionStatus): string {
  if (status === 'protected') return 'cc-lozenge cc-lozenge-success';
  if (status === 'protection_lost') return 'cc-lozenge cc-lozenge-danger';
  if (status === 'needs_recheck' || status === 'inconclusive') return 'cc-lozenge cc-lozenge-warning';
  return 'cc-lozenge cc-lozenge-neutral';
}

function sectionForAction(action: EffectivenessAction): HoleSection {
  if (action === 'repair') return 'repair';
  if (action === 'revalidate' || action === 'verify') return 'compare';
  return 'detail';
}

export function ProtectionEffectivenessView({
  projectId,
  windowDays,
  overrideData,
  onOpenHole,
}: {
  projectId: string | null;
  windowDays: number;
  overrideData?: ProtectionEffectivenessResponse | null;
  onOpenHole: (holeId: string, section?: HoleSection) => void;
}) {
  const fetcher = useCallback(
    () =>
      invokeResolver<ProtectionEffectivenessResponse>('getProtectionEffectiveness', {
        projectId,
        windowDays,
      }),
    [projectId, windowDays],
  );
  const req = useRequest(!overrideData && projectId ? fetcher : null);
  const data = overrideData ?? req.data;

  if (!overrideData && req.loading) {
    return (
      <p role="status" className="cc-muted">
        Loading protection effectiveness...
      </p>
    );
  }
  if (!overrideData && req.failed) {
    return (
      <RetryNotice retry={req.retry}>
        Could not load protection effectiveness follow-up data.
      </RetryNotice>
    );
  }
  if (!data) return null;

  return (
    <section className="cc-panel" aria-label="Protection effectiveness follow-up">
      <div className="cc-toolbar" style={{ marginBottom: 8 }}>
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            What happened to the lessons we learned? ({data.windowDays} days)
          </h3>
          <span className="cc-muted">{data.nonExclusiveNote}</span>
        </div>
        <div className="cc-row">
          {data.hasDemoData ? <span className="cc-lozenge">Demo data</span> : null}
          {!overrideData ? (
            <button type="button" className="cc-btn" onClick={req.retry}>
              Refresh
            </button>
          ) : null}
        </div>
      </div>

      {data.restrictedCount > 0 ? (
        <div className="cc-banner" style={{ marginBottom: 10 }}>
          {data.restrictedCount === 1
            ? '1 close call from a restricted source is excluded from this summary.'
            : `${data.restrictedCount} close calls from restricted sources are excluded from this summary.`}
        </div>
      ) : null}

      {/* Non-exclusive measures with explicit units & denominators */}
      <div className="cc-metrics-grid" style={{ marginBottom: 12 }}>
        {data.measures.map((m) => (
          <div key={m.key} className="cc-metric">
            <div className="cc-metric-value">
              {m.denominator !== null ? `${m.count} / ${m.denominator}` : m.count}
            </div>
            <div className="cc-metric-label">
              <strong>{m.label}</strong>
              <div>Unit: {m.unit}</div>
              <div>{m.note}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Recurring patterns still relying solely on human review / operational catches */}
      {data.recurringHumanDependentPatterns.length > 0 ? (
        <div className="cc-banner cc-banner-warning" style={{ marginBottom: 12 }}>
          <strong>Recurring patterns dependent on human intervention</strong>
          <ul className="cc-list" style={{ marginTop: 4 }}>
            {data.recurringHumanDependentPatterns.map((pat) => (
              <li key={`${pat.areaName}::${pat.faultVectorName}`}>
                <strong>
                  {pat.areaName} · {pat.faultVectorName}:
                </strong>{' '}
                {pat.suppressed
                  ? pat.suppressionNotice
                  : `${pat.humanStopCount}/${pat.closeCallCount} close calls stopped by people with 0 automated catches.`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Actionable safeguard follow-up rows */}
      {data.rows.length === 0 ? (
        <p className="cc-muted">
          No viewer-accessible safeguards or open defense gaps recorded in this {data.windowDays}-day
          window.
        </p>
      ) : (
        <ScrollTable label="Safeguard follow-up status and actions">
          <thead>
            <tr>
              <th>Area &amp; pattern</th>
              <th>Safeguard</th>
              <th>Historical milestones</th>
              <th>Current state</th>
              <th>Open gap age</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.rowId}>
                <td>
                  <strong>{row.areaName}</strong>
                  <div className="cc-muted">{row.faultVectorName}</div>
                  <div className="cc-muted">{row.consequence}</div>
                </td>
                <td>
                  <code>{row.safeguardIdentifier ?? 'No safeguard registered'}</code>
                  {row.artifactRef ? (
                    <div className="cc-muted">Artifact: {row.artifactRef}</div>
                  ) : null}
                </td>
                <td>
                  <div className="cc-row">
                    {row.historicalMilestones.patched ? (
                      <span className="cc-lozenge cc-lozenge-neutral">Patched</span>
                    ) : null}
                    {row.historicalMilestones.demonstrated ? (
                      <span className="cc-lozenge cc-lozenge-info">Demonstrated</span>
                    ) : null}
                    {row.historicalMilestones.observed ? (
                      <span className="cc-lozenge cc-lozenge-success">
                        Observed ({row.historicalMilestones.observedCatchCount})
                      </span>
                    ) : null}
                    {!row.historicalMilestones.patched &&
                    !row.historicalMilestones.demonstrated &&
                    !row.historicalMilestones.observed ? (
                      <span className="cc-muted">Unverified</span>
                    ) : null}
                  </div>
                </td>
                <td>
                  <span className={statusBadgeClass(row.currentStatus)}>
                    {row.currentStatus.replaceAll('_', ' ')}
                  </span>
                </td>
                <td>
                  {row.unresolvedGapAgeDays !== null ? `${row.unresolvedGapAgeDays}d` : 'Resolved'}
                </td>
                <td>
                  {row.holeId ? (
                    <button
                      type="button"
                      className={`cc-btn ${row.recommendedAction === 'repair' ? 'cc-btn-primary' : ''}`}
                      onClick={() => onOpenHole(row.holeId!, sectionForAction(row.recommendedAction))}
                    >
                      {row.recommendedActionLabel}
                    </button>
                  ) : (
                    <span className="cc-muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
    </section>
  );
}
