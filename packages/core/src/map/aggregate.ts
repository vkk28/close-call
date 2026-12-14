import type {
  FaultVectorConfig,
  GetExcludePersonResponse,
  LayerConfig,
  MapBeam,
  MapCell,
  MapLane,
  MapModel,
  MapNotice,
  MapSlice,
  PathStep,
  ProtectionLostCard,
  ProtectionStatus,
} from '@close-call/contracts';
import { formatCatcherDisplay } from '../trust/rules.js';

export const USERS_SLICE_ID = '01CCSLICE_USERS_0000000000';

export interface AggregateCloseCallInput {
  id: string;
  areaId: string | null;
  faultVectorId: string | null;
  impactClass: string;
  saveLayerId: string | null;
  path: PathStep[];
  agentAuthored: boolean;
  aiReviewPassed: boolean | null;
  catcherKey: string | null; // accountId or demo_catcher_name key
  catcherName: string | null;
  catcherHidden: boolean;
  confidential: boolean;
  isDemo: boolean;
  demoCatcherName: string | null;
}

export interface AggregateEscapeInput {
  id: string;
  areaId: string | null;
  faultVectorId: string | null;
  hasForeshadowing: boolean;
  isDemo: boolean;
}

export interface AggregateHoleInput {
  id: string;
  closeCallId: string;
  layerId: string;
  areaId: string | null;
  faultVectorId: string | null;
  patchedAt: string | null;
  demonstratedAt: string | null;
  observedAt: string | null;
  safeguardStatuses: ProtectionStatus[];
  isDemo: boolean;
}

export interface AggregateMapParams {
  projectId: string;
  areaId: string | null;
  areaName: string | null;
  windowDays: number;
  minCellCount: number;
  minMapCount: number;
  concentrationThreshold: number;
  layers: LayerConfig[];
  faultVectors: FaultVectorConfig[];
  closeCalls: AggregateCloseCallInput[];
  escapes: AggregateEscapeInput[];
  holes: AggregateHoleInput[];
  protectionLostCards: ProtectionLostCard[];
  restrictedCount: number;
  viewerInTeam: boolean;
  graphUnavailable?: boolean;
  budgetExhausted?: boolean;
  includeMinor?: boolean;
  topCatcherReviewSharePercent?: number | null;
}

const STATUS_SEVERITY: Record<ProtectionStatus, number> = {
  protection_lost: 5,
  needs_recheck: 4,
  inconclusive: 3,
  protected: 2,
  unverified: 1,
};

export function worstProtectionStatus(statuses: ProtectionStatus[]): ProtectionStatus {
  if (statuses.length === 0) return 'unverified';
  let worst: ProtectionStatus = 'unverified';
  for (const s of statuses) {
    if (STATUS_SEVERITY[s] > STATUS_SEVERITY[worst]) {
      worst = s;
    }
  }
  return worst;
}

