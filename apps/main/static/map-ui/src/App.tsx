import React, { useCallback, useEffect, useRef, useState } from 'react';
import { realtime, view } from '@forge/bridge';
import { invokeResolver } from './bridge.js';
import { useRequest } from './useRequest.js';
import type { GetCellResponse, GetExcludePersonResponse, MapModel } from '@close-call/contracts';
import { DefenseMapSvg, describeCell } from './components/DefenseMapSvg.js';
import { CellDrillDown } from './components/CellDrillDown.js';
import { HoleDetailView, type HoleSection } from './components/HoleDetailView.js';
import { CallbacksView } from './components/CallbacksView.js';
import { PatternTimelineView } from './components/PatternTimelineView.js';
import { ProtectionEffectivenessView } from './components/ProtectionEffectivenessView.js';
import { IntelligenceView } from './components/IntelligenceView.js';
import { OnboardingAndPrivacyView, WelcomeHero } from './components/OnboardingAndPrivacyView.js';
import { RetryNotice, ScrollTable } from './components/Feedback.js';
import {
  getSampleCell,
  SAMPLE_CALLBACK_DRAFTS,
  SAMPLE_CALLBACK_INBOX,
  SAMPLE_DECISION_DRIFT,
  SAMPLE_DEPENDENCY_INTELLIGENCE,
  SAMPLE_EFFECTIVENESS,
  SAMPLE_HOLE_INVENTORY_ID,
  SAMPLE_HOLE_PAYMENT_ID,
  SAMPLE_INVENTORY_HOLE,
  SAMPLE_MAP_MODEL,
  SAMPLE_PAYMENT_HOLE,
  SAMPLE_PENDING_PAIRS,
  SAMPLE_PRIVACY,
  SAMPLE_READINESS,
  SAMPLE_RECORDED_RUNS,
  SAMPLE_TIMELINE,
  SAMPLE_VERIFICATION_MATRIX,
  SAMPLE_WORKSPACE_PROJECT_ID,
} from './sampleWorkspace.js';

const tabs = [
  ['map', 'Defense map'],
  ['hole', 'Holes & exercise'],
  ['callbacks', 'Callbacks'],
  ['intelligence', 'Dependencies & drift'],
  ['readiness', 'Quick start & privacy'],
] as const;
type ActiveTab = (typeof tabs)[number][0];

async function currentProject() {
  const { extension } = await view.getContext();
  const project = extension?.['project'] as { key?: string; id?: string | number } | undefined;
  const key = project?.key?.trim() || String(project?.id ?? '').trim();
  if (!key) throw new Error('Project context unavailable');
  return key;
}

