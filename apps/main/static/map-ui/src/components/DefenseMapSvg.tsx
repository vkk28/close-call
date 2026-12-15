import React, { useMemo, useState } from 'react';
import { scaleBand, scaleLinear } from 'd3-scale';
import { token } from '@atlaskit/tokens';
import type { MapCell, MapSlice, MapModel, ProtectionStatus } from '@close-call/contracts';

interface Props {
  model: MapModel;
  focusedVectorId: string | null;
  onFocusVector: (fvId: string | null) => void;
  selectedCell?: { layerId: string; faultVectorId: string } | null;
  tracedCloseCallId?: string;
  onTraceCloseCall?: (id: string) => void;
  onSelectCell: (layerId: string, faultVectorId: string, origin: HTMLElement | SVGElement) => void;
  onJumpToDetails?: () => void;
}

export function describeCell(cell: MapCell, slice: MapSlice, laneName: string) {
  const location = laneName + ' at ' + slice.name;
  if (slice.isUsersSlice) return location + ', ' + cell.stopped + ' escapes';
  const countText =
    cell.reached === 0
      ? '0 reached'
      : `${cell.passed} slipped through (${cell.stopped} caught of ${cell.reached} reaching ${slice.name})`;
  return [
    location,
    countText,
    ...(!cell.sized && cell.reached > 0 ? ['too few to size'] : []),
    cell.protectionStatus.replaceAll('_', ' '),
    cell.patchedCount + ' patched',
    cell.demonstratedCount + ' demonstrated',
    cell.observedCount + ' observed',
  ].join(', ');
}

export function cellSummaryWords(cell: MapCell): string[] {
  const words: string[] = [];
  if (cell.protectionStatus !== 'unverified') {
    words.push(cell.protectionStatus.replaceAll('_', ' '));
  }
  if (cell.patchedCount > 0) words.push(`${cell.patchedCount} Patched`);
  if (cell.demonstratedCount > 0) words.push(`${cell.demonstratedCount} Demonstrated`);
  if (cell.observedCount > 0) words.push(`${cell.observedCount} Observed`);
  return words.length > 0 ? words : ['Unverified'];
}

function statusTokenColor(status: ProtectionStatus): string {
  switch (status) {
    case 'protection_lost':
      return token('color.icon.danger');
    case 'needs_recheck':
      return token('color.icon.warning');
    case 'inconclusive':
      return token('color.icon.discovery');
    case 'protected':
      return token('color.icon.success');
    default:
      return token('color.icon.subtle');
  }
}

function statusBadgeClass(status: ProtectionStatus): string {
  if (status === 'protection_lost') return 'cc-lozenge cc-lozenge-danger';
  if (status === 'needs_recheck' || status === 'inconclusive') return 'cc-lozenge cc-lozenge-warning';
  if (status === 'protected') return 'cc-lozenge cc-lozenge-success';
  return 'cc-lozenge';
}

