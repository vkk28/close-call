import { ulid } from 'ulid';
import type {
  AccountRole,
  Advisory,
  GadgetSummary,
  GetCellInput,
  GetCellResponse,
  GetDefenseMapInput,
  GetExcludePersonInput,
  GetExcludePersonResponse,
  GetSettingsResponse,
  MacroMapResponse,
  MapModel,
  PageCloseCallsResponse,
  PathStep,
  PatternTimelineResponse,
  PrivacyInspectionResponse,
  ProtectionEffectivenessResponse,
  ProtectionStatus,
  UpdateSettingsInput,
} from '@close-call/contracts';
import {
  aggregateDefenseMap,
  assertTeamOnlyAccess,
  buildPatternTimeline,
  buildPrivacyInspection,
  buildProtectionEffectiveness,
  computeExcludePersonExposure,
  formatCatcherDisplay,
  USERS_SLICE_ID,
  sanitizeTrustWording,
  worstProtectionStatus,
  type AggregateCloseCallInput,
  type AggregateEscapeInput,
  type AggregateHoleInput,
  type TimelineRawEvent,
} from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, type DbClient } from '../platform/db';
import { getTodayLlmUsage, isLlmConfigured } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import { recordAudit } from '../platform/audit';
import {
  getAccountsForProject,
  getAreasForProject,
  getFaultVectorsForProject,
  getLayersForProject,
  getScopedSettings,
  saveScopedSettings,
} from '../platform/settingsStore';
import { createViewerAccess, queryByIds } from './viewerAccess';
import { createEvidenceService } from './evidenceService';

// Capture records real incidents before a fault vector is known. Keep these
// sources reachable without assigning them a speculative defect class.
const UNCLASSIFIED = 'unclassified-escapes';
const UNCLASSIFIED_LABEL = 'Unclassified escapes';

export interface MapServiceDeps {
  db: DbClient;
  permissions: PermissionGate;
}