export function App() {
  const context = useRequest(currentProject);
  const liveProjectId = context.data;
  const [workspaceMode, setWorkspaceMode] = useState<'live' | 'sample'>('live');
  const isSample = workspaceMode === 'sample';
  const projectId = isSample ? SAMPLE_WORKSPACE_PROJECT_ID : liveProjectId;

  const [tab, setTab] = useState<ActiveTab>('map');
  const [viewMode, setViewMode] = useState<'svg' | 'table' | 'effectiveness'>('svg');
  const [windowDays, setWindowDays] = useState(90);
  const [focusedVectorId, setFocusedVectorId] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ layerId: string; faultVectorId: string } | null>(
    null,
  );
  const [detail, setDetail] = useState<{ holeId: string; section: HoleSection } | null>(null);
  const [excludeCatcherKey, setExcludeCatcherKey] = useState('');
  const [liveSync, setLiveSync] = useState(false);
  const [slowStartup, setSlowStartup] = useState(false);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const lastCell = useRef<HTMLElement | SVGElement | null>(null);

  useEffect(() => {
    void view.theme.enable().catch(() => undefined);
  }, []);

  const enterSampleWorkspace = () => {
    setWorkspaceMode('sample');
    setLiveSync(false);
    setSelection(null);
    setDetail(null);
    setExcludeCatcherKey('');
    setFocusedVectorId(null);
    setViewMode('svg');
    setTab('map');
  };

  const exitSampleWorkspace = () => {
    setWorkspaceMode('live');
    setSelection(null);
    setDetail(null);
    setExcludeCatcherKey('');
    setFocusedVectorId(null);
    setViewMode('svg');
    setTab('map');
  };

  // STRICT DATA-ACCESS BOUNDARY: In read-only sample mode, ZERO Forge resolvers or Realtime subscriptions execute.
  const getMap = useCallback(
    () => invokeResolver<MapModel>('getDefenseMap', { projectId: liveProjectId, windowDays }),
    [liveProjectId, windowDays],
  );
  const map = useRequest(!isSample && liveProjectId ? getMap : null);
  const model = isSample ? SAMPLE_MAP_MODEL : map.data;

  useEffect(() => {
    if (isSample || !map.loading) {
      setSlowStartup(false);
      return;
    }
    const timer = setTimeout(() => setSlowStartup(true), 3000);
    return () => clearTimeout(timer);
  }, [isSample, map.loading]);

  // Optional Forge Realtime subscription (#1): strictly disabled in read-only sample mode.
  useEffect(() => {
    if (isSample || !liveSync || !liveProjectId) return;
    let disposed = false;
    let unsub: (() => Promise<void>) | null = null;
    void invokeResolver<{ channel: string; realtimeToken: string | null }>(
      'getProjectRealtimeToken',
      { projectId: liveProjectId },
    )
      .then((sub) => {
        if (disposed || !sub.channel) return;
        return realtime
          .subscribeGlobal(
            sub.channel,
            () => {
              if (!disposed) map.retry();
            },
            sub.realtimeToken ? { token: sub.realtimeToken } : undefined,
          )
          .then((handle) => {
            if (disposed) void handle.unsubscribe().catch(() => undefined);
            else unsub = () => handle.unsubscribe();
          });
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      if (unsub) void unsub().catch(() => undefined);
    };
  }, [isSample, liveSync, liveProjectId]);

  const getCell = useCallback(
    () =>
      invokeResolver<GetCellResponse>('getCell', {
        projectId: liveProjectId,
        windowDays,
        ...selection,
      }),
    [liveProjectId, windowDays, selection],
  );
  const cellReq = useRequest(!isSample && model && selection ? getCell : null);
  const cellData = isSample
    ? selection
      ? getSampleCell(selection.layerId, selection.faultVectorId)
      : null
    : cellReq.data;

  const getExposure = useCallback(
    () =>
      invokeResolver<GetExcludePersonResponse>('getExcludePersonView', {
        projectId: liveProjectId,
        windowDays,
        catcherKey: excludeCatcherKey,
      }),
    [liveProjectId, windowDays, excludeCatcherKey],
  );
  const exposure = useRequest(!isSample && model?.viewerInTeam && excludeCatcherKey ? getExposure : null);
  const excludeView = isSample ? null : exposure.data;

  const handleSelectCell = (
    layerId: string,
    faultVectorId: string,
    origin: HTMLElement | SVGElement,
  ) => {
    lastCell.current = origin;
    setSelection({ layerId, faultVectorId });
  };

  const activateTab = (next: ActiveTab) => {
    setTab(next);
    tabButtons.current[tabs.findIndex(([id]) => id === next)]?.focus();
  };

  const openHole = (holeId: string, section: HoleSection = 'detail') => {
    setDetail({ holeId, section });
    activateTab('hole');
  };

  const refreshMap = () => {
    setSelection(null);
    setExcludeCatcherKey('');
    setFocusedVectorId(null);
    if (!isSample) map.retry();
  };

  const sampleHoleForDetail =
    detail?.holeId === SAMPLE_HOLE_INVENTORY_ID
      ? SAMPLE_INVENTORY_HOLE
      : detail?.holeId === SAMPLE_HOLE_PAYMENT_ID
        ? SAMPLE_PAYMENT_HOLE
        : detail?.holeId
          ? SAMPLE_PAYMENT_HOLE
          : null;

  return (
    <main className="cc-page">
      {isSample ? (
        <div
          role="region"
          aria-label="Read-only example workspace notice"
          className="cc-banner"
          style={{ marginBottom: 12 }}
        >
          <div className="cc-toolbar" style={{ marginBottom: 0 }}>
            <div className="cc-row">
              <span className="cc-lozenge cc-lozenge-info">Read-only example workspace</span>
              <span>
                Exploring isolated sample fixtures with zero project provisioning, SQL writes, LLM
                calls, or external requests. Sample counts never appear in live reporting.
              </span>
            </div>
            <button
              type="button"
              className="cc-btn cc-btn-primary"
              onClick={exitSampleWorkspace}
            >
              Exit example workspace
            </button>
          </div>
        </div>
      ) : null}

      <header className="cc-header">
        <div>
          <h1 className="cc-title">
            Close Call{projectId ? ' — ' + projectId : ''}
          </h1>
          <p className="cc-subtitle">
            Recorded near misses, defense holes, and whether today&apos;s build still catches them.
          </p>
        </div>
        {tab === 'map' && projectId ? (
          <div className="cc-row">
            {model?.hasDemoData ? (
              <span className="cc-lozenge">
                {isSample ? 'Read-only sample' : 'Demo data'}
              </span>
            ) : null}
            {!isSample ? (
              <>
                <select
                  className="cc-select"
                  aria-label="Time window"
                  value={windowDays}
                  onChange={(e) => {
                    setWindowDays(Number(e.target.value));
                    setSelection(null);
                    setFocusedVectorId(null);
                    setExcludeCatcherKey('');
                  }}
                >
                  <option value={30}>Last 30 days</option>
                  <option value={90}>Last 90 days</option>
                  <option value={180}>Last 180 days</option>
                </select>
                <button
                  type="button"
                  className={`cc-btn ${liveSync ? 'cc-btn-primary' : ''}`}
                  aria-pressed={liveSync}
                  onClick={() => setLiveSync((v) => !v)}
                >
                  {liveSync ? 'Live updates on' : 'Follow live updates'}
                </button>
                <button type="button" className="cc-btn" disabled={map.loading} onClick={refreshMap}>
                  Refresh map
                </button>
              </>
            ) : (
              <span className="cc-muted">90-day isolated snapshot (read-only)</span>
            )}
          </div>
        ) : null}
      </header>

      <nav className="cc-tabs" role="tablist" aria-label="Close Call project views">
        {tabs.map(([id, title], index) => (
          <button
            key={id}
            ref={(node) => {
              tabButtons.current[index] = node;
            }}
            type="button"
            role="tab"
            className="cc-tab"
            id={'tab-' + id}
            aria-controls={'panel-' + id}
            tabIndex={tab === id ? 0 : -1}
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            onKeyDown={(event) => {
              const next = {
                ArrowRight: (index + 1) % tabs.length,
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              activateTab(tabs[next]![0]);
            }}
          >
            {title}
          </button>
        ))}
      </nav>

      {!isSample && tab !== 'hole' && context.failed ? (
        <>
          <RetryNotice retry={context.retry}>
            Open Close Call from a Jira project to load its records. You can still try a challenge
            or explore the complete read-only example workspace below.
          </RetryNotice>
          <WelcomeHero
            onTryChallenge={() => {
              setDetail(null);
              activateTab('hole');
            }}
            onExploreExample={enterSampleWorkspace}
            onOpenReadiness={() => activateTab('readiness')}
          />
        </>
      ) : null}
      {!isSample && tab !== 'hole' && context.loading ? (
        <p role="status">Loading project...</p>
      ) : null}

      <div role="tabpanel" id="panel-map" aria-labelledby="tab-map" hidden={tab !== 'map'}>
        {tab === 'map' ? (
          <>
            {!isSample && map.loading ? (
              <div role="status">
                <p className="cc-muted">Loading defense map...</p>
                {slowStartup ? (
                  <div className="cc-banner">
                    <div className="cc-toolbar" style={{ marginBottom: 0 }}>
                      <span>
                        Still finishing first-time setup or loading project records. On a fresh
                        installation, database initialization can take up to 30 seconds — you can
                        wait, retry, or open the read-only example workspace immediately.
                      </span>
                      <button
                        type="button"
                        className="cc-btn"
                        onClick={enterSampleWorkspace}
                      >
                        Explore a complete example
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            {!isSample && map.failed ? (
              <>
                <RetryNotice retry={map.retry}>
                  Could not load the defense map yet. On a new installation, first-time database
                  setup may still be finishing — wait a moment and try again, or verify Jira project
                  access.
                </RetryNotice>
                <WelcomeHero
                  onTryChallenge={() => {
                    setDetail(null);
                    activateTab('hole');
                  }}
                  onExploreExample={enterSampleWorkspace}
                  onOpenReadiness={() => activateTab('readiness')}
                />
              </>
            ) : null}

            {model ? (
              <>
                {/* Protection lost cards (prominent, above map) */}
                {model.protectionLostCards.map((card) => (
                  <div key={card.safeguardId} className="cc-panel">
                    <div className="cc-banner cc-banner-danger" style={{ marginBottom: 8 }}>
                      <div className="cc-row" style={{ marginBottom: 4 }}>
                        <strong>{card.headline}</strong>
                        {card.isDemo ? (
                          <span className="cc-lozenge">
                            {isSample ? 'Read-only sample' : 'Demo data'}
                          </span>
                        ) : null}
                      </div>
                      <div>
                        {card.selectionDiff.missing.length > 0 &&
                        card.selectionDiff.expected.length > 0
                          ? `The normal build skipped ${card.selectionDiff.missing.length} of ${card.selectionDiff.expected.length} expected tests. Compare runs to see which checks disappeared.`
                          : card.reason}
                      </div>
                      <div className="cc-muted" style={{ marginTop: 4 }}>
                        Last passing check {card.lastPassAt?.slice(0, 10) ?? '—'} · First observed
                        miss {card.firstMissAt?.slice(0, 10) ?? '—'}
                      </div>
                    </div>
                    <div className="cc-row">
                      <button
                        type="button"
                        className="cc-btn cc-btn-primary"
                        onClick={() => openHole(card.holeId, 'compare')}
                      >
                        Compare runs
                      </button>
                      <button
                        type="button"
                        className="cc-btn"
                        onClick={() => openHole(card.holeId, 'repair')}
                      >
                        Open repair
                      </button>
                      <button
                        type="button"
                        className="cc-btn"
                        onClick={() => openHole(card.holeId, 'replay')}
                      >
                        Replay after repair
                      </button>
                    </div>
                  </div>
                ))}

                {model.notices.includes('budget_exhausted') ? (
                  <div className="cc-banner cc-banner-warning">
                    Daily AI allowance reached. New suggestions use detection rules.
                  </div>
                ) : null}
                {model.notices.includes('graph_unavailable') ? (
                  <div className="cc-banner cc-banner-warning">
                    Couldn&apos;t check the Teamwork Graph; used Jira data.
                  </div>
                ) : null}
                {model.notices.includes('not_enough_data') ? (
                  <div className="cc-banner">
                    Not enough data yet ({model.totals.recordedCloseCalls} recorded close calls).
                    Showing raw counts instead of percentages.
                  </div>
                ) : null}
                {model.restrictedCount > 0 ? (
                  <div className="cc-banner">
                    {model.restrictedCount === 1
                      ? '1 close call from a restricted source'
                      : `${model.restrictedCount} close calls from restricted sources`}
                  </div>
                ) : null}

                {/* Key summary metrics */}
                <div className="cc-metrics-grid">
                  <div className="cc-metric">
                    <div className="cc-metric-value">{model.totals.recordedCloseCalls}</div>
                    <div className="cc-metric-label">Recorded close calls</div>
                  </div>
                  <div className="cc-metric">
                    <div className="cc-metric-value">{model.totals.escapes}</div>
                    <div className="cc-metric-label">Escapes (incidents & customer bugs)</div>
                  </div>
                  <div className="cc-metric">
                    <div className="cc-metric-value">{model.totals.openHoles}</div>
                    <div className="cc-metric-label">
                      Open holes ({model.totals.holesByLabel.patched} Patched ·{' '}
                      {model.totals.holesByLabel.demonstrated} Demonstrated ·{' '}
                      {model.totals.holesByLabel.observed} Observed)
                    </div>
                  </div>
                  <div className="cc-metric">
                    <div className="cc-metric-value">{model.totals.aiBlindSpots}</div>
                    <div className="cc-metric-label">
                      AI blind spots ({model.totals.agentAuthoredCount} agent-written)
                    </div>
                  </div>
                  {model.totals.catchConcentration ? (
                    <div className="cc-metric">
                      <div className="cc-metric-value">
                        {model.totals.catchConcentration.topCatcherCount} /{' '}
                        {model.totals.catchConcentration.totalAttributedSaves}
                      </div>
                      <div className="cc-metric-label">
                        First spotted by {model.totals.catchConcentration.topCatcherDisplay}
                        {model.totals.catchConcentration.flagged ? ' (high share)' : ''}
                        <div>Review workload can explain a high share.</div>
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* View toggle */}
                <div className="cc-panel">
                  <div className="cc-toolbar">
                    <h2 className="cc-section-title" style={{ marginBottom: 0 }}>
                      Defense map ({model.windowDays} days)
                    </h2>
                    <div className="cc-row">
                      <button
                        type="button"
                        className={`cc-btn ${viewMode === 'svg' ? 'cc-btn-primary' : ''}`}
                        aria-pressed={viewMode === 'svg'}
                        onClick={() => setViewMode('svg')}
                      >
                        Swiss cheese view
                      </button>
                      <button
                        type="button"
                        className={`cc-btn ${viewMode === 'table' ? 'cc-btn-primary' : ''}`}
                        aria-pressed={viewMode === 'table'}
                        onClick={() => setViewMode('table')}
                      >
                        Table view
                      </button>
                      <button
                        type="button"
                        className={`cc-btn ${viewMode === 'effectiveness' ? 'cc-btn-primary' : ''}`}
                        aria-pressed={viewMode === 'effectiveness'}
                        onClick={() => setViewMode('effectiveness')}
                      >
                        Protection effectiveness
                      </button>
                    </div>
                  </div>

                  {model.totals.recordedCloseCalls === 0 && model.totals.escapes === 0 ? (
                    <WelcomeHero
                      onTryChallenge={() => {
                        setDetail(null);
                        activateTab('hole');
                      }}
                      onExploreExample={enterSampleWorkspace}
                      onOpenReadiness={() => activateTab('readiness')}
                    />
                  ) : viewMode === 'svg' ? (
                    <DefenseMapSvg
                      model={model}
                      focusedVectorId={focusedVectorId}
                      onFocusVector={setFocusedVectorId}
                      onSelectCell={handleSelectCell}
                    />
                  ) : viewMode === 'effectiveness' ? (
                    <ProtectionEffectivenessView
                      projectId={projectId ?? null}
                      windowDays={windowDays}
                      overrideData={isSample ? SAMPLE_EFFECTIVENESS : null}
                      onOpenHole={openHole}
                    />
                  ) : (
                    <ScrollTable label="Defense map, passed / reached and current protection">
                      <thead>
                        <tr>
                          <th>Fault vector</th>
                          {model.slices.map((s) => (
                            <th key={s.layerId}>{s.name}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {model.lanes.map((lane) => (
                          <tr key={lane.faultVectorId}>
                            <th scope="row">{lane.name}</th>
                            {model.slices.map((s) => {
                              const c = model.cells.find(
                                (x) =>
                                  x.layerId === s.layerId && x.faultVectorId === lane.faultVectorId,
                              );
                              if (!c || c.reached === 0) return <td key={s.layerId}>—</td>;
                              return (
                                <td key={s.layerId}>
                                  <button
                                    type="button"
                                    className="cc-btn"
                                    aria-label={describeCell(c, s, lane.name)}
                                    onClick={(event) =>
                                      handleSelectCell(
                                        s.layerId,
                                        lane.faultVectorId,
                                        event.currentTarget,
                                      )
                                    }
                                  >
                                    {s.isUsersSlice
                                      ? `${c.stopped} escapes`
                                      : `${c.passed}/${c.reached}${c.sized ? '' : ' (too few to size)'}`}
                                    {!s.isUsersSlice ? (
                                      <span className="cc-cell-status">
                                        {c.protectionStatus.replaceAll('_', ' ')}
                                      </span>
                                    ) : null}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </ScrollTable>
                  )}
                </div>

                {/* Cell drill-down panel */}
                {!isSample && cellReq.failed ? (
                  <RetryNotice retry={cellReq.retry}>Could not load this cell.</RetryNotice>
                ) : null}
                <CellDrillDown
                  cell={cellData}
                  loading={!isSample && cellReq.loading}
                  onClose={() => {
                    setSelection(null);
                    lastCell.current?.focus();
                  }}
                  onOpenHole={openHole}
                />

                {/* Pattern history reconstruction timeline (#11, on-demand) */}
                {projectId && model.totals.recordedCloseCalls > 0 ? (
                  <PatternTimelineView
                    projectId={projectId}
                    faultVectorId={focusedVectorId}
                    windowDays={windowDays}
                    overrideData={isSample ? SAMPLE_TIMELINE : null}
                  />
                ) : null}

                {/* Team-only Exclude this person view */}
                {!isSample && model.viewerInTeam && model.catchersForExcludeView.length > 0 ? (
                  <div className="cc-panel">
                    <div className="cc-toolbar" style={{ marginBottom: 8 }}>
                      <div>
                        <h3 className="cc-section-title" style={{ marginBottom: 2 }}>
                          Exclude this person (team-only exposure view)
                        </h3>
                        <span className="cc-muted">
                          First spotted by one reviewer may reflect review workload. Shows saves
                          with no other recorded defense after them.
                        </span>
                      </div>
                      <select
                        className="cc-select"
                        aria-label="Select catcher for exposure view"
                        value={excludeCatcherKey}
                        onChange={(e) => setExcludeCatcherKey(e.target.value)}
                      >
                        <option value="">Select catcher...</option>
                        {model.catchersForExcludeView.map((c) => (
                          <option key={c.accountKey} value={c.accountKey}>
                            {c.displayName} ({c.saveCount} saves)
                          </option>
                        ))}
                      </select>
                    </div>

                    {exposure.loading ? <p role="status">Loading team exposure...</p> : null}
                    {exposure.failed ? (
                      <RetryNotice retry={exposure.retry}>
                        Could not load this team view.
                      </RetryNotice>
                    ) : null}
                    {excludeView ? (
                      <div>
                        <p className="cc-muted">{excludeView.disclaimer}</p>
                        <ScrollTable label="Exposure by fault vector">
                          <thead>
                            <tr>
                              <th>Fault vector</th>
                              <th>Saves first spotted by {excludeView.catcherDisplay}</th>
                              <th>No other recorded defense after it</th>
                            </tr>
                          </thead>
                          <tbody>
                            {excludeView.byFaultVector.map((row) => (
                              <tr key={row.faultVectorId}>
                                <td>{row.faultVectorName}</td>
                                <td>{row.savesByCatcher}</td>
                                <td>{row.noOtherRecordedDefenseAfter}</td>
                              </tr>
                            ))}
                          </tbody>
                        </ScrollTable>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
      </div>

      <div role="tabpanel" id="panel-hole" aria-labelledby="tab-hole" hidden={tab !== 'hole'}>
        {tab === 'hole' ? (
          <HoleDetailView
            holeId={detail?.holeId ?? (isSample ? SAMPLE_HOLE_PAYMENT_ID : null)}
            section={detail?.section ?? 'detail'}
            onBack={() => activateTab('map')}
            onEvidenceChange={refreshMap}
            readOnlySample={isSample}
            sampleHole={isSample ? (sampleHoleForDetail ?? SAMPLE_PAYMENT_HOLE) : null}
            sampleRuns={isSample ? SAMPLE_RECORDED_RUNS : null}
          />
        ) : null}
      </div>
      <div
        role="tabpanel"
        id="panel-callbacks"
        aria-labelledby="tab-callbacks"
        hidden={tab !== 'callbacks'}
      >
        {tab === 'callbacks' && projectId ? (
          <CallbacksView
            projectId={isSample ? 'EXAMPLE-REFUNDS' : projectId}
            readOnlySample={isSample}
            sampleData={
              isSample
                ? {
                    inbox: SAMPLE_CALLBACK_INBOX,
                    drafts: SAMPLE_CALLBACK_DRAFTS,
                    pendingPairs: SAMPLE_PENDING_PAIRS,
                  }
                : null
            }
          />
        ) : null}
      </div>
      <div
        role="tabpanel"
        id="panel-intelligence"
        aria-labelledby="tab-intelligence"
        hidden={tab !== 'intelligence'}
      >
        {tab === 'intelligence' && projectId ? (
          <IntelligenceView
            projectId={projectId}
            readOnlySample={isSample}
            sampleData={
              isSample
                ? {
                    deps: SAMPLE_DEPENDENCY_INTELLIGENCE,
                    matrix: SAMPLE_VERIFICATION_MATRIX,
                    drift: SAMPLE_DECISION_DRIFT,
                  }
                : null
            }
          />
        ) : null}
      </div>
      <div
        role="tabpanel"
        id="panel-readiness"
        aria-labelledby="tab-readiness"
        hidden={tab !== 'readiness'}
      >
        {tab === 'readiness' ? (
          <OnboardingAndPrivacyView
            projectId={projectId ?? null}
            readOnlySample={isSample}
            sampleData={
              isSample
                ? {
                    readiness: SAMPLE_READINESS,
                    privacy: SAMPLE_PRIVACY,
                  }
                : null
            }
            onTryChallenge={() => {
              setDetail(null);
              activateTab('hole');
            }}
            onExploreExample={enterSampleWorkspace}
            onExploreMap={() => {
              if (isSample) exitSampleWorkspace();
              else activateTab('map');
            }}
          />
        ) : null}
      </div>
    </main>
  );
}