export function DefenseMapSvg({
  model,
  focusedVectorId,
  onFocusVector,
  selectedCell = null,
  tracedCloseCallId: controlledTraceId,
  onTraceCloseCall,
  onSelectCell,
  onJumpToDetails,
}: Props) {
  const [hovered, setHovered] = useState<{
    cell: MapCell;
    slice: MapSlice;
    laneName: string;
  } | null>(null);
  const [internalTraceId, setInternalTraceId] = useState<string>('');
  const [showFullDiagramOnNarrow, setShowFullDiagramOnNarrow] = useState(false);

  const tracedCloseCallId = controlledTraceId ?? internalTraceId;
  const setTraceId = (id: string) => {
    if (onTraceCloseCall) onTraceCloseCall(id);
    else setInternalTraceId(id);
  };

  const traceable = model.traceableCloseCalls ?? [];
  const traced = useMemo(
    () => traceable.find((cc) => cc.id === tracedCloseCallId) ?? null,
    [traceable, tracedCloseCallId],
  );
  const tracedStepByLayer = useMemo(() => {
    const m = new Map<string, string>();
    if (traced) {
      for (const s of traced.path) m.set(s.layerId, s.outcome);
    }
    return m;
  }, [traced]);
  const tracedReadout = useMemo(() => {
    if (!traced) return null;
    const passedNames = model.slices
      .filter((s) => tracedStepByLayer.get(s.layerId) === 'passed')
      .map((s) => s.name);
    const stoppedName =
      model.slices.find((s) => tracedStepByLayer.get(s.layerId) === 'stopped')?.name ??
      traced.saveLayerName ??
      'Unknown defense';
    return {
      passedNames,
      stoppedName,
      summary:
        passedNames.length > 0
          ? `Slipped past ${passedNames.join(', ')}; stopped at ${stoppedName}.`
          : `Stopped immediately at ${stoppedName}.`,
    };
  }, [traced, tracedStepByLayer, model.slices]);

  const visibleLanes = useMemo(
    () =>
      focusedVectorId
        ? model.lanes.filter((l) => l.faultVectorId === focusedVectorId)
        : model.lanes,
    [model.lanes, focusedVectorId],
  );

  const cellByKey = useMemo(() => {
    const m = new Map<string, MapCell>();
    for (const c of model.cells) {
      m.set(`${c.layerId}:${c.faultVectorId}`, c);
    }
    return m;
  }, [model.cells]);

  const activeCellInfo = useMemo(() => {
    if (hovered) return hovered;
    if (!selectedCell) return null;
    const cell = cellByKey.get(`${selectedCell.layerId}:${selectedCell.faultVectorId}`);
    const slice = model.slices.find((s) => s.layerId === selectedCell.layerId);
    const lane = model.lanes.find((l) => l.faultVectorId === selectedCell.faultVectorId);
    if (!cell || !slice || !lane) return null;
    return { cell, slice, laneName: lane.name };
  }, [hovered, selectedCell, cellByKey, model.slices, model.lanes]);

  const leftLabelWidth = Math.max(178, ...model.lanes.map((lane) => lane.name.length * 7 + 14));
  const topHeaderHeight = 52;
  const colWidth = Math.max(108, ...model.slices.map((slice) => slice.name.length * 7 + 18));
  const rowHeight = 68;
  const width = leftLabelWidth + model.slices.length * colWidth + 24;
  const height = topHeaderHeight + Math.max(visibleLanes.length, 1) * rowHeight + 24;

  const xScale = useMemo(
    () =>
      scaleBand<string>()
        .domain(model.slices.map((s) => s.layerId))
        .range([leftLabelWidth, width - 24])
        .paddingInner(0.22)
        .paddingOuter(0.08),
    [model.slices, width, leftLabelWidth],
  );

  const yScale = useMemo(
    () =>
      scaleBand<string>()
        .domain(visibleLanes.map((l) => l.faultVectorId))
        .range([topHeaderHeight, height - 24])
        .paddingInner(0.18)
        .paddingOuter(0.08),
    [visibleLanes, height],
  );

  const maxBeam = useMemo(() => Math.max(1, ...model.beams.map((b) => b.count)), [model.beams]);

  const beamWidthScale = useMemo(
    () =>
      scaleLinear()
        .domain([1, maxBeam])
        .range([2.5, Math.min(16, yScale.bandwidth() * 0.42)]),
    [maxBeam, yScale],
  );

  const holeHeightScale = useMemo(
    () =>
      scaleLinear()
        .domain([0, 1])
        .range([0, Math.max(8, yScale.bandwidth() - 14)]),
    [yScale],
  );

  const sliceW = xScale.bandwidth();
  const laneH = yScale.bandwidth();

  return (
    <div>
      <p className="cc-muted" style={{ marginTop: 0 }}>
        Read left to right. Each cell shows how many recorded issues slipped past that check versus
        how many it caught. Select any cell to inspect its records and current safeguard status.
      </p>

      <div className="cc-row" style={{ marginBottom: 8 }}>
        <span className="cc-muted">Filter by risk:</span>
        <button
          type="button"
          className={`cc-btn ${focusedVectorId === null ? 'cc-btn-primary' : ''}`}
          aria-pressed={focusedVectorId === null}
          onClick={() => onFocusVector(null)}
        >
          All risks
        </button>
        {model.lanes.map((lane) => (
          <button
            key={lane.faultVectorId}
            type="button"
            className={`cc-btn ${focusedVectorId === lane.faultVectorId ? 'cc-btn-primary' : ''}`}
            aria-pressed={focusedVectorId === lane.faultVectorId}
            onClick={() =>
              onFocusVector(focusedVectorId === lane.faultVectorId ? null : lane.faultVectorId)
            }
          >
            {lane.name} ({lane.totalCount})
          </button>
        ))}
      </div>

      {focusedVectorId ? (
        <div className="cc-banner">
          {model.lanes.find((l) => l.faultVectorId === focusedVectorId)?.summaryText}
        </div>
      ) : null}

      {traceable.length > 0 ? (
        <div className="cc-row" style={{ marginBottom: 8 }}>
          <label htmlFor="cc-trace-select" className="cc-muted">
            Trace one close call:
          </label>
          <select
            id="cc-trace-select"
            className="cc-select"
            value={tracedCloseCallId}
            onChange={(e) => {
              const id = e.target.value;
              setTraceId(id);
              const found = traceable.find((c) => c.id === id);
              if (found?.faultVectorId) onFocusVector(found.faultVectorId);
            }}
          >
            <option value="">Show all aggregated paths</option>
            {traceable.map((cc) => (
              <option key={cc.id} value={cc.id}>
                {cc.occurredAt.slice(0, 10)} · {cc.faultVectorName ?? 'Close call'} —{' '}
                {cc.consequence.slice(0, 64)}
              </option>
            ))}
          </select>
          {traced ? (
            <button
              type="button"
              className="cc-btn"
              onClick={() => {
                setTraceId('');
                onFocusVector(null);
              }}
            >
              Clear trace
            </button>
          ) : null}
        </div>
      ) : null}

      {traced && tracedReadout ? (
        <div className="cc-banner" role="status">
          <strong>Traced close call:</strong> {traced.consequence}
          <div className="cc-muted" style={{ marginTop: 2 }}>
            {tracedReadout.summary}
          </div>
        </div>
      ) : null}

      {/* Narrow-viewport compact risk list — vertically readable with zero horizontal overflow */}
      <div className="cc-narrow-only">
        <div className="cc-toolbar" style={{ marginBottom: 8 }}>
          <span className="cc-muted">Compact view by risk</span>
          <button
            type="button"
            className="cc-btn"
            aria-expanded={showFullDiagramOnNarrow}
            onClick={() => setShowFullDiagramOnNarrow((v) => !v)}
          >
            {showFullDiagramOnNarrow ? 'Hide full diagram' : 'Show full diagram'}
          </button>
        </div>

        <div className="cc-risk-list">
          {visibleLanes.map((lane) => (
            <div key={lane.faultVectorId} className="cc-risk-card">
              <div className="cc-row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <strong>{lane.name}</strong>
                <span className="cc-muted">{lane.totalCount} recorded</span>
              </div>
              <div className="cc-risk-checks">
                {model.slices.map((slice) => {
                  const cell = cellByKey.get(`${slice.layerId}:${lane.faultVectorId}`);
                  if (!cell || cell.reached === 0) return null;
                  const isSel =
                    selectedCell?.layerId === slice.layerId &&
                    selectedCell?.faultVectorId === lane.faultVectorId;
                  return (
                    <button
                      key={slice.layerId}
                      type="button"
                      className={`cc-risk-check-btn${isSel ? ' cc-risk-check-selected' : ''}`}
                      aria-label={describeCell(cell, slice, lane.name)}
                      onClick={(e) =>
                        onSelectCell(slice.layerId, lane.faultVectorId, e.currentTarget)
                      }
                    >
                      <span>
                        <strong>{slice.name}:</strong>{' '}
                        {slice.isUsersSlice
                          ? `${cell.stopped} escapes`
                          : cell.passed > 0
                            ? `${cell.passed} slipped through (${cell.stopped} caught of ${cell.reached})`
                            : `${cell.stopped} caught of ${cell.reached}`}
                      </span>
                      {!slice.isUsersSlice ? (
                        <span className={statusBadgeClass(cell.protectionStatus)}>
                          {cell.protectionStatus.replaceAll('_', ' ')}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Desktop SVG map (also optionally expandable on narrow widths) */}
      <div className={showFullDiagramOnNarrow ? 'cc-svg-wrap' : 'cc-svg-wrap cc-desktop-map'}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          style={{
            display: 'block',
            width: '100%',
            height: 'auto',
            minWidth: Math.ceil(width * 0.88),
            maxWidth: width,
          }}
          role="group"
          aria-label="Defense map diagram"
        >
          <defs>
            <pattern
              id="cc-hatch"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="6" stroke={token('color.border')} strokeWidth="1.5" />
            </pattern>
          </defs>

          {/* Column headers (defense slices ending at Users) */}
          {model.slices.map((slice) => {
            const x = xScale(slice.layerId) ?? 0;
            return (
              <g key={slice.layerId} transform={`translate(${x}, 10)`}>
                <text
                  x={sliceW / 2}
                  y={14}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight={slice.isUsersSlice ? '700' : '600'}
                  fill={slice.isUsersSlice ? token('color.text.danger') : token('color.text')}
                >
                  {slice.name}
                </text>
                <text
                  x={sliceW / 2}
                  y={30}
                  textAnchor="middle"
                  fontSize="11"
                  fill={token('color.text.subtle')}
                >
                  {slice.isUsersSlice
                    ? `${slice.stoppedCount} escapes`
                    : `${slice.stoppedCount} caught`}
                </text>
              </g>
            );
          })}

          {/* Horizontal beams connecting consecutive slices */}
          {model.beams
            .filter((b) => !focusedVectorId || b.faultVectorId === focusedVectorId)
            .map((beam) => {
              const x1 = (xScale(beam.fromLayerId) ?? 0) + sliceW;
              const x2 = xScale(beam.toLayerId) ?? 0;
              const y = (yScale(beam.faultVectorId) ?? 0) + laneH / 2;
              const strokeW = beamWidthScale(beam.count);
              return (
                <line
                  key={`${beam.fromLayerId}-${beam.toLayerId}-${beam.faultVectorId}`}
                  x1={x1}
                  y1={y}
                  x2={x2}
                  y2={y}
                  stroke={
                    focusedVectorId === beam.faultVectorId
                      ? token('color.border.brand')
                      : token('color.border.bold')
                  }
                  strokeWidth={strokeW}
                  strokeLinecap="butt"
                >
                  <title>{`${beam.count} close calls slipped through`}</title>
                </line>
              );
            })}

          {/* Risk lane rows & cells */}
          {visibleLanes.map((lane) => {
            const y = yScale(lane.faultVectorId) ?? 0;
            return (
              <g key={lane.faultVectorId}>
                <text
                  x={8}
                  y={y + laneH / 2 - 3}
                  fontSize="12"
                  fontWeight="600"
                  fill={token('color.text')}
                >
                  {lane.name}
                </text>
                <text x={8} y={y + laneH / 2 + 12} fontSize="11" fill={token('color.text.subtle')}>
                  {lane.totalCount} recorded
                </text>

                {model.slices.map((slice) => {
                  const x = xScale(slice.layerId) ?? 0;
                  const cell = cellByKey.get(`${slice.layerId}:${lane.faultVectorId}`);
                  if (!cell) return null;

                  const holeH =
                    !slice.isUsersSlice && cell.sized && cell.holeShare !== null
                      ? holeHeightScale(cell.holeShare)
                      : 0;
                  const holeY = y + (laneH - holeH) / 2;
                  const isHatched = !slice.isUsersSlice && !cell.sized && cell.reached > 0;
                  const traceOutcome =
                    traced && traced.faultVectorId === lane.faultVectorId
                      ? tracedStepByLayer.get(slice.layerId)
                      : undefined;
                  const isDimmedByTrace =
                    Boolean(traced) &&
                    (traced?.faultVectorId !== lane.faultVectorId ||
                      (!traceOutcome || (traceOutcome !== 'passed' && traceOutcome !== 'stopped')));
                  const isSelected =
                    selectedCell?.layerId === slice.layerId &&
                    selectedCell?.faultVectorId === lane.faultVectorId;

                  const primaryLabel =
                    cell.reached === 0
                      ? '—'
                      : isHatched
                        ? 'too few to size'
                        : slice.isUsersSlice
                          ? `${cell.stopped}`
                          : cell.passed > 0
                            ? `${cell.passed} slipped`
                            : `${cell.stopped} caught`;

                  return (
                    <g
                      key={`${slice.layerId}:${lane.faultVectorId}`}
                      className="cc-svg-cell"
                      opacity={isDimmedByTrace ? 0.35 : 1}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      aria-label={describeCell(cell, slice, lane.name)}
                      onClick={(e) =>
                        onSelectCell(slice.layerId, lane.faultVectorId, e.currentTarget)
                      }
                      onMouseLeave={() => setHovered(null)}
                      onBlur={() => setHovered(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectCell(slice.layerId, lane.faultVectorId, e.currentTarget);
                        }
                      }}
                      onMouseEnter={() => setHovered({ cell, slice, laneName: lane.name })}
                      onFocus={() => setHovered({ cell, slice, laneName: lane.name })}
                    >
                      <rect
                        x={x}
                        y={y}
                        width={sliceW}
                        height={laneH}
                        rx={3}
                        fill={
                          isHatched
                            ? 'url(#cc-hatch)'
                            : slice.isUsersSlice
                              ? token('color.background.danger')
                              : token('color.background.neutral')
                        }
                        stroke={
                          isSelected
                            ? token('color.border.focused')
                            : cell.protectionStatus === 'protection_lost'
                              ? token('color.border.danger')
                              : token('color.border')
                        }
                        strokeWidth={
                          isSelected || cell.protectionStatus === 'protection_lost' ? 2 : 1
                        }
                      />

                      {holeH > 0 ? (
                        <rect
                          x={x + 6}
                          y={holeY}
                          width={sliceW - 12}
                          height={holeH}
                          rx={2}
                          fill={token('elevation.surface')}
                          stroke={token('color.border.bold')}
                          strokeWidth={1}
                        />
                      ) : null}

                      <text
                        x={x + sliceW / 2}
                        y={y + laneH / 2 + 4}
                        textAnchor="middle"
                        fontSize={isHatched ? '9' : '11'}
                        fontWeight="600"
                        fill={token('color.text')}
                      >
                        {primaryLabel}
                      </text>

                      {cell.protectionStatus !== 'unverified' ? (
                        <circle
                          cx={x + 8}
                          cy={y + 8}
                          r={4}
                          fill={statusTokenColor(cell.protectionStatus)}
                        />
                      ) : null}

                      {cell.patchedCount > 0 ? (
                        <polygon
                          points={`${x + sliceW - 12},${y} ${x + sliceW},${y} ${x + sliceW},${y + 12}`}
                          fill={token('color.border.accent.blue')}
                        />
                      ) : null}

                      {cell.demonstratedCount > 0 ? (
                        <g transform={`translate(${x + sliceW - 14}, ${y + laneH - 14})`}>
                          <circle
                            cx={6}
                            cy={6}
                            r={6}
                            fill={token('color.background.success.bold')}
                          />
                          <text
                            x={6}
                            y={9}
                            textAnchor="middle"
                            fontSize="8"
                            fontWeight="700"
                            fill={token('color.text.inverse')}
                          >
                            D
                          </text>
                        </g>
                      ) : null}

                      {cell.observedCount > 0 ? (
                        <g transform={`translate(${x + 2}, ${y + laneH - 14})`}>
                          <circle
                            cx={6}
                            cy={6}
                            r={6}
                            fill={token('color.background.information.bold')}
                          />
                          <text
                            x={6}
                            y={9}
                            textAnchor="middle"
                            fontSize="8"
                            fontWeight="700"
                            fill={token('color.text.inverse')}
                          >
                            O
                          </text>
                        </g>
                      ) : null}

                      {traceOutcome === 'passed' ? (
                        <circle
                          cx={x + sliceW / 2}
                          cy={y + 12}
                          r={5}
                          fill={token('elevation.surface')}
                          stroke={token('color.border.danger')}
                          strokeWidth={2}
                        />
                      ) : traceOutcome === 'stopped' ? (
                        <circle
                          cx={x + sliceW / 2}
                          cy={y + 12}
                          r={5.5}
                          fill={token('color.icon.success')}
                        />
                      ) : null}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected / focused cell word readout — never requires decoding tiny marks alone */}
      <div className="cc-toolbar" style={{ marginTop: 8, marginBottom: 0 }} aria-live="polite">
        <div className="cc-row">
          {activeCellInfo ? (
            <>
              <span>{describeCell(activeCellInfo.cell, activeCellInfo.slice, activeCellInfo.laneName)}</span>
              {cellSummaryWords(activeCellInfo.cell).map((w) => (
                <span key={w} className="cc-lozenge">
                  {w}
                </span>
              ))}
              {selectedCell && onJumpToDetails ? (
                <button type="button" className="cc-btn" onClick={onJumpToDetails}>
                  View selected details
                </button>
              ) : null}
            </>
          ) : (
            <span className="cc-muted">Select or focus any check to inspect exact counts and evidence.</span>
          )}
        </div>
        <details className="cc-disclosure-inline">
          <summary className="cc-muted">Map key &amp; counting note</summary>
          <div className="cc-muted" style={{ marginTop: 4 }}>
            Counts recorded close calls only. Silent catches by tests and CI are undercounted. Blue
            corner: Patched · D: Demonstrated · O: Observed · Hatched: too few to size.
          </div>
        </details>
      </div>
    </div>
  );
}
