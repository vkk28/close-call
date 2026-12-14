import React, { useMemo, useState } from 'react';
import { scaleBand, scaleLinear } from 'd3-scale';
import { token } from '@atlaskit/tokens';
import type { MapCell, MapSlice, MapModel, ProtectionStatus } from '@close-call/contracts';

interface Props {
  model: MapModel;
  focusedVectorId: string | null;
  onFocusVector: (fvId: string | null) => void;
  onSelectCell: (layerId: string, faultVectorId: string, origin: SVGElement) => void;
}

export function describeCell(cell: MapCell, slice: MapSlice, laneName: string) {
  const location = laneName + ' at ' + slice.name;
  if (slice.isUsersSlice) return location + ', ' + cell.stopped + ' escapes';
  return [
    location,
    cell.passed + ' passed',
    cell.stopped + ' stopped',
    cell.reached + ' reached',
    ...(!cell.sized && cell.reached > 0 ? ['too few to size'] : []),
    cell.protectionStatus.replaceAll('_', ' '),
    cell.patchedCount + ' patched',
    cell.demonstratedCount + ' demonstrated',
    cell.observedCount + ' observed',
  ].join(', ');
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

export function DefenseMapSvg({ model, focusedVectorId, onFocusVector, onSelectCell }: Props) {
  const [hovered, setHovered] = useState<{
    cell: MapCell;
    slice: MapSlice;
    laneName: string;
  } | null>(null);
  const [tracedCloseCallId, setTracedCloseCallId] = useState<string>('');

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
          ? `Passed ${passedNames.join(', ')} (open circle); stopped at ${stoppedName} (filled circle).`
          : `Stopped immediately at ${stoppedName} (filled circle).`,
    };
  }, [traced, tracedStepByLayer, model.slices]);

  const visibleLanes = useMemo(
    () =>
      focusedVectorId
        ? model.lanes.filter((l) => l.faultVectorId === focusedVectorId)
        : model.lanes,
    [model.lanes, focusedVectorId],
  );

  const leftLabelWidth = Math.max(178, ...model.lanes.map((lane) => lane.name.length * 7 + 14));
  const topHeaderHeight = 52;
  const colWidth = Math.max(100, ...model.slices.map((slice) => slice.name.length * 7 + 10));
  const rowHeight = 64;
  const width = leftLabelWidth + model.slices.length * colWidth + 24;
  const height = topHeaderHeight + Math.max(visibleLanes.length, 1) * rowHeight + 24;

  const xScale = useMemo(
    () =>
      scaleBand<string>()
        .domain(model.slices.map((s) => s.layerId))
        .range([leftLabelWidth, width - 24])
        .paddingInner(0.24)
        .paddingOuter(0.08),
    [model.slices, width],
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

  const cellByKey = useMemo(() => {
    const m = new Map<string, MapCell>();
    for (const c of model.cells) {
      m.set(`${c.layerId}:${c.faultVectorId}`, c);
    }
    return m;
  }, [model.cells]);

  const sliceW = xScale.bandwidth();
  const laneH = yScale.bandwidth();

  return (
    <div>
      <p className="cc-muted">
        Read each row from left to right. A fraction shows how many cases passed a defense out of
        those that reached it. Select a cell to inspect the records.
      </p>
      <div className="cc-row" style={{ marginBottom: 8 }}>
        <span className="cc-muted">Focus lane:</span>
        <button
          type="button"
          className={`cc-btn ${focusedVectorId === null ? 'cc-btn-primary' : ''}`}
          aria-pressed={focusedVectorId === null}
          onClick={() => onFocusVector(null)}
        >
          All fault vectors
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
              setTracedCloseCallId(id);
              const found = traceable.find((c) => c.id === id);
              if (found?.faultVectorId) onFocusVector(found.faultVectorId);
            }}
          >
            <option value="">Show all aggregated beams</option>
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
                setTracedCloseCallId('');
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

      <div className="cc-svg-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          style={{
            display: 'block',
            width: '100%',
            height: 'auto',
            minWidth: Math.ceil(width * 0.9),
            maxWidth: width,
          }}
          role="group"
          aria-label="Defense map Swiss cheese view"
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
                    : `${slice.stoppedCount} stopped`}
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
                  <title>{`${beam.count} close calls passed through`}</title>
                </line>
              );
            })}

          {/* Fault vector lane rows & cells */}
          {visibleLanes.map((lane) => {
            const y = yScale(lane.faultVectorId) ?? 0;
            return (
              <g key={lane.faultVectorId}>
                {/* Lane label */}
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

                {/* Cells across slices */}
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

                  return (
                    <g
                      key={`${slice.layerId}:${lane.faultVectorId}`}
                      className="cc-svg-cell"
                      opacity={isDimmedByTrace ? 0.35 : 1}
                      role="button"
                      tabIndex={0}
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
                      {/* Solid slice surface */}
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
                          cell.protectionStatus === 'protection_lost'
                            ? token('color.border.danger')
                            : token('color.border')
                        }
                        strokeWidth={cell.protectionStatus === 'protection_lost' ? 2 : 1}
                      />

                      {/* Measured hole (surface opening proportional to holeShare) */}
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

                      {/* Count / label inside cell */}
                      <text
                        x={x + sliceW / 2}
                        y={y + laneH / 2 + 4}
                        textAnchor="middle"
                        fontSize={isHatched ? '9' : '11'}
                        fontWeight="600"
                        fill={token('color.text')}
                      >
                        {cell.reached === 0
                          ? '—'
                          : isHatched
                            ? 'too few to size'
                            : slice.isUsersSlice
                              ? `${cell.stopped}`
                              : `${cell.passed}/${cell.reached}`}
                      </text>

                      {/* Protection status dot (top-left) */}
                      {cell.protectionStatus !== 'unverified' ? (
                        <circle
                          cx={x + 8}
                          cy={y + 8}
                          r={4}
                          fill={statusTokenColor(cell.protectionStatus)}
                        />
                      ) : null}

                      {/* Patched corner mark (top-right, drawn separately from hole) */}
                      {cell.patchedCount > 0 ? (
                        <polygon
                          points={`${x + sliceW - 12},${y} ${x + sliceW},${y} ${x + sliceW},${y + 12}`}
                          fill={token('color.border.accent.blue')}
                        />
                      ) : null}

                      {/* Demonstrated badge (bottom-right, separate from hole) */}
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

                      {/* Observed badge (bottom-left, separate from hole) */}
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

                      {/* Single-close-call trace marker: open circle = passed, filled circle = stopped */}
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

      {/* Live readout & legend */}
      <div className="cc-toolbar" style={{ marginTop: 8, marginBottom: 0 }} aria-live="polite">
        <div className="cc-muted">
          {hovered
            ? describeCell(hovered.cell, hovered.slice, hovered.laneName)
            : 'Hover over or focus a cell for exact counts.'}
        </div>
        <div className="cc-row cc-muted">
          <span>
            Counts recorded close calls only. Silent catches by tests and CI are undercounted.
          </span>
          <span>Corner mark: Patched</span>
          <span>D: Demonstrated</span>
          <span>O: Observed</span>
          <span>Open circle: passed defense</span>
          <span>Filled circle: stopped by defense</span>
          <span>Hatched: too few to size</span>
        </div>
      </div>
    </div>
  );
}
