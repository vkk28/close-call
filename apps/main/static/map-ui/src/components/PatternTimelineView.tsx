import React, { useCallback, useState } from 'react';
import type { PatternTimelineResponse } from '@close-call/contracts';
import { invokeResolver } from '../bridge.js';
import { useRequest } from '../useRequest.js';
import { RetryNotice, ScrollTable } from './Feedback.js';

interface Props {
  projectId: string;
  faultVectorId: string | null;
  windowDays: number;
  readOnlySample?: boolean;
  overrideData?: PatternTimelineResponse | null;
}

export function PatternTimelineView({
  projectId,
  faultVectorId,
  windowDays,
  readOnlySample = false,
  overrideData,
}: Props) {
  const isSample = readOnlySample || Boolean(overrideData);
  const [expanded, setExpanded] = useState(Boolean(overrideData));
  const [showEventList, setShowEventList] = useState(false);
  const [stepIndex, setStepIndex] = useState<number | null>(null);
  const [compareMode, setCompareMode] = useState(false);

  const loadTimeline = useCallback(
    () =>
      invokeResolver<PatternTimelineResponse>('getPatternTimeline', {
        projectId,
        faultVectorId,
        windowDays,
      }),
    [projectId, faultVectorId, windowDays],
  );
  const timeline = useRequest(expanded && !overrideData ? loadTimeline : null);
  const data = overrideData ?? timeline.data;
  const events = data?.events ?? [];
  const activeIdx =
    events.length === 0
      ? 0
      : stepIndex === null
        ? events.length - 1
        : Math.min(Math.max(stepIndex, 0), events.length - 1);
  const activeEvent = events[activeIdx] ?? null;

  return (
    <section className="cc-panel" aria-label="Live incident reconstruction timeline">
      <div className="cc-toolbar" style={{ marginBottom: expanded ? 10 : 0 }}>
        <div>
          <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
            Pattern history reconstruction
          </h3>
          <span className="cc-muted">
            Scrub chronologically through near misses, safeguard changes, protection loss, and
            recovery without individual attribution.
          </span>
        </div>
        <button
          type="button"
          className="cc-btn"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? 'Hide timeline' : 'Reconstruct pattern history'}
        </button>
      </div>

      {!expanded ? null : timeline.loading ? (
        <p role="status" className="cc-muted">
          Loading chronological history...
        </p>
      ) : timeline.failed ? (
        <RetryNotice retry={timeline.retry}>Could not load pattern timeline.</RetryNotice>
      ) : events.length === 0 ? (
        <p className="cc-muted">No chronological events recorded in this window yet.</p>
      ) : (
        <div>
          <div className="cc-toolbar" style={{ marginBottom: 8 }}>
            <div className="cc-row">
              <span className="cc-muted">
                {isSample ? 'Example snapshot:' : 'Current live status:'}
              </span>
              <span
                className={
                  data?.currentStatus === 'protection_lost'
                    ? 'cc-lozenge cc-lozenge-danger'
                    : data?.currentStatus === 'protected'
                      ? 'cc-lozenge cc-lozenge-success'
                      : 'cc-lozenge'
                }
              >
                {(data?.currentStatus ?? 'unverified').replaceAll('_', ' ')}
              </span>
              {data?.hasDemoData ? (
                <span className="cc-lozenge">{isSample ? 'Read-only sample' : 'Demo data'}</span>
              ) : null}
            </div>
            <div className="cc-row">
              <button
                type="button"
                className="cc-btn"
                disabled={activeIdx <= 0}
                onClick={() => setStepIndex(Math.max(0, activeIdx - 1))}
              >
                Previous event
              </button>
              <button
                type="button"
                className="cc-btn"
                disabled={activeIdx >= events.length - 1}
                onClick={() => setStepIndex(Math.min(events.length - 1, activeIdx + 1))}
              >
                Next event
              </button>
              <button
                type="button"
                className={`cc-btn ${compareMode ? 'cc-btn-primary' : ''}`}
                aria-pressed={compareMode}
                disabled={events.length < 2}
                onClick={() => setCompareMode((v) => !v)}
              >
                {compareMode
                  ? 'Hide comparison'
                  : events.length >= 2 && activeEvent
                    ? `Compare ${events[0]!.occurredAt.slice(0, 10)} vs ${activeEvent.occurredAt.slice(0, 10)}`
                    : 'Compare before vs after'}
              </button>
              <button
                type="button"
                className="cc-btn"
                aria-expanded={showEventList}
                onClick={() => setShowEventList((v) => !v)}
              >
                {showEventList ? `Hide all ${events.length} events` : `Show all ${events.length} events`}
              </button>
            </div>
          </div>

          <div className="cc-row" style={{ marginBottom: 10 }}>
            <label htmlFor="cc-timeline-scrubber" className="cc-muted">
              Event {activeIdx + 1} of {events.length}:
            </label>
            <input
              id="cc-timeline-scrubber"
              type="range"
              className="cc-scrubber"
              min={0}
              max={Math.max(0, events.length - 1)}
              value={activeIdx}
              onChange={(e) => setStepIndex(Number(e.target.value))}
            />
          </div>

          {activeEvent ? (
            <div
              className={
                activeEvent.safeguardStatusAtPoint === 'protection_lost'
                  ? 'cc-banner cc-banner-danger'
                  : 'cc-banner'
              }
              role="status"
            >
              <div className="cc-row" style={{ marginBottom: 4 }}>
                <strong>
                  {activeEvent.occurredAt.slice(0, 10)} — {activeEvent.title}
                </strong>
                <span className="cc-lozenge">
                  {activeEvent.isCurrent ? 'Latest recorded state' : 'Historical point'}
                </span>
                <span className="cc-lozenge">
                  Status at point: {activeEvent.safeguardStatusAtPoint.replaceAll('_', ' ')}
                </span>
              </div>
              <div>{activeEvent.description}</div>
              {activeEvent.defenseLayerName ? (
                <div className="cc-muted" style={{ marginTop: 4 }}>
                  Defense layer: {activeEvent.defenseLayerName}
                  {activeEvent.faultVectorName ? ` · ${activeEvent.faultVectorName}` : ''}
                </div>
              ) : null}
            </div>
          ) : null}

          {compareMode && events.length >= 2 ? (
            <div className="cc-split" style={{ marginBottom: 12 }}>
              <div className="cc-panel" style={{ marginBottom: 0 }}>
                <h4 className="cc-section-title">Earliest recorded point</h4>
                <p>
                  <strong>{events[0]!.occurredAt.slice(0, 10)}</strong> — {events[0]!.title}
                </p>
                <p className="cc-muted">{events[0]!.description}</p>
                <span className="cc-lozenge">
                  {events[0]!.safeguardStatusAtPoint.replaceAll('_', ' ')}
                </span>
              </div>
              <div className="cc-panel" style={{ marginBottom: 0 }}>
                <h4 className="cc-section-title">Selected / latest point</h4>
                <p>
                  <strong>{activeEvent?.occurredAt.slice(0, 10)}</strong> — {activeEvent?.title}
                </p>
                <p className="cc-muted">{activeEvent?.description}</p>
                <span className="cc-lozenge">
                  {(activeEvent?.safeguardStatusAtPoint ?? 'unverified').replaceAll('_', ' ')}
                </span>
              </div>
            </div>
          ) : null}

          {showEventList ? (
            <ScrollTable label="Chronological pattern events">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Event</th>
                  <th>Defense</th>
                  <th>Status at point</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev, idx) => (
                  <tr key={ev.id} aria-current={idx === activeIdx ? 'step' : undefined}>
                    <td>{ev.occurredAt.slice(0, 10)}</td>
                    <td>
                      <button
                        type="button"
                        className="cc-btn"
                        onClick={() => setStepIndex(idx)}
                      >
                        {ev.title}
                      </button>
                      <div className="cc-muted">{ev.description}</div>
                    </td>
                    <td className="cc-muted">{ev.defenseLayerName ?? '—'}</td>
                    <td>
                      <span
                        className={
                          ev.safeguardStatusAtPoint === 'protection_lost'
                            ? 'cc-lozenge cc-lozenge-danger'
                            : ev.safeguardStatusAtPoint === 'protected'
                              ? 'cc-lozenge cc-lozenge-success'
                              : 'cc-lozenge'
                        }
                      >
                        {ev.safeguardStatusAtPoint.replaceAll('_', ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </ScrollTable>
          ) : null}
        </div>
      )}
    </section>
  );
}