export function aggregateDefenseMap(params: AggregateMapParams): MapModel {
  const activeLayers = [...params.layers]
    .filter((l) => l.active)
    .sort((a, b) => a.ordinal - b.ordinal);
  const activeVectors = [...params.faultVectors]
    .filter((v) => v.active)
    .sort((a, b) => a.ordinal - b.ordinal);

  // Minor close calls stay off the map by default (section 3.1)
  const filteredCloseCalls = params.includeMinor
    ? params.closeCalls
    : params.closeCalls.filter((c) => c.impactClass !== 'minor');

  const layerById = new Map(activeLayers.map((l) => [l.id, l]));
  const aiReviewLayer = activeLayers.find((l) => l.keyName === 'ai_review');
  const humanOrStagingLayerIds = new Set(
    activeLayers
      .filter((l) => l.keyName === 'human_review' || l.keyName === 'staging' || l.keyName === 'qa')
      .map((l) => l.id),
  );

  // Build slices ending with Users
  const stoppedBySlice = new Map<string, number>();
  for (const cc of filteredCloseCalls) {
    if (cc.saveLayerId) {
      stoppedBySlice.set(cc.saveLayerId, (stoppedBySlice.get(cc.saveLayerId) ?? 0) + 1);
    }
  }

  const slices: MapSlice[] = [
    ...activeLayers.map((l) => ({
      layerId: l.id,
      keyName: l.keyName,
      name: l.name,
      ordinal: l.ordinal,
      kind: l.kind,
      isUsersSlice: false,
      stoppedCount: stoppedBySlice.get(l.id) ?? 0,
    })),
    {
      layerId: USERS_SLICE_ID,
      keyName: 'users',
      name: 'Users',
      ordinal: (activeLayers[activeLayers.length - 1]?.ordinal ?? 0) + 1,
      kind: 'operational',
      isUsersSlice: true,
      stoppedCount: params.escapes.length,
    },
  ];

  // Aggregate cells (layer x faultVector)
  const cells: MapCell[] = [];
  const beams: MapBeam[] = [];
  const lanes: MapLane[] = [];

  for (const fv of activeVectors) {
    const laneCcs = filteredCloseCalls.filter((c) => c.faultVectorId === fv.id);
    const laneEscapes = params.escapes.filter((e) => e.faultVectorId === fv.id);

    const passedAllLayersNames: string[] = [];
    const stoppedLayersNames: string[] = [];

    for (const slice of slices) {
      let passed = 0;
      let stopped = 0;
      const cellCcIds: string[] = [];

      if (slice.isUsersSlice) {
        stopped = laneEscapes.length;
      } else {
        for (const cc of laneCcs) {
          const step = cc.path.find((p) => p.layerId === slice.layerId);
          if (step?.outcome === 'passed') {
            passed += 1;
            cellCcIds.push(cc.id);
          } else if (step?.outcome === 'stopped') {
            stopped += 1;
            cellCcIds.push(cc.id);
          }
        }
        // Escapes pass EVERY defense layer to Users (section 3.5)
        passed += laneEscapes.length;
      }

      const reached = passed + stopped;
      const sized = slice.isUsersSlice ? reached > 0 : reached >= params.minCellCount;
      const holeShare =
        !slice.isUsersSlice && sized && reached > 0 ? Number((passed / reached).toFixed(4)) : null;

      const cellHoles = params.holes.filter(
        (h) => h.layerId === slice.layerId && h.faultVectorId === fv.id,
      );
      const patchedCount = cellHoles.filter((h) => Boolean(h.patchedAt)).length;
      const demonstratedCount = cellHoles.filter((h) => Boolean(h.demonstratedAt)).length;
      const observedCount = cellHoles.filter((h) => Boolean(h.observedAt)).length;
      const openHoleCount = cellHoles.filter((h) => !h.patchedAt).length;
      const protectionStatus = worstProtectionStatus(
        cellHoles.flatMap((h) => h.safeguardStatuses),
      );

      if (!slice.isUsersSlice && reached > 0) {
        if (stopped === 0 && passed === laneCcs.length + laneEscapes.length) {
          passedAllLayersNames.push(slice.name.toLowerCase());
        } else if (stopped > 0) {
          stoppedLayersNames.push(slice.name.toLowerCase());
        }
      }

      cells.push({
        layerId: slice.layerId,
        faultVectorId: fv.id,
        passed,
        stopped,
        reached,
        holeShare,
        sized,
        patchedCount,
        demonstratedCount,
        observedCount,
        openHoleCount,
        protectionStatus,
        closeCallIds: cellCcIds,
      });
    }

    // Beams between consecutive slices in this lane
    for (let i = 0; i < slices.length - 1; i += 1) {
      const from = slices[i]!;
      const to = slices[i + 1]!;
      const beamIds: string[] = [];

      for (const cc of laneCcs) {
        const fromStep = cc.path.find((p) => p.layerId === from.layerId);
        const toStep = to.isUsersSlice
          ? null
          : cc.path.find((p) => p.layerId === to.layerId);
        // Flow travels from `from` to `to` if it passed `from` and reached `to` (or stopped/passed at `to`)
        if (fromStep?.outcome === 'passed' && toStep && (toStep.outcome === 'passed' || toStep.outcome === 'stopped')) {
          beamIds.push(cc.id);
        }
      }

      const count = beamIds.length + laneEscapes.length;
      if (count > 0) {
        beams.push({
          fromLayerId: from.layerId,
          toLayerId: to.layerId,
          faultVectorId: fv.id,
          count,
          closeCallIds: beamIds,
        });
      }
    }

    const totalLane = laneCcs.length + laneEscapes.length;
    let summaryText = `${fv.name}, last ${params.windowDays} days: no recorded close calls.`;
    if (totalLane > 0) {
      if (laneEscapes.length === 0 && passedAllLayersNames.length > 0 && stoppedLayersNames.length === 1) {
        summaryText = `${fv.name}, last ${params.windowDays} days: ${laneCcs.length} of ${totalLane} passed ${passedAllLayersNames.join(', ')}. Only ${stoppedLayersNames[0]} stopped them.`;
      } else {
        summaryText = `${fv.name}, last ${params.windowDays} days: ${laneCcs.length} recorded close calls, ${laneEscapes.length} escapes.`;
      }
    }

    lanes.push({
      faultVectorId: fv.id,
      keyName: fv.keyName,
      name: fv.name,
      ordinal: fv.ordinal,
      totalCount: laneCcs.length,
      escapeCount: laneEscapes.length,
      summaryText,
    });
  }

  // Totals
  const savesByKind = { automated: 0, ai: 0, human: 0, operational: 0 };
  let aiBlindSpots = 0;
  let agentAuthoredCount = 0;

  const catcherCounts = new Map<
    string,
    { count: number; displayName: string; hidden: boolean; confidential: boolean }
  >();
  let totalAttributedSaves = 0;

  for (const cc of filteredCloseCalls) {
    const layer = cc.saveLayerId ? layerById.get(cc.saveLayerId) : null;
    if (layer) {
      savesByKind[layer.kind] += 1;
    }

    if (cc.agentAuthored) {
      agentAuthoredCount += 1;
      const aiPassed =
        cc.aiReviewPassed === true ||
        (aiReviewLayer
          ? cc.path.some((p) => p.layerId === aiReviewLayer.id && p.outcome === 'passed')
          : false);
      if (aiPassed && cc.saveLayerId && humanOrStagingLayerIds.has(cc.saveLayerId)) {
        aiBlindSpots += 1;
      }
    }

    if (!cc.confidential && !cc.catcherHidden && cc.catcherKey) {
      totalAttributedSaves += 1;
      const existing = catcherCounts.get(cc.catcherKey);
      const display = formatCatcherDisplay({
        viewerInTeam: params.viewerInTeam,
        catcherName: cc.catcherName,
        catcherHidden: cc.catcherHidden,
        confidential: cc.confidential,
        isDemo: cc.isDemo,
        demoCatcherName: cc.demoCatcherName,
      });
      if (existing) {
        existing.count += 1;
      } else {
        catcherCounts.set(cc.catcherKey, {
          count: 1,
          displayName: display,
          hidden: cc.catcherHidden,
          confidential: cc.confidential,
        });
      }
    }
  }

  let catchConcentration: MapModel['totals']['catchConcentration'] = null;
  const sortedCatchers = Array.from(catcherCounts.entries()).sort(
    (a, b) => b[1].count - a[1].count,
  );
  if (sortedCatchers.length > 0 && totalAttributedSaves > 0) {
    const [, top] = sortedCatchers[0]!;
    const share = Number((top.count / totalAttributedSaves).toFixed(4));
    const flagged =
      share > params.concentrationThreshold && totalAttributedSaves >= params.minMapCount;
    catchConcentration = {
      topCatcherDisplay: params.viewerInTeam ? top.displayName : 'one person',
      topCatcherCount: top.count,
      totalAttributedSaves,
      share,
      flagged,
      reviewSharePercent: params.viewerInTeam
        ? (params.topCatcherReviewSharePercent ?? null)
        : null,
      caveat:
        'First spotted by one reviewer may reflect review workload, not sole capability.',
    };
  }

  const openHoles = params.holes.filter((h) => !h.patchedAt).length;
  const holesByLabel = {
    patched: params.holes.filter((h) => Boolean(h.patchedAt)).length,
    demonstrated: params.holes.filter((h) => Boolean(h.demonstratedAt)).length,
    observed: params.holes.filter((h) => Boolean(h.observedAt)).length,
  };

  const notices: MapNotice[] = ['recorded_only'];
  if (filteredCloseCalls.length < params.minMapCount) {
    notices.push('not_enough_data');
  }
  if (params.graphUnavailable) {
    notices.push('graph_unavailable');
  }
  if (params.budgetExhausted) {
    notices.push('budget_exhausted');
  }

  const hasDemoData =
    filteredCloseCalls.some((c) => c.isDemo) ||
    params.escapes.some((e) => e.isDemo) ||
    params.holes.some((h) => h.isDemo);

  const catchersForExcludeView = params.viewerInTeam
    ? sortedCatchers.map(([accountKey, info]) => ({
        accountKey,
        displayName: info.displayName,
        saveCount: info.count,
      }))
    : [];

  return {
    projectId: params.projectId,
    areaId: params.areaId,
    areaName: params.areaName,
    windowDays: params.windowDays,
    slices,
    lanes,
    cells,
    beams,
    totals: {
      recordedCloseCalls: filteredCloseCalls.length,
      escapes: params.escapes.length,
      savesByKind,
      catchConcentration,
      aiBlindSpots,
      agentAuthoredCount,
      openHoles,
      holesByLabel,
      incidentsWithForeshadowing: params.escapes.filter((e) => e.hasForeshadowing).length,
    },
    protectionLostCards: params.protectionLostCards,
    notices,
    restrictedCount: params.restrictedCount,
    hasDemoData,
    viewerInTeam: params.viewerInTeam,
    catchersForExcludeView,
  };
}

