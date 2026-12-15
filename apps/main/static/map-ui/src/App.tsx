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
  getSampleCaseBundle,
  getSampleCell,
  SAMPLE_CALLBACK_DRAFTS,
  SAMPLE_CALLBACK_INBOX,
  SAMPLE_DECISION_DRIFT,
  SAMPLE_DEPENDENCY_INTELLIGENCE,
  SAMPLE_EFFECTIVENESS,
  SAMPLE_MAP_MODEL,
  SAMPLE_PENDING_PAIRS,
  SAMPLE_PRIVACY,
  SAMPLE_READINESS,
  SAMPLE_TIMELINE,
  SAMPLE_VERIFICATION_MATRIX,
  SAMPLE_WORKSPACE_PROJECT_ID,
} from './sampleWorkspace.js';

const tabs = [
  ['map', 'Defense map'],
  ['hole', 'Protection gaps & exercise'],
  ['callbacks', 'Team requests'],
  ['intelligence', 'Changes at risk'],
  ['readiness', 'Setup & privacy'],
] as const;
type ActiveTab = (typeof tabs)[number][0];

const VALID_JIRA_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;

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
  const [tracedCloseCallId, setTracedCloseCallId] = useState<string>('');
  const [selection, setSelection] = useState<{ layerId: string; faultVectorId: string } | null>(
    null,
  );
  const [detail, setDetail] = useState<{ holeId: string; section: HoleSection } | null>(null);
  const [returnToComparison, setReturnToComparison] = useState<{
    holeId: string;
    section: HoleSection;
  } | null>(null);
  const [excludeCatcherKey, setExcludeCatcherKey] = useState('');
  const [liveSync, setLiveSync] = useState(false);
  const [liveSyncState, setLiveSyncState] = useState<
    'off' | 'connecting' | 'connected' | 'disconnected'
  >('off');
  const [slowStartup, setSlowStartup] = useState(false);
  const [focusReadinessToken, setFocusReadinessToken] = useState(0);

  const savedBeforeSample = useRef<{
    windowDays: number;
    viewMode: 'svg' | 'table' | 'effectiveness';
    tab: ActiveTab;
  }>({ windowDays: 90, viewMode: 'svg', tab: 'map' });
  const savedMapScrollY = useRef<number>(0);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const lastCell = useRef<HTMLElement | SVGElement | null>(null);
  const cellPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    void view.theme.enable().catch(() => undefined);
  }, []);

  const enterSampleWorkspace = () => {
    savedBeforeSample.current = { windowDays, viewMode, tab };
    setWorkspaceMode('sample');
    setLiveSync(false);
    setLiveSyncState('off');
    setSelection(null);
    setDetail(null);
    setReturnToComparison(null);
    setExcludeCatcherKey('');
    setFocusedVectorId(null);
    setTracedCloseCallId('');
    setViewMode('svg');
    setTab('map');
  };

  const exitSampleWorkspace = (nextTab?: ActiveTab) => {
    const prev = savedBeforeSample.current;
    setWorkspaceMode('live');
    setSelection(null);
    setDetail(null);
    setReturnToComparison(null);
    setExcludeCatcherKey('');
    setFocusedVectorId(null);
    setTracedCloseCallId('');
    setWindowDays(prev.windowDays);
    setViewMode(prev.viewMode);
    const targetTab = nextTab ?? 'map';
    setTab(targetTab);
    if (targetTab === 'readiness') {
      setFocusReadinessToken((n) => n + 1);
    } else {
      tabButtons.current[tabs.findIndex(([id]) => id === targetTab)]?.focus();
    }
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

  // Optional Forge Realtime subscription: strictly disabled in sample mode; only shows Connected after subscribe succeeds.
  useEffect(() => {
    if (isSample || !liveSync || !liveProjectId) {
      setLiveSyncState('off');
      return;
    }
    let disposed = false;
    let unsub: (() => Promise<void>) | null = null;
    setLiveSyncState('connecting');
    void invokeResolver<{ channel: string; realtimeToken: string | null }>(
      'getProjectRealtimeToken',
      { projectId: liveProjectId },
    )
      .then((sub) => {
        if (disposed) return;
        if (!sub?.channel) {
          setLiveSyncState('disconnected');
          return;
        }
        return realtime
          .subscribeGlobal(
            sub.channel,
            () => {
              if (!disposed) map.retry();
            },
            sub.realtimeToken ? { token: sub.realtimeToken } : undefined,
          )
          .then((handle) => {
            if (disposed) {
              void handle.unsubscribe().catch(() => undefined);
            } else {
              unsub = () => handle.unsubscribe();
              setLiveSyncState('connected');
            }
          });
      })
      .catch(() => {
        if (!disposed) setLiveSyncState('disconnected');
      });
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
  const exposure = useRequest(
    !isSample && model?.viewerInTeam && excludeCatcherKey ? getExposure : null,
  );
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
    if (next !== 'callbacks') setReturnToComparison(null);
    tabButtons.current[tabs.findIndex(([id]) => id === next)]?.focus();
  };

  const openReadiness = () => {
    setFocusReadinessToken((n) => n + 1);
    setTab('readiness');
  };

  const openHole = (holeId: string, section: HoleSection = 'detail') => {
    if (typeof window !== 'undefined') savedMapScrollY.current = window.scrollY ?? 0;
    setDetail({ holeId, section });
    setReturnToComparison(null);
    activateTab('hole');
  };

  const returnToMapFromHole = () => {
    activateTab('map');
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, savedMapScrollY.current);
    }
    lastCell.current?.focus();
  };

  const openRefundsFromComparison = () => {
    if (detail) {
      setReturnToComparison(detail);
    }
    setTab('callbacks');
  };

  const refreshMap = () => {
    setSelection(null);
    setExcludeCatcherKey('');
    setFocusedVectorId(null);
    setTracedCloseCallId('');
    if (!isSample) map.retry();
  };

  // Strictly match selected sample hole by ID — never silently fall back to Payments.
  const sampleBundle = isSample && detail?.holeId ? getSampleCaseBundle(detail.holeId) : null;

  const isEmptyProject = Boolean(
    model && model.totals.recordedCloseCalls === 0 && model.totals.escapes === 0,
  );
  const visibleTableLanes = model
    ? focusedVectorId
      ? model.lanes.filter((l) => l.faultVectorId === focusedVectorId)
      : model.lanes
    : [];

  return (
    <main className="cc-page">
      {isSample ? (
        <div
          role="region"
          aria-label="Read-only example notice"
          className="cc-sample-bar"
        >
          <div className="cc-row">
            <span className="cc-lozenge cc-lozenge-info">Read-only example</span>
            <span>Practice here without changing your project.</span>
          </div>
          <button
            type="button"
            className="cc-btn cc-btn-primary"
            onClick={() => exitSampleWorkspace('map')}
          >
            Exit example
          </button>
        </div>
      ) : null}

      <header className="cc-header">
        <div className="cc-row">
          <h1 className="cc-title">
            Close Call{projectId ? ' / ' + projectId : ''}
          </h1>
          {model?.hasDemoData && !isSample ? <span className="cc-lozenge">Demo data</span> : null}
        </div>
        <div className="cc-row">
          {tab === 'map' && projectId && model && !isEmptyProject ? (
            !isSample ? (
              <>
                <select
                  className="cc-select"
                  aria-label="Time window"
                  value={windowDays}
                  onChange={(e) => {
                    setWindowDays(Number(e.target.value));
                    setSelection(null);
                    setFocusedVectorId(null);
                    setTracedCloseCallId('');
                    setExcludeCatcherKey('');
                  }}
                >
                  <option value={30}>Last 30 days</option>
                  <option value={90}>Last 90 days</option>
                  <option value={180}>Last 180 days</option>
                </select>
                <button
                  type="button"
                  className={`cc-btn ${liveSyncState === 'connected' ? 'cc-btn-primary' : ''}`}
                  aria-pressed={liveSync}
                  onClick={() => setLiveSync((v) => !v)}
                >
                  {liveSyncState === 'connected'
                    ? 'Live updates: Connected'
                    : liveSyncState === 'connecting'
                      ? 'Connecting updates...'
                      : liveSyncState === 'disconnected'
                        ? 'Live updates unavailable'
                        : 'Follow live updates'}
                </button>
                <button type="button" className="cc-btn" disabled={map.loading} onClick={refreshMap}>
                  Refresh
                </button>
              </>
            ) : (
              <span className="cc-muted">90-day example snapshot</span>
            )
          ) : (
            <button type="button" className="cc-btn" onClick={openReadiness}>
              Setup &amp; privacy
            </button>
          )}
        </div>
      </header>

      {/* Primary project navigation (accessible tabs with arrow keys + compact narrow select) */}
      <nav className="cc-tabs-wrap" aria-label="Close Call project views">
        <div className="cc-tabs" role="tablist" aria-label="Close Call project views">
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
              onClick={() => {
                if (id === 'readiness') openReadiness();
                else activateTab(id);
              }}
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
        </div>
      </nav>

      {!isSample && tab !== 'hole' && context.failed ? (
        <>
          <RetryNotice retry={context.retry}>
            Open Close Call from a Jira project to load its records. You can still explore the
            read-only example or try a challenge below.
          </RetryNotice>
          <WelcomeHero
            onTryChallenge={() => {
              setDetail(null);
              activateTab('hole');
            }}
            onExploreExample={enterSampleWorkspace}
            onOpenReadiness={openReadiness}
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
                        Still finishing first-time setup or loading project records (up to 30
                        seconds on a fresh installation). You can wait, refresh now, or explore the
                        read-only example immediately.
                      </span>
                      <div className="cc-row">
                        <button
                          type="button"
                          className="cc-btn cc-btn-primary"
                          onClick={enterSampleWorkspace}
                        >
                          Explore a complete example
                        </button>
                        <button type="button" className="cc-btn" onClick={map.retry}>
                          Refresh now
                        </button>
                      </div>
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
                  onOpenReadiness={openReadiness}
                />
              </>
            ) : null}

            {model && isEmptyProject ? (
              <>
                {/* Real start screen for an empty project: primary action visible immediately above the fold */}
                <WelcomeHero
                  onTryChallenge={() => {
                    setDetail(null);
                    activateTab('hole');
                  }}
                  onExploreExample={enterSampleWorkspace}
                  onOpenReadiness={openReadiness}
                />

                {model.restrictedCount > 0 ? (
                  <div className="cc-banner" role="status">
                    {model.restrictedCount === 1
                      ? '1 close call from a restricted source'
                      : `${model.restrictedCount} close calls from restricted sources`}
                    . No viewer-accessible close calls are recorded in this {model.windowDays}-day
                    window.
                  </div>
                ) : (
                  <div className="cc-row cc-muted" style={{ marginBottom: 12 }}>
                    <span>No close calls recorded in {projectId} over the last {model.windowDays} days.</span>
                    {!isSample && windowDays < 180 ? (
                      <button
                        type="button"
                        className="cc-btn"
                        onClick={() => setWindowDays(180)}
                      >
                        Check last 180 days
                      </button>
                    ) : null}
                  </div>
                )}

                {model.notices.includes('budget_exhausted') ? (
                  <div className="cc-banner cc-banner-warning">
                    Daily AI allowance reached. New suggestions use detection rules.
                  </div>
                ) : null}

                {model.notices.includes('graph_unavailable') ? (
                  <p className="cc-muted" style={{ marginTop: 4 }}>
                    Integration note: Couldn&apos;t check the Teamwork Graph; used Jira data.
                  </p>
                ) : null}
              </>
            ) : model ? (
              <>
                {/* Live sync disconnected recovery notice */}
                {!isSample && liveSyncState === 'disconnected' ? (
                  <div className="cc-banner cc-banner-warning" role="status">
                    <div className="cc-toolbar" style={{ marginBottom: 0 }}>
                      <span>Live updates could not connect. Refresh manually to load changes.</span>
                      <button type="button" className="cc-btn" onClick={refreshMap}>
                        Refresh now
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Protection lost cards (highest priority, above supporting metrics) */}
                {model.protectionLostCards.map((card) => {
                  const hasLiveJiraRepair = Boolean(
                    !isSample && card.repairArtifactRef && VALID_JIRA_KEY.test(card.repairArtifactRef),
                  );
                  return (
                    <div key={card.safeguardId} className="cc-panel">
                      <div className="cc-banner cc-banner-danger" style={{ marginBottom: 8 }}>
                        <div className="cc-row" style={{ marginBottom: 4 }}>
                          <strong>{card.headline}</strong>
                          {card.isDemo ? (
                            <span className="cc-lozenge">
                              {isSample ? 'Read-only example' : 'Demo data'}
                            </span>
                          ) : null}
                        </div>
                        <div>
                          {card.selectionDiff.missing.length > 0 &&
                          card.selectionDiff.expected.length > 0
                            ? `Only ${card.selectionDiff.selected.length} of ${card.selectionDiff.expected.length} expected tests ran in the normal build. Compare runs to see which checks disappeared.`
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
                          {hasLiveJiraRepair ? 'Open repair' : 'Review repair steps'}
                        </button>
                        <button
                          type="button"
                          className="cc-btn"
                          onClick={() => openHole(card.holeId, 'replay')}
                        >
                          {isSample || card.isDemo
                            ? 'View recorded repair'
                            : 'How to rerun in Bitbucket'}
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Required notices (concise, contextual) */}
                {model.notices.includes('budget_exhausted') ? (
                  <div className="cc-banner cc-banner-warning">
                    Daily AI allowance reached. New suggestions use detection rules.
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
                    <div className="cc-metric-label">Escapes (incidents &amp; customer bugs)</div>
                  </div>
                  <div className="cc-metric">
                    <div className="cc-metric-value">{model.totals.openHoles}</div>
                    <div className="cc-metric-label">
                      Protection gaps ({model.totals.holesByLabel.patched} Patched ·{' '}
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

                {model.notices.includes('not_enough_data') ||
                model.notices.includes('graph_unavailable') ? (
                  <div className="cc-muted" style={{ marginBottom: 12 }}>
                    {model.notices.includes('not_enough_data') ? (
                      <div>
                        Not enough data yet ({model.totals.recordedCloseCalls} recorded close
                        calls): showing raw counts instead of percentages.
                      </div>
                    ) : null}
                    {model.notices.includes('graph_unavailable') ? (
                      <div>Couldn&apos;t check the Teamwork Graph; used Jira data.</div>
                    ) : null}
                  </div>
                ) : null}

                {/* Map / Table / Effectiveness panel */}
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
                        Map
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

                  {viewMode === 'svg' ? (
                    <DefenseMapSvg
                      model={model}
                      focusedVectorId={focusedVectorId}
                      onFocusVector={setFocusedVectorId}
                      selectedCell={selection}
                      tracedCloseCallId={tracedCloseCallId}
                      onTraceCloseCall={setTracedCloseCallId}
                      onSelectCell={handleSelectCell}
                      onJumpToDetails={() => {
                        if (cellPanelRef.current && typeof cellPanelRef.current.scrollIntoView === 'function') {
                          cellPanelRef.current.scrollIntoView({ block: 'start' });
                        }
                      }}
                    />
                  ) : viewMode === 'effectiveness' ? (
                    <ProtectionEffectivenessView
                      projectId={projectId ?? null}
                      windowDays={windowDays}
                      readOnlySample={isSample}
                      overrideData={isSample ? SAMPLE_EFFECTIVENESS : null}
                      onOpenHole={openHole}
                    />
                  ) : (
                    <div>
                      <div className="cc-row" style={{ marginBottom: 8 }}>
                        <span className="cc-muted">Filter by risk:</span>
                        <button
                          type="button"
                          className={`cc-btn ${focusedVectorId === null ? 'cc-btn-primary' : ''}`}
                          aria-pressed={focusedVectorId === null}
                          onClick={() => setFocusedVectorId(null)}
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
                              setFocusedVectorId(
                                focusedVectorId === lane.faultVectorId ? null : lane.faultVectorId,
                              )
                            }
                          >
                            {lane.name} ({lane.totalCount})
                          </button>
                        ))}
                      </div>
                      <ScrollTable label="Defense map table: slipped through vs caught and current protection">
                        <thead>
                          <tr>
                            <th>Risk type</th>
                            {model.slices.map((s) => (
                              <th key={s.layerId}>{s.name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {visibleTableLanes.map((lane) => (
                            <tr key={lane.faultVectorId}>
                              <th scope="row">{lane.name}</th>
                              {model.slices.map((s) => {
                                const c = model.cells.find(
                                  (x) =>
                                    x.layerId === s.layerId &&
                                    x.faultVectorId === lane.faultVectorId,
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
                                        : c.passed > 0
                                          ? `${c.passed} slipped (${c.stopped} caught of ${c.reached})${c.sized ? '' : ' · too few to size'}`
                                          : `${c.stopped} caught of ${c.reached}${c.sized ? '' : ' · too few to size'}`}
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
                    </div>
                  )}
                </div>

                {/* Cell drill-down panel */}
                <div ref={cellPanelRef}>
                  {!isSample && cellReq.failed ? (
                    <RetryNotice retry={cellReq.retry}>Could not load this cell.</RetryNotice>
                  ) : null}
                  <CellDrillDown
                    cell={cellData}
                    loading={!isSample && cellReq.loading}
                    readOnlySample={isSample}
                    onClose={() => {
                      setSelection(null);
                      lastCell.current?.focus();
                    }}
                    onOpenHole={openHole}
                  />
                </div>

                {/* Pattern history reconstruction timeline */}
                {projectId && model.totals.recordedCloseCalls > 0 ? (
                  <PatternTimelineView
                    projectId={projectId}
                    faultVectorId={focusedVectorId}
                    windowDays={windowDays}
                    readOnlySample={isSample}
                    overrideData={isSample ? SAMPLE_TIMELINE : null}
                  />
                ) : null}

                {/* Quick entry to read-only example from populated live projects */}
                {!isSample ? (
                  <div className="cc-row cc-muted" style={{ marginBottom: 16 }}>
                    <span>Want a guided walkthrough without touching this project?</span>
                    <button type="button" className="cc-btn" onClick={enterSampleWorkspace}>
                      Explore a complete example
                    </button>
                  </div>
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
                        <ScrollTable label="Exposure by risk type">
                          <thead>
                            <tr>
                              <th>Risk type</th>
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
            key={detail?.holeId ?? 'challenge-home'}
            holeId={detail?.holeId ?? null}
            section={detail?.section ?? 'detail'}
            onBack={returnToMapFromHole}
            onEvidenceChange={refreshMap}
            onOpenRefundsException={openRefundsFromComparison}
            readOnlySample={isSample}
            sampleHole={sampleBundle?.hole ?? null}
            sampleRuns={sampleBundle?.runs ?? null}
            sampleInvestigation={sampleBundle?.investigation ?? null}
            sampleExerciseDomain={sampleBundle?.exerciseDomain ?? null}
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
          <>
            {returnToComparison ? (
              <div className="cc-banner" role="region" aria-label="Perspective switch notice">
                <div className="cc-toolbar" style={{ marginBottom: 0 }}>
                  <span>
                    <strong>Viewing from Refunds&apos; perspective:</strong> Inspect why the
                    one-capture-per-order fix conflicts with Refunds&apos; split-shipment policy.
                  </span>
                  <button
                    type="button"
                    className="cc-btn"
                    onClick={() => {
                      const prev = returnToComparison;
                      setReturnToComparison(null);
                      openHole(prev.holeId, prev.section);
                    }}
                  >
                    ← Back to Billing comparison
                  </button>
                </div>
              </div>
            ) : null}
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
          </>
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
            focusReadinessToken={focusReadinessToken}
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
            onExitAndCheckSetup={() => exitSampleWorkspace('readiness')}
          />
        ) : null}
      </div>
    </main>
  );
}
