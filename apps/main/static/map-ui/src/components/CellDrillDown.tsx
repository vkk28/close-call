import React, { useEffect, useRef } from 'react';
import { router } from '@forge/bridge';
import { ScrollTable } from './Feedback.js';
import type { GetCellResponse, ProtectionStatus } from '@close-call/contracts';

interface Props {
  cell: GetCellResponse | null;
  loading: boolean;
  readOnlySample?: boolean;
  onClose: () => void;
  onOpenHole: (holeId: string) => void;
}

function statusLozengeClass(status: ProtectionStatus): string {
  if (status === 'protection_lost') return 'cc-lozenge cc-lozenge-danger';
  if (status === 'needs_recheck' || status === 'inconclusive')
    return 'cc-lozenge cc-lozenge-warning';
  if (status === 'protected') return 'cc-lozenge cc-lozenge-success';
  return 'cc-lozenge';
}

export function CellDrillDown({
  cell,
  loading,
  readOnlySample = false,
  onClose,
  onOpenHole,
}: Props) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cell) panel.current?.focus();
  }, [cell]);

  if (loading) {
    return (
      <div className="cc-panel" role="region" aria-label="Cell drill-down">
        <p role="status" className="cc-muted">
          Loading cell details...
        </p>
        <button type="button" className="cc-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    );
  }
  if (!cell) return null;

  return (
    <div
      className="cc-panel"
      role="region"
      aria-label="Would we catch it today"
      ref={panel}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div className="cc-toolbar">
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Would we catch it today? — {cell.faultVectorName} at {cell.layerName}
          </h3>
          <span className="cc-muted">
            {cell.passed} passed · {cell.stopped} stopped · Current status:{' '}
          </span>
          <span className={statusLozengeClass(cell.protectionStatus)}>
            {cell.protectionStatus.replace('_', ' ')}
          </span>
        </div>
        <button type="button" className="cc-btn" onClick={onClose}>
          Close
        </button>
      </div>

      {cell.restrictedCount > 0 ? (
        <div className="cc-banner">
          {cell.restrictedCount === 1
            ? '1 close call from a restricted source'
            : `${cell.restrictedCount} close calls from restricted sources`}
        </div>
      ) : null}

      {cell.cases.length === 0 ? (
        <p className="cc-muted">
          No recorded close calls reached this cell in the selected window.
        </p>
      ) : (
        <ScrollTable label="Close calls and current safeguards">
          <thead>
            <tr>
              <th>Recorded close call</th>
              <th>Holes & evidence</th>
              <th>Safeguard status</th>
              <th>Challenge</th>
            </tr>
          </thead>
          <tbody>
            {cell.cases.map((c) => (
              <tr key={c.closeCallId}>
                <td>
                  <div>{c.consequence}</div>
                  <div className="cc-muted">
                    {c.issueId && /^(?:[A-Z][A-Z0-9_]*-)?[0-9]+$/.test(c.issueId) ? (
                      readOnlySample ? (
                        <span className="cc-lozenge">Example item {c.issueId}</span>
                      ) : (
                        <button
                          type="button"
                          className="cc-btn"
                          onClick={() =>
                            void router.open('/browse/' + c.issueId).catch(() => undefined)
                          }
                        >
                          Work item {c.issueId}
                        </button>
                      )
                    ) : null}{' '}
                    {c.occurredAt.slice(0, 10)}
                    {c.isDemo ? (readOnlySample ? ' · Read-only sample' : ' · Demo data') : ''}
                  </div>
                </td>
                <td>
                  {c.holes.length === 0 ? (
                    <span className="cc-muted">No holes logged</span>
                  ) : (
                    c.holes.map((h) => (
                      <div key={h.id} style={{ marginBottom: 6 }}>
                        <button type="button" className="cc-btn" onClick={() => onOpenHole(h.id)}>
                          {h.layerName} ({h.artifactRef ?? h.artifactKind})
                        </button>
                        <div className="cc-row" style={{ marginTop: 4 }}>
                          {h.patchedAt ? (
                            <span className="cc-lozenge cc-lozenge-info">Patched</span>
                          ) : null}
                          {h.demonstratedAt ? (
                            <span className="cc-lozenge cc-lozenge-success">Demonstrated</span>
                          ) : null}
                          {h.observedAt ? (
                            <span className="cc-lozenge cc-lozenge-success">Observed</span>
                          ) : null}
                          {!h.patchedAt && !h.demonstratedAt && !h.observedAt ? (
                            <span className="cc-muted">Open hole</span>
                          ) : null}
                        </div>
                      </div>
                    ))
                  )}
                </td>
                <td>
                  {c.holes.flatMap((h) => h.safeguards).length === 0 ? (
                    <span className="cc-lozenge">unverified</span>
                  ) : (
                    c.holes
                      .flatMap((h) => h.safeguards)
                      .map((sg) => (
                        <div key={sg.id} style={{ marginBottom: 4 }}>
                          <span className={statusLozengeClass(sg.status)}>
                            {sg.status.replace('_', ' ')}
                          </span>{' '}
                          <span className="cc-muted">{sg.identifier}</span>
                          {sg.lastCheckedAt ? (
                            <div className="cc-muted">Checked {sg.lastCheckedAt.slice(0, 10)}</div>
                          ) : null}
                          {sg.reason ? <div className="cc-muted">{sg.reason}</div> : null}
                        </div>
                      ))
                  )}
                </td>
                <td>
                  {c.replayable ? (
                    <span className="cc-lozenge cc-lozenge-success">Challenge active</span>
                  ) : (
                    <span className="cc-muted">
                      {c.notReplayableReason ?? 'No challenge recorded yet'}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
    </div>
  );
}