export function createMapService(deps: MapServiceDeps) {
  const { db, permissions } = deps;
  const evidence = createEvidenceService(db);

  async function loadVisibleCloseCallsForWindow(params: {
    viewerAccountId: string;
    projectId: string;
    areaId?: string | null;
    faultVectorId?: string | null;
    windowDays: number;
  }): Promise<{
    visible: Array<
      AggregateCloseCallInput & {
        issueId: string | null;
        consequence: string;
        occurredAt: string;
      }
    >;
    restrictedCount: number;
  }> {
    const cutoff = nowUtcSql(new Date(Date.now() - params.windowDays * 24 * 60 * 60 * 1000));
    const clauses = ['cc.project_id = ?', "cc.status = 'confirmed'", 'cc.occurred_at >= ?'];
    const bindings: Array<string> = [params.projectId, cutoff];
    if (params.areaId) {
      clauses.push('cc.area_id = ?');
      bindings.push(params.areaId);
    }
    if (params.faultVectorId) {
      clauses.push('cc.fault_vector_id = ?');
      bindings.push(params.faultVectorId);
    }

    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT cc.*, r.catcher_account_id, r.catcher_hidden, r.confidential, r.demo_catcher_name
       FROM close_calls cc
       LEFT JOIN reports r ON r.close_call_id = cc.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY cc.occurred_at DESC, r.created_at DESC, r.id DESC`,
      bindings,
    );

    const access = createViewerAccess(db, permissions, params.viewerAccountId);
    const allowed = await access.visibleIds(rows.map((row) => String(row['id'])));
    const seen = new Set<string>();
    const visible: Array<
      AggregateCloseCallInput & {
        issueId: string | null;
        consequence: string;
        occurredAt: string;
      }
    > = [];
    let restrictedCount = 0;

    for (const row of rows) {
      const id = String(row['id']);
      const isDemo = Boolean(row['is_demo']);
      // A second report on the same close call must not inflate map counts.
      if (seen.has(id)) continue;
      seen.add(id);
      if (!allowed.has(id)) {
        restrictedCount += 1;
        continue;
      }

      const demoCatcherName = row['demo_catcher_name'] ? String(row['demo_catcher_name']) : null;
      const catcherAcc = row['catcher_account_id'] ? String(row['catcher_account_id']) : null;
      const catcherKey = isDemo && demoCatcherName ? `demo:${demoCatcherName}` : catcherAcc;

      visible.push({
        id,
        issueId: row['issue_id'] ? String(row['issue_id']) : null,
        consequence: String(row['consequence']),
        occurredAt: toIsoUtc(row['occurred_at']),
        areaId: row['area_id'] ? String(row['area_id']) : null,
        faultVectorId: row['fault_vector_id'] ? String(row['fault_vector_id']) : null,
        impactClass: String(row['impact_class']),
        saveLayerId: row['save_layer_id'] ? String(row['save_layer_id']) : null,
        path: parseJsonCol<PathStep[]>(row['path'], []),
        agentAuthored: Boolean(row['agent_authored']),
        aiReviewPassed:
          row['ai_review_passed'] === null || row['ai_review_passed'] === undefined
            ? null
            : Boolean(row['ai_review_passed']),
        catcherKey,
        catcherName: demoCatcherName ?? catcherAcc,
        catcherHidden: Boolean(row['catcher_hidden']),
        confidential: Boolean(row['confidential']),
        isDemo,
        demoCatcherName,
      });
    }

    return { visible, restrictedCount };
  }

  async function loadEscapes(viewer: string, input: GetDefenseMapInput, windowDays: number) {
    const clauses = ['e.project_id = ?', 'e.occurred_at >= ?'];
    const bindings = [input.projectId, nowUtcSql(new Date(Date.now() - windowDays * 86_400_000))];
    if (input.areaId) {
      clauses.push('e.area_id = ?');
      bindings.push(input.areaId);
    }
    if (input.faultVectorId === UNCLASSIFIED) {
      clauses.push('e.fault_vector_id IS NULL');
    } else if (input.faultVectorId) {
      clauses.push('e.fault_vector_id = ?');
      bindings.push(input.faultVectorId);
    }
    const rows = await db.queryRows<{
      id: string;
      area_id: string | null;
      fault_vector_id: string | null;
      is_demo: boolean;
      source_ref: string;
      kind: 'incident' | 'customer_bug';
      occurred_at: string;
      close_call_ids: unknown;
    }>(
      `SELECT e.id, e.area_id, e.fault_vector_id, e.is_demo, e.source_ref, e.kind, e.occurred_at,
              f.close_call_ids
       FROM escapes e
       LEFT JOIN foreshadowing f ON f.incident_ref = e.source_ref AND f.project_id = e.project_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY e.occurred_at DESC`,
      bindings,
    );
    if (rows.length === 0) return [];
    const visibility = await permissions.visibleTo(viewer, [
      ...new Set(rows.map((r) => r.source_ref)),
    ]);
    const visible = rows.filter((r) => visibility[r.source_ref] === true);
    const linked = visible.map((r) => parseJsonCol<string[]>(r.close_call_ids, []));
    const accessible = await createViewerAccess(db, permissions, viewer).visibleIds(linked.flat());
    // Different trace methods can find the same incident. Count that escape once.
    const escapes = new Map<string, AggregateEscapeInput & GetCellResponse['escapes'][number]>();
    visible.forEach((row, index) => {
      const prior = escapes.get(row.id);
      escapes.set(row.id, {
        id: row.id,
        kind: row.kind,
        issueId: row.source_ref.startsWith('jira:issue:')
          ? row.source_ref.slice('jira:issue:'.length)
          : null,
        occurredAt: toIsoUtc(row.occurred_at),
        areaId: row.area_id,
        faultVectorId: row.fault_vector_id ?? UNCLASSIFIED,
        hasForeshadowing:
          prior?.hasForeshadowing || linked[index]!.some((id) => accessible.has(id)),
        isDemo: Boolean(row.is_demo),
      });
    });
    return [...escapes.values()];
  }

  async function loadHoles(ids: string[]): Promise<AggregateHoleInput[]> {
    const rows = await queryByIds<Record<string, unknown>>(
      db,
      `SELECT h.id, h.close_call_id, h.layer_id, h.area_id, h.fault_vector_id, h.patched_at,
              h.demonstrated_at, h.observed_at, h.is_demo, ss.status
       FROM holes h LEFT JOIN safeguards sg ON sg.hole_id = h.id
       LEFT JOIN safeguard_status ss ON ss.safeguard_id = sg.id
       WHERE h.close_call_id IN (:ids)`,
      ids,
    );
    const holes = new Map<string, AggregateHoleInput>();
    for (const row of rows) {
      const id = String(row['id']);
      const hole: AggregateHoleInput = holes.get(id) ?? {
        id,
        closeCallId: String(row['close_call_id']),
        layerId: String(row['layer_id']),
        areaId: row['area_id'] ? String(row['area_id']) : null,
        faultVectorId: row['fault_vector_id'] ? String(row['fault_vector_id']) : null,
        patchedAt: row['patched_at'] ? toIsoUtc(row['patched_at']) : null,
        demonstratedAt: row['demonstrated_at'] ? toIsoUtc(row['demonstrated_at']) : null,
        observedAt: row['observed_at'] ? toIsoUtc(row['observed_at']) : null,
        safeguardStatuses: [],
        isDemo: Boolean(row['is_demo']),
      };
      if (row['status']) hole.safeguardStatuses.push(row['status'] as ProtectionStatus);
      holes.set(id, hole);
    }
    return [...holes.values()];
  }

  async function getDefenseMap(
    viewerAccountId: string,
    input: GetDefenseMapInput,
  ): Promise<MapModel> {
    const settings = await getScopedSettings(db, `project:${input.projectId}`);
    const windowDays = input.windowDays ?? settings.mapWindowDays;
    const viewerInTeam = await permissions.isViewerInTeam(
      viewerAccountId,
      input.projectId,
      settings.teamDefinition,
    );

    const layers = await getLayersForProject(db, input.projectId);
    const allVectors = await getFaultVectorsForProject(db, input.projectId);
    const faultVectors = input.faultVectorId
      ? allVectors.filter((v) => v.id === input.faultVectorId)
      : allVectors;
    const areas = await getAreasForProject(db, input.projectId);
    const areaObj = input.areaId ? (areas.find((a) => a.id === input.areaId) ?? null) : null;

    const { visible, restrictedCount } = await loadVisibleCloseCallsForWindow({
      viewerAccountId,
      projectId: input.projectId,
      areaId: input.areaId,
      faultVectorId: input.faultVectorId,
      windowDays,
    });

    const escapes = await loadEscapes(viewerAccountId, input, windowDays);
    if (escapes.some((escape) => escape.faultVectorId === UNCLASSIFIED)) {
      faultVectors.push({
        id: UNCLASSIFIED,
        projectId: input.projectId,
        name: UNCLASSIFIED_LABEL,
        keyName: 'unclassified_escapes',
        active: true,
        ordinal: Math.max(0, ...faultVectors.map((fv) => fv.ordinal)) + 1,
      });
    }
    const holes = await loadHoles(
      visible.filter((cc) => input.includeMinor || cc.impactClass !== 'minor').map((cc) => cc.id),
    );

    // A warning remains relevant even if its close call predates the chosen window.
    const protectionLostCards = await createViewerAccess(
      db,
      permissions,
      viewerAccountId,
    ).filterHoles(await evidence.getProtectionLostCards(input.projectId, input.areaId));
    const usage = await getTodayLlmUsage(db);
    const graphHealthRows = await db.queryRows<{ healthy: number | boolean }>(
      'SELECT healthy FROM graph_health',
    );
    const graphUnavailable = graphHealthRows.length > 0 && graphHealthRows.some((r) => !r.healthy);

    const model = aggregateDefenseMap({
      projectId: input.projectId,
      areaId: areaObj?.id ?? null,
      areaName: areaObj?.name ?? null,
      windowDays,
      minCellCount: settings.mapMinCellCount,
      minMapCount: settings.mapMinMapCount,
      concentrationThreshold: settings.mapConcentrationThreshold,
      layers,
      faultVectors,
      closeCalls: visible,
      escapes,
      holes,
      protectionLostCards,
      restrictedCount,
      viewerInTeam,
      graphUnavailable,
      budgetExhausted: isLlmConfigured() && usage.small.calls >= settings.llmDailyCallsSmall,
      includeMinor: input.includeMinor ?? false,
    });

    const layerNameById = new Map(layers.map((l) => [l.id, l.name]));
    const fvNameById = new Map(faultVectors.map((v) => [v.id, v.name]));
    const traceableCloseCalls = visible
      .filter((cc) => input.includeMinor || cc.impactClass !== 'minor')
      .slice(0, 30)
      .map((cc) => ({
        id: cc.id,
        consequence: cc.consequence,
        faultVectorId: cc.faultVectorId,
        faultVectorName: cc.faultVectorId ? (fvNameById.get(cc.faultVectorId) ?? null) : null,
        saveLayerId: cc.saveLayerId,
        saveLayerName: cc.saveLayerId ? (layerNameById.get(cc.saveLayerId) ?? null) : null,
        path: cc.path,
        occurredAt: cc.occurredAt,
        isDemo: cc.isDemo,
      }));

    return {
      ...model,
      traceableCloseCalls,
    };
  }

  /**
   * Live incident reconstruction timeline (#11):
   * Chronological history of a fault-vector pattern without attributing to individuals.
   */
  async function getPatternTimeline(
    viewerAccountId: string,
    params: { projectId: string; faultVectorId?: string | null; windowDays?: number },
  ): Promise<PatternTimelineResponse> {
    const settings = await getScopedSettings(db, `project:${params.projectId}`);
    const windowDays = params.windowDays ?? settings.mapWindowDays;
    const layers = await getLayersForProject(db, params.projectId);
    const vectors = await getFaultVectorsForProject(db, params.projectId);
    const layerById = new Map(layers.map((l) => [l.id, l.name]));
    const vectorById = new Map(vectors.map((v) => [v.id, v.name]));

    const { visible } = await loadVisibleCloseCallsForWindow({
      viewerAccountId,
      projectId: params.projectId,
      faultVectorId: params.faultVectorId,
      windowDays,
    });
    const nonMinor = visible.filter((cc) => cc.impactClass !== 'minor');
    const visibleIds = nonMinor.map((c) => c.id);

    const rawEvents: TimelineRawEvent[] = [];
    for (const cc of nonMinor) {
      rawEvents.push({
        id: `cc:${cc.id}`,
        occurredAt: cc.occurredAt,
        kind: 'near_miss_confirmed',
        title: `Near miss confirmed (${vectorById.get(cc.faultVectorId ?? '') ?? 'Defect pattern'})`,
        description: cc.consequence,
        faultVectorName: cc.faultVectorId ? (vectorById.get(cc.faultVectorId) ?? null) : null,
        defenseLayerName: cc.saveLayerId ? (layerById.get(cc.saveLayerId) ?? null) : null,
        safeguardStatusAtPoint: 'unverified',
        isDemo: cc.isDemo,
      });
    }

    const holes = await loadHoles(visibleIds);
    const holeIds = holes.map((h) => h.id);
    const currentStatus = worstProtectionStatus(holes.flatMap((h) => h.safeguardStatuses));

    if (holeIds.length > 0) {
      const evRows = await queryByIds<{
        id: string;
        hole_id: string;
        label: string;
        provenance: string;
        recorded_at: unknown;
      }>(
        db,
        'SELECT id, hole_id, label, provenance, recorded_at FROM evidence WHERE hole_id IN (:ids) ORDER BY recorded_at ASC',
        holeIds,
      );
      const holeById = new Map(holes.map((h) => [h.id, h]));
      for (const ev of evRows) {
        const hole = holeById.get(ev.hole_id);
        const fvName = hole?.faultVectorId ? (vectorById.get(hole.faultVectorId) ?? null) : null;
        const layerName = hole?.layerId ? (layerById.get(hole.layerId) ?? null) : null;
        rawEvents.push({
          id: `ev:${ev.id}`,
          occurredAt: toIsoUtc(ev.recorded_at),
          kind:
            ev.label === 'patched'
              ? 'safeguard_introduced'
              : ev.label === 'demonstrated'
                ? 'challenge_demonstrated'
                : 'independent_catch',
          title:
            ev.label === 'patched'
              ? 'Automated safeguard introduced'
              : ev.label === 'demonstrated'
                ? 'Challenge demonstrates protection'
                : 'Future change independently caught by safeguard',
          description: `Evidence recorded (${ev.provenance.replace('_', ' ')}).`,
          faultVectorName: fvName,
          defenseLayerName: layerName,
          safeguardStatusAtPoint: 'protected',
          isDemo: Boolean(hole?.isDemo),
        });
      }

      const chRows = await queryByIds<{
        id: string;
        hole_id: string;
        revision: number;
        updated_at: unknown;
        is_demo: number | boolean;
      }>(
        db,
        'SELECT id, hole_id, revision, updated_at, is_demo FROM challenges WHERE hole_id IN (:ids) ORDER BY revision ASC',
        holeIds,
      );
      const chIds = chRows.map((c) => c.id);
      for (const ch of chRows) {
        if (Number(ch.revision) > 1) {
          const hole = holeById.get(ch.hole_id);
          rawEvents.push({
            id: `ch:${ch.id}`,
            occurredAt: toIsoUtc(ch.updated_at),
            kind: 'challenge_revised',
            title: `Challenge revised to revision ${ch.revision}`,
            description: 'Approved behavioral cases updated after review or cross-team exception.',
            faultVectorName: hole?.faultVectorId ? (vectorById.get(hole.faultVectorId) ?? null) : null,
            defenseLayerName: hole?.layerId ? (layerById.get(hole.layerId) ?? null) : null,
            safeguardStatusAtPoint: 'needs_recheck',
            isDemo: Boolean(ch.is_demo),
          });
        }
      }

      if (chIds.length > 0) {
        const rpRows = await queryByIds<{
          id: string;
          challenge_id: string;
          path: string;
          result: string;
          reason: string | null;
          finished_at: unknown;
          created_at: unknown;
          is_demo: number | boolean;
        }>(
          db,
          "SELECT id, challenge_id, path, result, reason, finished_at, created_at, is_demo FROM replays WHERE challenge_id IN (:ids) AND path = 'normal' ORDER BY created_at ASC",
          chIds,
        );
        const chHole = new Map(chRows.map((c) => [c.id, holeById.get(c.hole_id)]));
        for (const rp of rpRows) {
          const hole = chHole.get(rp.challenge_id);
          rawEvents.push({
            id: `rp:${rp.id}`,
            occurredAt: toIsoUtc(rp.finished_at ?? rp.created_at),
            kind: rp.result === 'miss' ? 'protection_lost' : 'challenge_demonstrated',
            title:
              rp.result === 'miss'
                ? 'Protection loss detected in normal build'
                : 'Normal-build replay verified protection',
            description: rp.reason ?? `Replay result: ${rp.result}.`,
            faultVectorName: hole?.faultVectorId ? (vectorById.get(hole.faultVectorId) ?? null) : null,
            defenseLayerName: hole?.layerId ? (layerById.get(hole.layerId) ?? null) : null,
            safeguardStatusAtPoint:
              rp.result === 'miss'
                ? 'protection_lost'
                : rp.result === 'pass'
                  ? 'protected'
                  : 'inconclusive',
            isDemo: Boolean(rp.is_demo),
          });
        }
      }
    }

    // Include de-identified cross-team contrast pairs linked to visible source close calls
    if (visibleIds.length > 0) {
      const cpRows = await queryByIds<{
        id: string;
        status: string;
        updated_at: unknown;
        is_demo: number | boolean;
      }>(
        db,
        `SELECT cp.id, cp.status, cp.updated_at, cb.is_demo
         FROM contrast_pairs cp
         JOIN callbacks cb ON cb.id = cp.callback_id
         WHERE cb.source_close_call_id IN (:ids)
           AND cp.status IN ('receiver_approved', 'source_accepted')`,
        visibleIds,
      );
      for (const cp of cpRows) {
        rawEvents.push({
          id: `cp:${cp.id}`,
          occurredAt: toIsoUtc(cp.updated_at),
          kind: 'exception_identified',
          title: 'Another team identified a legitimate exception',
          description:
            cp.status === 'source_accepted'
              ? 'De-identified contrasting pair accepted into shared challenge.'
              : 'De-identified contrasting pair proposed for source review.',
          faultVectorName: params.faultVectorId ? (vectorById.get(params.faultVectorId) ?? null) : null,
          defenseLayerName: null,
          safeguardStatusAtPoint: currentStatus,
          isDemo: Boolean(cp.is_demo),
        });
      }
    }

    return buildPatternTimeline({
      projectId: params.projectId,
      faultVectorName: params.faultVectorId ? (vectorById.get(params.faultVectorId) ?? null) : null,
      currentStatus,
      rawEvents,
    });
  }

  /**
   * "What Close Call knows" privacy inspection (#13) reflecting the viewer's actual permissions.
   */
  async function getPrivacyInspection(
    viewerAccountId: string,
    projectId: string,
  ): Promise<PrivacyInspectionResponse> {
    const settings = await getScopedSettings(db, `project:${projectId}`);
    const viewerInTeam = await permissions.isViewerInTeam(
      viewerAccountId,
      projectId,
      settings.teamDefinition,
    );
    const { visible, restrictedCount } = await loadVisibleCloseCallsForWindow({
      viewerAccountId,
      projectId,
      windowDays: 365,
    });
    const cbCountRow = await db.queryOne<{ cnt: number }>(
      `SELECT COUNT(DISTINCT cb.id) AS cnt
       FROM callbacks cb
       LEFT JOIN callback_recipients cr ON cr.callback_id = cb.id
       WHERE cb.status = 'sent' AND (cb.source_project_id = ? OR cr.project_id = ?)`,
      [projectId, projectId],
    );

    return buildPrivacyInspection({
      viewerInTeam,
      accessibleSourcesCount: visible.length,
      restrictedSourcesCount: restrictedCount,
      deidentifiedLessonsCount: Number(cbCountRow?.cnt ?? 0),
    });
  }

  async function getCell(viewerAccountId: string, input: GetCellInput): Promise<GetCellResponse> {
    const settings = await getScopedSettings(db, `project:${input.projectId}`);
    const windowDays = input.windowDays ?? settings.mapWindowDays;
    const layers = await getLayersForProject(db, input.projectId);
    const vectors = await getFaultVectorsForProject(db, input.projectId);
    const layer = layers.find((l) => l.id === input.layerId);
    const vector = vectors.find((v) => v.id === input.faultVectorId);

    const { visible, restrictedCount } = await loadVisibleCloseCallsForWindow({
      viewerAccountId,
      projectId: input.projectId,
      areaId: input.areaId,
      faultVectorId: input.faultVectorId,
      windowDays,
    });

    const isUsers = input.layerId === USERS_SLICE_ID;
    const escapes = await loadEscapes(viewerAccountId, input, windowDays);
    const cases: GetCellResponse['cases'] = [];
    let passed = isUsers ? 0 : escapes.length;
    let stopped = isUsers ? escapes.length : 0;
    const statuses: ProtectionStatus[] = [];

    const reached = isUsers
      ? []
      : visible.filter(
          (cc) =>
            cc.impactClass !== 'minor' &&
            cc.path.some(
              (step) =>
                step.layerId === input.layerId &&
                (step.outcome === 'passed' || step.outcome === 'stopped'),
            ),
        );
    const holes = await queryByIds<{ id: string; close_call_id: string; layer_id: string }>(
      db,
      'SELECT id, close_call_id, layer_id FROM holes WHERE close_call_id IN (:ids)',
      reached.map((cc) => cc.id),
    );
    const holesByCall = new Map<string, string[]>();
    for (const row of holes) {
      if (row.layer_id !== input.layerId) continue;
      const list = holesByCall.get(row.close_call_id) ?? [];
      list.push(row.id);
      holesByCall.set(row.close_call_id, list);
    }
    for (const cc of reached) {
      const step = cc.path.find((p) => p.layerId === input.layerId);
      if (step?.outcome === 'passed') passed += 1;
      if (step?.outcome === 'stopped') stopped += 1;

      const holeDetails = (
        await Promise.all((holesByCall.get(cc.id) ?? []).map((id) => evidence.getHoleDetail(id)))
      ).filter((d): d is NonNullable<typeof d> => d?.faultVectorId === input.faultVectorId);
      for (const hd of holeDetails) {
        for (const sg of hd.safeguards) statuses.push(sg.status);
      }
      const hasChallenge = holeDetails.some((hd) => hd.challenge?.status === 'active');
      const inactive = holeDetails.some((hd) => hd.challenge !== null);
      cases.push({
        closeCallId: cc.id,
        issueId: cc.issueId,
        consequence: cc.consequence,
        occurredAt: cc.occurredAt,
        path: cc.path,
        holes: holeDetails,
        replayable: hasChallenge,
        notReplayableReason: hasChallenge
          ? null
          : inactive
            ? 'No active challenge for this defense'
            : 'No challenge recorded yet',
        isDemo: cc.isDemo,
      });
    }

    return {
      layerName: isUsers ? 'Users' : (layer?.name ?? 'Unknown defense'),
      faultVectorName:
        input.faultVectorId === UNCLASSIFIED
          ? UNCLASSIFIED_LABEL
          : (vector?.name ?? 'Unknown fault vector'),
      escapes: escapes.map(({ id, issueId, kind, occurredAt, isDemo }) => ({
        id,
        issueId,
        kind,
        occurredAt,
        isDemo,
      })),
      passed,
      stopped,
      protectionStatus: worstProtectionStatus(statuses),
      cases,
      restrictedCount,
    };
  }

  /**
   * Team-only "Exclude this person" view (section 3.5 & 3.13).
   * Refuses viewers outside the project's team!
   */
  async function getExcludePersonView(
    viewerAccountId: string,
    input: GetExcludePersonInput,
  ): Promise<GetExcludePersonResponse> {
    const settings = await getScopedSettings(db, `project:${input.projectId}`);
    const viewerInTeam = await permissions.isViewerInTeam(
      viewerAccountId,
      input.projectId,
      settings.teamDefinition,
    );
    assertTeamOnlyAccess(viewerInTeam, 'Exclude this person view');

    const layers = await getLayersForProject(db, input.projectId);
    const faultVectors = await getFaultVectorsForProject(db, input.projectId);
    const { visible } = await loadVisibleCloseCallsForWindow({
      viewerAccountId,
      projectId: input.projectId,
      windowDays: input.windowDays ?? settings.mapWindowDays,
    });

    const sampleMatch = visible.find((c) => c.catcherKey === input.catcherKey);
    const display = sampleMatch
      ? formatCatcherDisplay({
          viewerInTeam: true,
          catcherName: sampleMatch.catcherName,
          catcherHidden: sampleMatch.catcherHidden,
          confidential: sampleMatch.confidential,
          isDemo: sampleMatch.isDemo,
          demoCatcherName: sampleMatch.demoCatcherName,
        })
      : input.catcherKey.replace(/^demo:/, '');

    return computeExcludePersonExposure({
      catcherKey: input.catcherKey,
      catcherDisplay: display,
      layers,
      faultVectors,
      closeCalls: visible,
    });
  }

  /**
   * Advisory computation (M2 task 4):
   * Matches an area (by component/areaId or code clues) where every close call for a fault vector
   * was stopped by people (human/staging/qa), never automated/ai.
   * Puts "Protection lost" first when it applies. NEVER names a person.
   */
  async function computeAdvisories(params: {
    viewerAccountId: string;
    projectId: string;
    issueId?: string;
    areaIds: string[];
    clueList: string[];
  }): Promise<Advisory[]> {
    const settings = await getScopedSettings(db, `project:${params.projectId}`);
    const layers = await getLayersForProject(db, params.projectId);
    const vectors = await getFaultVectorsForProject(db, params.projectId);
    const areas = await getAreasForProject(db, params.projectId);

    const access = createViewerAccess(db, permissions, params.viewerAccountId);
    if (!(await access.canBrowse(params.projectId))) return [];
    const matchedAreaIds = new Set<string>(params.areaIds);
    const matchedByClues = new Map<string, Set<string>>();
    const match = (areaId: string, clue: string) => {
      matchedAreaIds.add(areaId);
      const clues = matchedByClues.get(areaId) ?? new Set<string>();
      clues.add(clue);
      matchedByClues.set(areaId, clues);
    };

    if (params.clueList.length > 0) {
      for (const area of areas) {
        for (const clue of params.clueList) {
          const lc = clue.toLowerCase();
          if (area.paths.some((p) => lc.includes(p.toLowerCase().replace(/\*+$/, '')))) {
            match(area.id, clue);
          }
        }
      }
      // A clue from a restricted call must not reveal a previously unknown match.
      const keys = [...new Set(params.clueList.slice(0, 10).map((clue) => clue.toLowerCase()))];
      const rows = await db.queryRows<{ id: string; area_id: string; clue: string }>(
        `SELECT DISTINCT cc.id, cc.area_id, LOWER(cl.clue) AS clue FROM code_clues cl
         JOIN close_calls cc ON cc.id = cl.close_call_id AND cc.project_id = cl.project_id
         WHERE cc.project_id = ? AND cc.status = 'confirmed' AND cc.area_id IS NOT NULL
           AND LOWER(cl.clue) IN (${keys.map(() => '?').join(',')})`,
        [params.projectId, ...keys],
      );
      const visibleMatches = await access.visibleIds(rows.map((row) => row.id));
      for (const row of rows) {
        if (visibleMatches.has(row.id)) match(row.area_id, row.clue);
      }
    }

    if (matchedAreaIds.size === 0) return [];

    const cutoff = nowUtcSql(new Date(Date.now() - settings.mapWindowDays * 24 * 60 * 60 * 1000));
    const automatedLayerIds = new Set(
      layers.filter((l) => l.kind === 'automated' || l.kind === 'ai').map((l) => l.id),
    );
    const advisories: Advisory[] = [];

    for (const areaId of matchedAreaIds) {
      const area = areas.find((a) => a.id === areaId);
      if (!area) continue;

      const ccRows = await db.queryRows<{
        id: string;
        fault_vector_id: string | null;
        save_layer_id: string | null;
      }>(
        `SELECT id, fault_vector_id, save_layer_id FROM close_calls
         WHERE project_id = ? AND area_id = ? AND status = 'confirmed'
           AND impact_class <> 'minor' AND occurred_at >= ?`,
        [params.projectId, areaId, cutoff],
      );

      const visible = await access.visibleIds(ccRows.map((row) => row.id));
      const lostCards = await access.filterHoles(
        await evidence.getProtectionLostCards(params.projectId, areaId),
      );
      const holes = await queryByIds<{
        id: string;
        artifact_ref: string | null;
        fault_vector_id: string;
        is_demo: boolean;
      }>(
        db,
        `SELECT id, artifact_ref, fault_vector_id, is_demo FROM holes
                WHERE close_call_id IN (:ids) AND patched_at IS NULL`,
        [...visible],
      );
      const refs = holes.flatMap((h) =>
        !h.is_demo && h.artifact_ref && /^(?:[A-Z][A-Z0-9_]*-)?[0-9]+$/.test(h.artifact_ref)
          ? ['jira:issue:' + h.artifact_ref]
          : [],
      );
      const readableRefs = refs.length
        ? await permissions.visibleTo(params.viewerAccountId, refs)
        : {};
      const byVector = new Map<string, Array<{ id: string; saveLayerId: string | null }>>();
      for (const r of ccRows) {
        if (!r.fault_vector_id || !visible.has(r.id)) continue;
        const arr = byVector.get(r.fault_vector_id) ?? [];
        arr.push({ id: r.id, saveLayerId: r.save_layer_id });
        byVector.set(r.fault_vector_id, arr);
      }

      for (const [fvId, list] of byVector.entries()) {
        if (list.length === 0) continue;
        const anyAutomated = list.some(
          (c) => c.saveLayerId && automatedLayerIds.has(c.saveLayerId),
        );
        const fv = vectors.find((v) => v.id === fvId);
        const fvName = fv?.name ?? 'this defect class';

        const openHoles = holes.filter(
          (hole) =>
            hole.fault_vector_id === fvId &&
            (!refs.includes('jira:issue:' + hole.artifact_ref) ||
              readableRefs['jira:issue:' + hole.artifact_ref] === true),
        );
        const vectorLost = lostCards.some((c) => c.faultVectorName === fvName);

        if (!vectorLost && anyAutomated) continue;

        const openRefText = openHoles
          .map((h) => h.artifact_ref)
          .filter((r): r is string => Boolean(r && !r.includes('pending')))
          .slice(0, 2)
          .join(', ');

        const countLabel = `${list.length} close call${list.length === 1 ? '' : 's'}`;
        const rawMessage = vectorLost
          ? `Protection lost for ${fvName} on ${area.name}. ${countLabel} in ${settings.mapWindowDays} days.${openRefText ? ` Open hole: ${openRefText}.` : ''}`
          : `${fvName} on ${area.name}: ${countLabel} in ${settings.mapWindowDays} days, none stopped by an automated defense.${openRefText ? ` Open hole: ${openRefText}.` : ' Consider adding a second reviewer and closing the open test hole.'}`;

        advisories.push({
          areaName: area.name,
          faultVectorName: fvName,
          protectionLost: vectorLost,
          message: sanitizeTrustWording(rawMessage),
          openHoleIds: openHoles.map((h) => h.id),
          openHoleArtifactRefs: openHoles
            .map((h) => h.artifact_ref)
            .filter((v): v is string => Boolean(v)),
          matchedBy: Array.from(matchedByClues.get(areaId) ?? []).slice(0, 5),
        });
      }
    }

    // Put Protection lost advisories FIRST (M2 task 4)
    advisories.sort((a, b) => Number(b.protectionLost) - Number(a.protectionLost));
    return advisories;
  }

  async function getGadgetSummary(
    viewerAccountId: string,
    projectId: string,
  ): Promise<GadgetSummary> {
    const map = await getDefenseMap(viewerAccountId, { projectId });
    return {
      projectId,
      windowDays: map.windowDays,
      recordedCloseCalls: map.totals.recordedCloseCalls,
      escapes: map.totals.escapes,
      openHoles: map.totals.openHoles,
      protectionLostCount: map.protectionLostCards.length,
      protectionLostAlerts: map.protectionLostCards.slice(0, 3),
      notEnoughData: map.notices.includes('not_enough_data'),
      hasDemoData: map.hasDemoData,
    };
  }

  async function getPageCloseCalls(
    viewerAccountId: string,
    pageId: string,
  ): Promise<PageCloseCallsResponse> {
    const pageRef = `confluence:page:${pageId}`;
    const visibility = await permissions.visibleTo(viewerAccountId, [pageRef]);
    if (visibility[pageRef] !== true) return { pageId, closeCalls: [], restrictedCount: 0 };
    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT DISTINCT cc.id, cc.consequence, cc.occurred_at, cc.is_demo,
              fv.name AS fv_name, l.name AS layer_name
       FROM close_calls cc
       JOIN signals s ON s.close_call_id = cc.id
       LEFT JOIN fault_vectors fv ON fv.id = cc.fault_vector_id
       LEFT JOIN layers l ON l.id = cc.save_layer_id
       WHERE cc.status = 'confirmed' AND s.product = 'confluence' AND (
         s.source_ref = ? OR EXISTS (
           SELECT 1 FROM citation_refs cr
           WHERE cr.owner_kind = 'signal' AND cr.owner_id = s.id AND cr.source_ref = ?
         ))
       ORDER BY cc.occurred_at DESC`,
      [pageRef, pageRef],
    );

    const allowed = await createViewerAccess(db, permissions, viewerAccountId).visibleIds(
      rows.map((row) => String(row['id'])),
    );
    const allowedIds = [...allowed];
    const sgRows =
      allowedIds.length > 0
        ? await queryByIds<{ close_call_id: string; status: ProtectionStatus }>(
            db,
            `SELECT h.close_call_id, ss.status
             FROM holes h
             JOIN safeguards sg ON sg.hole_id = h.id
             JOIN safeguard_status ss ON ss.safeguard_id = sg.id
             WHERE h.close_call_id IN (:ids)`,
            allowedIds,
          )
        : [];
    const statusesByCc = new Map<string, ProtectionStatus[]>();
    for (const s of sgRows) {
      const list = statusesByCc.get(s.close_call_id) ?? [];
      list.push(s.status);
      statusesByCc.set(s.close_call_id, list);
    }

    const items: PageCloseCallsResponse['closeCalls'] = [];
    let restrictedCount = 0;

    for (const r of rows) {
      const id = String(r['id']);
      const isDemo = Boolean(r['is_demo']);
      if (!allowed.has(id)) {
        restrictedCount += 1;
        continue;
      }
      const statuses = statusesByCc.get(id) ?? [];
      items.push({
        id,
        consequence: String(r['consequence']),
        faultVectorName: r['fv_name'] ? String(r['fv_name']) : null,
        saveLayerName: r['layer_name'] ? String(r['layer_name']) : null,
        occurredAt: toIsoUtc(r['occurred_at']),
        protectionStatus: statuses.length > 0 ? worstProtectionStatus(statuses) : 'unverified',
        isDemo,
      });
    }

    return { pageId, closeCalls: items, restrictedCount };
  }

  async function getMacroMap(
    viewerAccountId: string,
    params: { mode?: 'map_summary' | 'design_checklist'; projectId?: string; areaId?: string },
  ): Promise<MacroMapResponse> {
    const mode = params.mode ?? 'map_summary';
    if (mode === 'design_checklist') {
      const clauses = ["h.artifact_kind = 'checklist_item'", "cc.status = 'confirmed'"];
      const bindings: string[] = [];
      if (params.projectId) {
        clauses.push('cc.project_id = ?');
        bindings.push(params.projectId);
      }
      if (params.areaId) {
        clauses.push('(h.area_id = ? OR a.name = ?)');
        bindings.push(params.areaId, params.areaId);
      }
      const rows = await db.queryRows<Record<string, unknown>>(
        `SELECT h.id, h.patched_at, h.observed_at, h.is_demo, cc.consequence, cc.issue_id,
                fv.name AS fv_name, a.name AS area_name
         FROM holes h
         JOIN close_calls cc ON cc.id = h.close_call_id
         LEFT JOIN fault_vectors fv ON fv.id = h.fault_vector_id
         LEFT JOIN areas a ON a.id = h.area_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY h.created_at DESC`,
        bindings,
      );
      const visibleRows = await createViewerAccess(db, permissions, viewerAccountId)
        .filterHoles(rows.map((row) => ({ holeId: String(row['id']), row })))
        .then((items) => items.map(({ row }) => row));
      return {
        mode: 'design_checklist',
        projectId: params.projectId ?? null,
        areaName: visibleRows[0]?.['area_name']
          ? String(visibleRows[0]['area_name'])
          : (params.areaId ?? null),
        summary: null,
        checklistItems: visibleRows.map((r) => ({
          holeId: String(r['id']),
          text: String(r['consequence']),
          faultVectorName: r['fv_name'] ? String(r['fv_name']) : null,
          patchedAt: r['patched_at'] ? toIsoUtc(r['patched_at']) : null,
          observedAt: r['observed_at'] ? toIsoUtc(r['observed_at']) : null,
          isDemo: Boolean(r['is_demo']),
        })),
      };
    }

    const projectId = params.projectId ?? '';
    const summary = projectId ? await getGadgetSummary(viewerAccountId, projectId) : null;
    return {
      mode: 'map_summary',
      projectId: projectId || null,
      areaName: null,
      summary,
      checklistItems: [],
    };
  }

  async function getSettings(scopeKey = 'site'): Promise<GetSettingsResponse> {
    const projectId = scopeKey.startsWith('project:') ? scopeKey.slice('project:'.length) : '';
    const values = await getScopedSettings(db, scopeKey);
    const layers = await getLayersForProject(db, projectId);
    const faultVectors = await getFaultVectorsForProject(db, projectId);
    const areas = await getAreasForProject(db, projectId);
    const accounts = await getAccountsForProject(db, projectId);
    const usage = await getTodayLlmUsage(db);

    return {
      scopeKey,
      values,
      layers,
      faultVectors,
      areas,
      accounts,
      llmBudgetExhausted:
        isLlmConfigured() &&
        (usage.small.calls >= values.llmDailyCallsSmall ||
          usage.large.calls >= values.llmDailyCallsLarge),
    };
  }

  async function updateSettings(
    actorAccountId: string,
    input: UpdateSettingsInput,
  ): Promise<GetSettingsResponse> {
    const changedFields: string[] = [];
    const now = nowUtcSql();

    if (input.values) {
      const keys = await saveScopedSettings(db, input.scopeKey, input.values, actorAccountId);
      changedFields.push(...keys);
    }

    if (input.layers) {
      for (const l of input.layers) {
        await db.execute(
          `INSERT INTO layers (id, project_id, key_name, name, ordinal, kind, active)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), ordinal = VALUES(ordinal), kind = VALUES(kind), active = VALUES(active)`,
          [l.id, l.projectId, l.keyName, l.name, l.ordinal, l.kind, l.active],
        );
      }
      changedFields.push('layers');
    }

    if (input.faultVectors) {
      for (const fv of input.faultVectors) {
        await db.execute(
          `INSERT INTO fault_vectors (id, project_id, key_name, name, ordinal, active)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), ordinal = VALUES(ordinal), active = VALUES(active)`,
          [fv.id, fv.projectId, fv.keyName, fv.name, fv.ordinal, fv.active],
        );
      }
      changedFields.push('faultVectors');
    }

    if (input.areas) {
      for (const a of input.areas) {
        const id = a.id ?? ulid();
        await db.execute(
          `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE paths = VALUES(paths), jira_component_id = VALUES(jira_component_id)`,
          [
            id,
            a.projectId,
            a.name,
            a.jiraComponentId ?? null,
            JSON.stringify(a.paths),
            actorAccountId,
            now,
          ],
        );
      }
      changedFields.push('areas');
    }

    if (input.accountDecision) {
      const d = input.accountDecision;
      await db.execute(
        `INSERT INTO accounts (account_id, project_id, role, state, confirmed_by, confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE role = VALUES(role), state = VALUES(state), confirmed_by = VALUES(confirmed_by), confirmed_at = VALUES(confirmed_at)`,
        [
          d.accountId,
          d.projectId,
          d.role,
          d.state,
          d.state === 'confirmed' || d.state === 'rejected' ? actorAccountId : null,
          d.state === 'confirmed' || d.state === 'rejected' ? now : null,
        ],
      );
      changedFields.push('accounts');
    }

    await recordAudit(db, {
      actorAccountId,
      action: 'settings.update',
      entity: 'settings',
      entityId: input.scopeKey,
      details: { changedFields },
    });

    return getSettings(input.scopeKey);
  }

  async function suggestAccountRole(params: {
    accountId: string;
    projectId: string;
    role: AccountRole;
  }): Promise<void> {
    await db.execute(
      `INSERT IGNORE INTO accounts (account_id, project_id, role, state, confirmed_by, confirmed_at)
       VALUES (?, ?, ?, 'suggested', NULL, NULL)`,
      [params.accountId, params.projectId, params.role],
    );
  }

  /**
   * Package 9: Protection effectiveness follow-up view inside the Defense Map.
   * Answers "What happened to the lessons we learned?" using strictly batched SQL queries
   * (zero N+1 queries) after viewer permissions, window filtering, and demo/group rules.
   */
  async function getProtectionEffectiveness(
    viewerAccountId: string,
    params: {
      projectId: string;
      areaId?: string | null;
      windowDays?: number;
      excludeDemo?: boolean;
      nowIso?: string;
    },
  ): Promise<ProtectionEffectivenessResponse> {
    const settings = await getScopedSettings(db, `project:${params.projectId}`);
    const siteSettings = await getScopedSettings(db, 'site');
    const windowDays = params.windowDays ?? settings.mapWindowDays;
    const viewerInTeam = await permissions.isViewerInTeam(
      viewerAccountId,
      params.projectId,
      settings.teamDefinition,
    );

    const [layers, vectors, areas] = await Promise.all([
      getLayersForProject(db, params.projectId),
      getFaultVectorsForProject(db, params.projectId),
      getAreasForProject(db, params.projectId),
    ]);
    const layerKindById = new Map(layers.map((l) => [l.id, l.kind]));
    const vectorNameById = new Map(vectors.map((v) => [v.id, v.name]));
    const areaNameById = new Map(areas.map((a) => [a.id, a.name]));

    const { visible, restrictedCount } = await loadVisibleCloseCallsForWindow({
      viewerAccountId,
      projectId: params.projectId,
      areaId: params.areaId,
      windowDays,
    });

    const visibleIds = visible.map((cc) => cc.id);

    // Batched query 2: all holes for visible close calls
    const holeRows = await queryByIds<Record<string, unknown>>(
      db,
      `SELECT id, close_call_id, area_id, fault_vector_id, artifact_ref,
              patched_at, demonstrated_at, observed_at, created_at, is_demo
       FROM holes WHERE close_call_id IN (:ids)`,
      visibleIds,
    );
    const holeIds = holeRows.map((h) => String(h['id']));

    // Batched query 3 & 4: safeguards+status and evidence for visible holes (zero N+1)
    const [sgRows, evRows] = await Promise.all([
      queryByIds<Record<string, unknown>>(
        db,
        `SELECT sg.id, sg.hole_id, sg.identifier,
                ss.status, ss.first_miss_at, ss.last_checked_at
         FROM safeguards sg
         LEFT JOIN safeguard_status ss ON ss.safeguard_id = sg.id
         WHERE sg.hole_id IN (:ids)`,
        holeIds,
      ),
      queryByIds<Record<string, unknown>>(
        db,
        `SELECT id, hole_id, safeguard_id, label, provenance, ref, recorded_at
         FROM evidence
         WHERE hole_id IN (:ids)`,
        holeIds,
      ),
    ]);

    return buildProtectionEffectiveness({
      projectId: params.projectId,
      windowDays,
      nowIso: params.nowIso,
      excludeDemo: params.excludeDemo ?? false,
      viewerInTeam,
      minGroupSize: siteSettings.crossTeamMinGroupSize,
      restrictedCount,
      closeCalls: visible.map((cc) => ({
        id: cc.id,
        areaName: cc.areaId ? (areaNameById.get(cc.areaId) ?? null) : null,
        faultVectorName: cc.faultVectorId ? (vectorNameById.get(cc.faultVectorId) ?? null) : null,
        consequence: cc.consequence,
        impactClass: cc.impactClass,
        saveLayerKind: cc.saveLayerId ? (layerKindById.get(cc.saveLayerId) ?? null) : null,
        occurredAt: cc.occurredAt,
        isDemo: cc.isDemo,
      })),
      holes: holeRows.map((h) => ({
        id: String(h['id']),
        closeCallId: String(h['close_call_id']),
        areaName: h['area_id'] ? (areaNameById.get(String(h['area_id'])) ?? null) : null,
        faultVectorName: h['fault_vector_id']
          ? (vectorNameById.get(String(h['fault_vector_id'])) ?? null)
          : null,
        artifactRef: h['artifact_ref'] ? String(h['artifact_ref']) : null,
        patchedAt: h['patched_at'] ? toIsoUtc(h['patched_at']) : null,
        demonstratedAt: h['demonstrated_at'] ? toIsoUtc(h['demonstrated_at']) : null,
        observedAt: h['observed_at'] ? toIsoUtc(h['observed_at']) : null,
        createdAt: toIsoUtc(h['created_at']),
        isDemo: Boolean(h['is_demo']),
      })),
      safeguards: sgRows.map((s) => ({
        id: String(s['id']),
        holeId: String(s['hole_id']),
        identifier: String(s['identifier']),
        status: (s['status'] ? String(s['status']) : 'unverified') as ProtectionStatus,
        firstMissAt: s['first_miss_at'] ? toIsoUtc(s['first_miss_at']) : null,
        lastCheckedAt: s['last_checked_at'] ? toIsoUtc(s['last_checked_at']) : null,
      })),
      evidence: evRows.map((e) => ({
        id: String(e['id']),
        holeId: String(e['hole_id']),
        safeguardId: e['safeguard_id'] ? String(e['safeguard_id']) : null,
        label: String(e['label']) as 'patched' | 'demonstrated' | 'observed',
        provenance: String(e['provenance']) as
          | 'ci_confirmed'
          | 'attested'
          | 'owner_confirmed'
          | 'served'
          | 'repo_file'
          | 'reviewer_citation'
          | 'test_failure'
          | 'recorded',
        ref: e['ref'] ? String(e['ref']) : null,
        recordedAt: toIsoUtc(e['recorded_at']),
      })),
    });
  }

  return {
    getDefenseMap,
    getCell,
    getExcludePersonView,
    getPatternTimeline,
    getPrivacyInspection,
    getProtectionEffectiveness,
    computeAdvisories,
    getGadgetSummary,
    getPageCloseCalls,
    getMacroMap,
    getSettings,
    updateSettings,
    suggestAccountRole,
    evidence,
  };
}