/**
 * Team-only "Exclude this person" view (section 3.5).
 * For catcher X, take each save by X at layer L in vector v. Check whether ANY later layer
 * has at least one recorded stop in v within the window. If none does, count it as
 * "no other recorded defense after it". Never models or predicts escapes.
 */
export function computeExcludePersonExposure(params: {
  catcherKey: string;
  catcherDisplay: string;
  layers: LayerConfig[];
  faultVectors: FaultVectorConfig[];
  closeCalls: AggregateCloseCallInput[];
}): GetExcludePersonResponse {
  const layerOrdinal = new Map(params.layers.map((l) => [l.id, l.ordinal]));
  const nonMinor = params.closeCalls.filter((c) => c.impactClass !== 'minor');
  const byCatcher = nonMinor.filter(
    (c) => !c.confidential && !c.catcherHidden && c.catcherKey === params.catcherKey,
  );

  const byFaultVector: GetExcludePersonResponse['byFaultVector'] = [];

  for (const fv of params.faultVectors) {
    const fvCatcherSaves = byCatcher.filter((c) => c.faultVectorId === fv.id);
    if (fvCatcherSaves.length === 0) continue;

    const allFvSaves = nonMinor.filter((c) => c.faultVectorId === fv.id);
    let noOtherDefenseAfter = 0;
    const exposedIds: string[] = [];

    for (const save of fvCatcherSaves) {
      const saveOrd = save.saveLayerId ? (layerOrdinal.get(save.saveLayerId) ?? 0) : 0;
      const hasLaterRecordedStop = allFvSaves.some((other) => {
        if (!other.saveLayerId) return false;
        const otherOrd = layerOrdinal.get(other.saveLayerId) ?? 0;
        return otherOrd > saveOrd;
      });
      if (!hasLaterRecordedStop) {
        noOtherDefenseAfter += 1;
        exposedIds.push(save.id);
      }
    }

    byFaultVector.push({
      faultVectorId: fv.id,
      faultVectorName: fv.name,
      savesByCatcher: fvCatcherSaves.length,
      noOtherRecordedDefenseAfter: noOtherDefenseAfter,
      closeCallIds: exposedIds,
    });
  }

  return {
    catcherDisplay: params.catcherDisplay,
    totalSavesByCatcher: byCatcher.length,
    byFaultVector,
    disclaimer:
      'Shows exposure in recorded close calls only. Does not predict whether another reviewer or later defense would have caught these changes.',
  };
}
