import { decodeTime, ulid } from 'ulid';
import type {
  ChallengeExample,
  CrossTeamVerificationMatrix,
  DecisionDriftEvent,
  DependencyDirectness,
  DependencyIntelligenceResponse,
  ProtectionStatus,
  ReadinessCapability,
  ReadinessResponse,
  RecordTeamVerificationInput,
  ReviewDecisionDriftInput,
} from '@close-call/contracts';
import {
  buildCrossTeamVerificationMatrix,
  buildDependencyIntelligence,
  classifyDecisionDrift,
  worstProtectionStatus,
  type TeamVerificationRecordInput,
} from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, toIsoUtcNullable, type DbClient } from '../platform/db';
import { recordAudit } from '../platform/audit';
import { createTeamworkGraphClient, GRAPH_FALLBACK_NOTICE, type GraphTransport } from '../platform/graph';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';
import { getAreasForProject, getScopedSettings } from '../platform/settingsStore';
import {
  getGeminiApiKey,
  getTodayLlmUsage,
  isExternalLlmOptedIn,
  isLlmConfigured,
} from '../platform/llm';
import { createViewerAccess } from './viewerAccess';
import { createEvidenceService } from './evidenceService';
import type { SecretStore } from './bridgeService';
import { BRIDGE_SECRET_KVS_KEY, forgeSecretStore } from './bridgeService';

export interface StrategyServiceDeps {
  db: DbClient;
  permissions: PermissionGate;
  productApi: ProductApiClient;
  graphTransport?: GraphTransport;
  secrets?: SecretStore;
}

export function createStrategyService(deps: StrategyServiceDeps) {
  const { db, permissions, productApi } = deps;
  const graph = createTeamworkGraphClient(db, deps.graphTransport);
  const evidence = createEvidenceService(db);
  const secrets = deps.secrets ?? forgeSecretStore;
  const access = (viewer: string) => createViewerAccess(db, permissions, viewer);

  // ── #2: Cross-Team Executable Safety Knowledge Matrix ──

  async function getCrossTeamVerificationMatrix(
    viewerAccountId: string,
    projectId: string,
    challengeId?: string,
  ): Promise<CrossTeamVerificationMatrix | null> {
    const chRow = challengeId
      ? await db.queryOne<Record<string, unknown>>(
          `SELECT ch.*, a.name AS area_name, cc.project_id AS source_project_id
           FROM challenges ch
           JOIN holes h ON h.id = ch.hole_id
           JOIN close_calls cc ON cc.id = h.close_call_id
           LEFT JOIN areas a ON a.id = h.area_id
           WHERE ch.id = ?
           ORDER BY ch.revision DESC LIMIT 1`,
          [challengeId],
        )
      : await db.queryOne<Record<string, unknown>>(
          `SELECT ch.*, a.name AS area_name, cc.project_id AS source_project_id
           FROM challenges ch
           JOIN holes h ON h.id = ch.hole_id
           JOIN close_calls cc ON cc.id = h.close_call_id
           LEFT JOIN areas a ON a.id = h.area_id
           WHERE ch.status = 'active' AND (
             cc.project_id = ?
             OR EXISTS (
               SELECT 1 FROM team_verifications tv
               WHERE tv.challenge_id = ch.id AND tv.project_id = ?
             )
             OR EXISTS (
               SELECT 1 FROM callbacks cb
               JOIN callback_recipients cr ON cr.callback_id = cb.id
               WHERE cb.source_close_call_id = cc.id AND cr.project_id = ? AND cb.status = 'sent'
             )
           )
           ORDER BY (
             SELECT COUNT(*) FROM team_verifications tv_cnt
             WHERE tv_cnt.challenge_id = ch.id AND tv_cnt.challenge_revision = ch.revision
           ) DESC, ch.updated_at DESC, ch.revision DESC LIMIT 1`,
          [projectId, projectId, projectId],
        );

    if (!chRow) return null;

    const chId = String(chRow['id']);
    const chRev = Number(chRow['revision']);
    const examples = parseJsonCol<ChallengeExample[]>(chRow['examples'], []);
    const sourceProj = String(chRow['source_project_id']);

    // Gather participating teams: source project + callback recipients + projects with verification records
    const recProjects = await db.queryRows<{ project_id: string }>(
      `SELECT DISTINCT cr.project_id
       FROM callbacks cb
       JOIN callback_recipients cr ON cr.callback_id = cb.id
       JOIN holes h ON h.close_call_id = cb.source_close_call_id
       WHERE h.id = ? AND cb.status = 'sent' AND cr.delivered_at IS NOT NULL`,
      [String(chRow['hole_id'])],
    );
    const verRows = await db.queryRows<Record<string, unknown>>(
      `SELECT * FROM team_verifications
       WHERE challenge_id = ? AND challenge_revision = ?
       ORDER BY project_id ASC, example_index ASC`,
      [chId, chRev],
    );

    const deliveredRecipientIds = new Set(recProjects.map((r) => r.project_id));
    const sharedApprovedTeamIds = new Set(
      verRows.filter((r) => Boolean(r['shared_approved'])).map((r) => String(r['project_id'])),
    );
    const candidateTeamProjectIds = Array.from(
      new Set([
        sourceProj,
        ...deliveredRecipientIds,
        ...verRows.map((r) => String(r['project_id'])),
      ]),
    );

    // Check which projects the current viewer can browse
    const viewer = access(viewerAccountId);
    const accessibleProjects = new Set<string>();
    for (const pid of candidateTeamProjectIds) {
      if (await viewer.canBrowse(pid)) accessibleProjects.add(pid);
    }

    // Never leak the existence of an inaccessible project that only recorded private (sharedApproved=false) rows
    const teamProjectIds = candidateTeamProjectIds.filter(
      (pid) =>
        accessibleProjects.has(pid) ||
        pid === sourceProj ||
        deliveredRecipientIds.has(pid) ||
        sharedApprovedTeamIds.has(pid),
    );

    const labelForProject = (pid: string): string => {
      if (pid === 'CCBILL') return 'Billing';
      if (pid === 'CCREF') return 'Refunds';
      if (pid === 'CCCHK') return 'Checkout';
      if (pid === 'CCANL') return 'Analytics';
      return pid;
    };

    const records: TeamVerificationRecordInput[] = verRows.map((r) => ({
      projectId: String(r['project_id']),
      teamLabel: labelForProject(String(r['project_id'])),
      exampleIndex: Number(r['example_index']),
      outcome: String(r['outcome']) as TeamVerificationRecordInput['outcome'],
      provenance: String(r['provenance']) as TeamVerificationRecordInput['provenance'],
      challengeRevision: Number(r['challenge_revision']),
      verifiedAt: toIsoUtcNullable(r['verified_at']),
      sharedApproved: Boolean(r['shared_approved']),
      commitSha: r['commit_sha'] ? String(r['commit_sha']) : null,
    }));

    return buildCrossTeamVerificationMatrix({
      challengeId: chId,
      challengeRevision: chRev,
      areaName: chRow['area_name'] ? String(chRow['area_name']) : null,
      examples,
      teams: teamProjectIds.map((pid) => ({ projectId: pid, teamLabel: labelForProject(pid) })),
      records,
      viewerAccessibleProjectIds: accessibleProjects,
      isDemo: Boolean(chRow['is_demo']),
    });
  }

  async function recordTeamVerification(
    actorAccountId: string,
    input: RecordTeamVerificationInput,
  ): Promise<{ id: string; sharedApproved: boolean }> {
    const ch = await db.queryOne<{ id: string; revision: number; examples: unknown }>(
      "SELECT id, revision, examples FROM challenges WHERE id = ? AND status = 'active'",
      [input.challengeId],
    );
    if (!ch) throw new Error('Active challenge not found.');

    const examples = parseJsonCol<ChallengeExample[]>(ch.examples, []);
    const ex = examples[input.exampleIndex];
    if (!ex) throw new Error('Behavioral example index out of range.');

    const id = ulid();
    const now = nowUtcSql();
    await db.execute(
      `INSERT INTO team_verifications
       (id, challenge_id, challenge_revision, project_id, example_index, example_label,
        outcome, provenance, repo_ref, commit_sha, shared_approved, verified_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         outcome = VALUES(outcome),
         provenance = VALUES(provenance),
         repo_ref = VALUES(repo_ref),
         commit_sha = VALUES(commit_sha),
         shared_approved = VALUES(shared_approved),
         verified_at = VALUES(verified_at),
         updated_at = VALUES(updated_at)`,
      [
        id,
        ch.id,
        Number(ch.revision),
        input.projectId,
        input.exampleIndex,
        ex.label.slice(0, 160),
        input.outcome,
        input.provenance,
        input.repoRef ?? null,
        input.commitSha ?? null,
        input.sharedApproved,
        now,
        now,
      ],
    );

    await recordAudit(db, {
      actorAccountId,
      action: 'team_verification.record',
      entity: 'challenge',
      entityId: ch.id,
      details: {
        projectId: input.projectId,
        exampleIndex: input.exampleIndex,
        outcome: input.outcome,
        sharedApproved: input.sharedApproved,
      },
    });

    return { id, sharedApproved: input.sharedApproved };
  }

  // ── #9: Confluence Decision Drift Detection & Review ──

  async function recordDecisionDriftOnPageUpdate(params: {
    pageId: string;
    pageVersion?: number | null;
    previousText?: string | null;
    currentText?: string | null;
  }): Promise<{ eventsCreated: number }> {
    const sourceRef = `confluence:page:${params.pageId}`;
    const refs = await db.queryRows<{ owner_kind: string; owner_id: string }>(
      "SELECT owner_kind, owner_id FROM citation_refs WHERE source_ref = ? AND owner_kind IN ('challenge', 'exposure')",
      [sourceRef],
    );

    let eventsCreated = 0;
    const now = nowUtcSql();
    const seenChallenges = new Set<string>();

    for (const ref of refs) {
      let challengeId: string | null = null;
      let holeId: string | null = null;
      let projectId = '';
      let existingExamples: ChallengeExample[] = [];

      if (ref.owner_kind === 'challenge') {
        const ch = await db.queryOne<{
          id: string;
          hole_id: string;
          examples: unknown;
          project_id: string;
        }>(
          `SELECT ch.id, ch.hole_id, ch.examples, cc.project_id
           FROM challenges ch
           JOIN holes h ON h.id = ch.hole_id
           JOIN close_calls cc ON cc.id = h.close_call_id
           WHERE ch.id = ?`,
          [ref.owner_id],
        );
        if (!ch || seenChallenges.has(ch.id)) continue;
        seenChallenges.add(ch.id);
        challengeId = ch.id;
        holeId = ch.hole_id;
        projectId = ch.project_id;
        existingExamples = parseJsonCol<ChallengeExample[]>(ch.examples, []);
      } else if (ref.owner_kind === 'exposure') {
        const ec = await db.queryOne<{ project_id: string; source_close_call_id: string }>(
          `SELECT cr.project_id, cb.source_close_call_id
           FROM exposure_checks ec
           JOIN callback_recipients cr ON cr.id = ec.recipient_id
           JOIN callbacks cb ON cb.id = cr.callback_id
           WHERE ec.id = ?`,
          [ref.owner_id],
        );
        if (!ec) continue;
        projectId = ec.project_id;
      }

      if (!projectId) continue;

      const analysis = params.currentText
        ? classifyDecisionDrift({
            previousText: params.previousText ?? null,
            currentText: params.currentText,
            existingExamples,
          })
        : {
            classification: 'pending_review' as const,
            proposedSummary:
              'A cited Confluence decision page was updated. Review whether the behavioral assumption changed or if this was an editorial edit.',
            proposedExamples: null,
          };

      const id = ulid();
      await db.execute(
        `INSERT INTO decision_drift_events
         (id, source_ref, page_version, challenge_id, hole_id, project_id,
          classification, proposed_summary, proposed_examples, status, reviewed_by, reviewed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', NULL, NULL, ?)`,
        [
          id,
          sourceRef,
          params.pageVersion ?? null,
          challengeId,
          holeId,
          projectId,
          analysis.classification,
          analysis.proposedSummary.slice(0, 500),
          analysis.proposedExamples ? JSON.stringify(analysis.proposedExamples) : null,
          now,
        ],
      );
      eventsCreated += 1;
    }

    return { eventsCreated };
  }

  async function getDecisionDriftEvents(
    viewerAccountId: string,
    projectId: string,
  ): Promise<DecisionDriftEvent[]> {
    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT * FROM decision_drift_events
       WHERE project_id = ?
       ORDER BY created_at DESC LIMIT 20`,
      [projectId],
    );
    if (rows.length === 0) return [];

    // Enforce read-time Confluence visibility on every cited source_ref!
    const refs = Array.from(new Set(rows.map((r) => String(r['source_ref']))));
    const vis = await permissions.visibleTo(viewerAccountId, refs);

    return rows
      .filter((r) => vis[String(r['source_ref'])] === true)
      .map((r) => ({
        id: String(r['id']),
        sourceRef: String(r['source_ref']),
        pageTitle: null,
        pageVersion: r['page_version'] !== null ? Number(r['page_version']) : null,
        challengeId: r['challenge_id'] ? String(r['challenge_id']) : null,
        holeId: r['hole_id'] ? String(r['hole_id']) : null,
        projectId: String(r['project_id']),
        classification: String(r['classification']) as DecisionDriftEvent['classification'],
        proposedSummary: String(r['proposed_summary']),
        proposedExamples: parseJsonCol<ChallengeExample[] | null>(r['proposed_examples'], null),
        status: String(r['status']) as DecisionDriftEvent['status'],
        reviewedBy: r['reviewed_by'] ? String(r['reviewed_by']) : null,
        reviewedAt: toIsoUtcNullable(r['reviewed_at']),
        createdAt: toIsoUtc(r['created_at']),
      }));
  }

  async function reviewDecisionDrift(
    actorAccountId: string,
    input: ReviewDecisionDriftInput,
  ): Promise<{
    driftId: string;
    status: string;
    newChallengeRevision: number | null;
    revalidationQueued: boolean;
  }> {
    const row = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM decision_drift_events WHERE id = ?',
      [input.driftId],
    );
    if (!row || row['status'] !== 'pending_review') {
      throw new Error('Pending decision drift event not found.');
    }

    const now = nowUtcSql();
    const challengeId = row['challenge_id'] ? String(row['challenge_id']) : null;
    const holeId = row['hole_id'] ? String(row['hole_id']) : null;

    if (input.action === 'confirm_editorial') {
      // Spelling / formatting edit: restore challenge & safeguards without invalidating existing evidence!
      await db.execute(
        `UPDATE decision_drift_events
         SET status = 'editorial_dismissed', classification = 'editorial', reviewed_by = ?, reviewed_at = ?
         WHERE id = ? AND status = 'pending_review'`,
        [actorAccountId, now, input.driftId],
      );
      if (challengeId) {
        await db.execute(
          "UPDATE challenges SET status = 'active', updated_at = ? WHERE id = ? AND status = 'needs_owner_review'",
          [now, challengeId],
        );
      }
      if (holeId) {
        await db.execute(
          `UPDATE safeguard_status
           SET status = CASE WHEN last_pass_at IS NOT NULL THEN 'protected' ELSE 'unverified' END,
               reason = 'Editorial Confluence edit confirmed; prior verification evidence preserved'
           WHERE safeguard_id IN (SELECT id FROM safeguards WHERE hole_id = ?)
             AND status = 'needs_recheck'`,
          [holeId],
        );
      }
      await recordAudit(db, {
        actorAccountId,
        action: 'decision_drift.confirm_editorial',
        entity: 'decision_drift',
        entityId: input.driftId,
      });
      return {
        driftId: input.driftId,
        status: 'editorial_dismissed',
        newChallengeRevision: null,
        revalidationQueued: false,
      };
    }

    // Substantive change: create new challenge revision preserving prior evidence against the original revision
    let newRevision: number | null = null;
    if (challengeId) {
      const existingCh = await db.queryOne<Record<string, unknown>>(
        'SELECT * FROM challenges WHERE id = ?',
        [challengeId],
      );
      if (existingCh) {
        newRevision = Number(existingCh['revision']) + 1;
        const proposedExamples =
          input.revisedExamples ??
          parseJsonCol<ChallengeExample[] | null>(row['proposed_examples'], null) ??
          parseJsonCol<ChallengeExample[]>(existingCh['examples'], []);

        const newChId = ulid();
        await db.execute(
          `INSERT INTO challenges
           (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
           VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
          [
            newChId,
            String(existingCh['hole_id']),
            newRevision,
            actorAccountId,
            JSON.stringify(proposedExamples),
            typeof existingCh['versions'] === 'string'
              ? existingCh['versions']
              : JSON.stringify(existingCh['versions']),
            typeof existingCh['scope'] === 'string'
              ? existingCh['scope']
              : JSON.stringify(existingCh['scope']),
            JSON.stringify({ revisedFromDriftId: input.driftId, approvedBy: actorAccountId }),
            now,
            now,
            Boolean(existingCh['is_demo']),
          ],
        );

        // Preserve prior revision as retired so earlier evidence stays pinned to it
        await db.execute(
          "UPDATE challenges SET status = 'retired', updated_at = ? WHERE id = ?",
          [now, challengeId],
        );

        // Mark safeguards for targeted revalidation against the new revision
        const sgs = await db.queryRows<{ id: string }>(
          'SELECT id FROM safeguards WHERE hole_id = ?',
          [String(existingCh['hole_id'])],
        );
        const nowIso = new Date().toISOString();
        for (const sg of sgs) {
          await evidence.applySafeguardTransition({
            safeguardId: sg.id,
            event: {
              type: 'dependency_changed',
              checkedAt: nowIso,
              reason: `Challenge updated to revision ${newRevision} after Confluence requirement change; targeted revalidation needed`,
            },
            actorAccountId,
          });
        }
      }
    }

    await db.execute(
      `UPDATE decision_drift_events
       SET status = 'revision_approved', classification = 'substantive', reviewed_by = ?, reviewed_at = ?
       WHERE id = ? AND status = 'pending_review'`,
      [actorAccountId, now, input.driftId],
    );

    await recordAudit(db, {
      actorAccountId,
      action: 'decision_drift.approve_revision',
      entity: 'decision_drift',
      entityId: input.driftId,
      details: { newRevision },
    });

    return {
      driftId: input.driftId,
      status: 'revision_approved',
      newChallengeRevision: newRevision,
      revalidationQueued: false,
    };
  }

  // ── #4: Live Organizational Dependency Intelligence ──

  async function getDependencyIntelligence(
    viewerAccountId: string,
    projectId: string,
  ): Promise<DependencyIntelligenceResponse> {
    const viewer = access(viewerAccountId);
    const areas = await getAreasForProject(db, projectId);
    const healthRows = await graph.getGraphHealth();
    const riskHealth = healthRows.find((h) => h.jobKey === 'teams_sharing_risk');
    const graphAvailable = Boolean(riskHealth?.healthy);
    const graphFallbackNotice =
      !graphAvailable ? GRAPH_FALLBACK_NOTICE : null;

    // 1. Confirmed close calls & their safeguard statuses in this project
    const ccRows = await db.queryRows<Record<string, unknown>>(
      `SELECT cc.id, cc.consequence, cc.is_demo, a.name AS area_name
       FROM close_calls cc
       LEFT JOIN areas a ON a.id = cc.area_id
       WHERE cc.project_id = ? AND cc.status = 'confirmed' AND cc.impact_class <> 'minor'
       ORDER BY cc.occurred_at DESC LIMIT 20`,
      [projectId],
    );
    const visibleCc = await viewer.visibleIds(ccRows.map((r) => String(r['id'])));
    const restrictedCount = ccRows.length - visibleCc.size;

    const nearMisses: Parameters<typeof buildDependencyIntelligence>[0]['nearMisses'] = [];
    const areaStatus = new Map<string, ProtectionStatus>();

    for (const r of ccRows) {
      const id = String(r['id']);
      if (!visibleCc.has(id)) continue;
      const areaName = r['area_name'] ? String(r['area_name']) : projectId;
      const sgRows = await db.queryRows<{ status: ProtectionStatus }>(
        `SELECT ss.status FROM holes h
         JOIN safeguards sg ON sg.hole_id = h.id
         JOIN safeguard_status ss ON ss.safeguard_id = sg.id
         WHERE h.close_call_id = ?`,
        [id],
      );
      const status = worstProtectionStatus(sgRows.map((s) => s.status));
      const prevAreaStatus = areaStatus.get(areaName.toLowerCase());
      areaStatus.set(
        areaName.toLowerCase(),
        prevAreaStatus ? worstProtectionStatus([prevAreaStatus, status]) : status,
      );
      nearMisses.push({
        id,
        consequence: String(r['consequence']),
        areaName,
        safeguardStatus: status,
        isDemo: Boolean(r['is_demo']),
      });
    }

    // 2. Affected teams via sent callbacks + shared areas
    const cbRows = await db.queryRows<Record<string, unknown>>(
      `SELECT cr.project_id AS target_project_id, cr.match_info, cr.response,
              cb.id AS callback_id, cb.is_demo, a.name AS area_name,
              cp.status AS cp_status, cp.rationale_shared
       FROM callbacks cb
       JOIN callback_recipients cr ON cr.callback_id = cb.id
       LEFT JOIN areas a ON a.id = cb.area_id
       LEFT JOIN contrast_pairs cp ON cp.recipient_id = cr.id
       WHERE cb.source_project_id = ? AND cb.status = 'sent'`,
      [projectId],
    );

    const affectedTeams: Parameters<typeof buildDependencyIntelligence>[0]['affectedTeams'] = [];
    const seenTeams = new Set<string>();
    for (const r of cbRows) {
      const targetProj = String(r['target_project_id']);
      if (seenTeams.has(targetProj)) continue;
      seenTeams.add(targetProj);
      const mi = parseJsonCol<{ method?: string; reasons?: string[] }>(r['match_info'], {});
      const directness: DependencyDirectness =
        mi.method === 'graph'
          ? 'direct_graph'
          : mi.method === 'subscription'
            ? 'subscription'
            : 'area_clue_fallback';
      const areaName = r['area_name'] ? String(r['area_name']) : (areas[0]?.name ?? projectId);
      const hasException =
        r['response'] === 'adapt' ||
        r['cp_status'] === 'receiver_approved' ||
        r['cp_status'] === 'source_accepted';
      affectedTeams.push({
        projectId: targetProj,
        areaName,
        directness,
        reason:
          mi.reasons?.[0] ??
          (directness === 'direct_graph'
            ? 'Connected via Teamwork Graph shared repository.'
            : `Shares area "${areaName}" or matching code clues.`),
        supportingRecordRef: `callback:${String(r['callback_id'])}`,
        hasException,
        exceptionSummary: hasException
          ? String(r['rationale_shared'] ?? 'Documented cross-team behavioral exception')
          : null,
        safeguardStatus: areaStatus.get(areaName.toLowerCase()) ?? 'unverified',
        isDemo: Boolean(r['is_demo']),
      });
    }

    // 3. Query open Jira work items AS THE USER across this project + accessible affected teams
    const candidateProjects = [projectId, ...Array.from(seenTeams)].slice(0, 4);
    const openWorkItems: Parameters<typeof buildDependencyIntelligence>[0]['openWorkItems'] = [];
    const areaKeywords = areas.flatMap((a) => [
      a.name.toLowerCase(),
      ...a.paths.map((p) => p.toLowerCase().replace(/\/+$/, '')),
    ]);

    for (const proj of candidateProjects) {
      if (!(await viewer.canBrowse(proj))) continue;
      const issues = await productApi
        .searchJiraIssuesAsUser(
          `project = "${proj.replace(/"/g, '')}" AND statusCategory != Done ORDER BY updated DESC`,
          10,
        )
        .catch(() => []);
      for (const iss of issues) {
        const text = `${iss.summary} ${iss.descriptionText}`.toLowerCase();
        const matchedArea =
          areas.find(
            (a) =>
              text.includes(a.name.toLowerCase()) ||
              a.paths.some((p) => text.includes(p.toLowerCase().replace(/\/+$/, ''))),
          ) ?? (areaKeywords.length === 0 ? areas[0] : undefined);
        if (!matchedArea && areas.length > 0) continue;
        const areaName = matchedArea?.name ?? proj;
        const sgStatus = areaStatus.get(areaName.toLowerCase()) ?? 'unverified';
        const teamEntry = affectedTeams.find((t) => t.projectId === proj);
        openWorkItems.push({
          issueKey: iss.key,
          summary: iss.summary,
          projectId: proj,
          areaName,
          directness: teamEntry?.directness ?? (graphAvailable ? 'direct_graph' : 'area_clue_fallback'),
          safeguardStatus: sgStatus,
          supportingRecordRef: `jira:issue:${iss.id}`,
          isDemo: nearMisses.some((n) => n.isDemo),
        });
      }
    }

    // 4. Revised challenges
    const revisedRows = await db.queryRows<Record<string, unknown>>(
      `SELECT ch.id, ch.revision, ch.is_demo, a.name AS area_name
       FROM challenges ch
       JOIN holes h ON h.id = ch.hole_id
       JOIN close_calls cc ON cc.id = h.close_call_id
       LEFT JOIN areas a ON a.id = h.area_id
       WHERE cc.project_id = ? AND ch.status = 'active'
       ORDER BY ch.revision DESC LIMIT 5`,
      [projectId],
    );
    const revisedRules = revisedRows.map((r) => ({
      challengeId: String(r['id']),
      revision: Number(r['revision']),
      label: `${r['area_name'] ? String(r['area_name']) : projectId} shared behavioral rule`,
      projectId,
      isDemo: Boolean(r['is_demo']),
    }));

    return buildDependencyIntelligence({
      projectId,
      graphAvailable,
      graphFallbackNotice,
      restrictedCount,
      nearMisses: nearMisses.slice(0, 6),
      affectedTeams,
      openWorkItems: openWorkItems.slice(0, 12),
      revisedRules,
    });
  }

  // ── #16: Live Integration Readiness Screen ──

  async function getReadinessStatus(): Promise<ReadinessResponse> {
    const [
      bridgeSecret,
      bridgeUrl,
      graphHealth,
      demoRow,
      realRow,
      realConfRow,
      anyConfRow,
      verifiedReplayRow,
      testReportRow,
      settings,
      usage,
    ] = await Promise.all([
      secrets.getSecret(BRIDGE_SECRET_KVS_KEY).catch(() => undefined),
      secrets.getWebTriggerUrl('cc-bridge').catch(() => null),
      graph.getGraphHealth().catch(() => []),
      db.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM close_calls WHERE is_demo = TRUE'),
      db.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM close_calls WHERE is_demo = FALSE'),
      db
        .queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM citation_refs cr
           WHERE cr.source_ref LIKE 'confluence:%'
             AND NOT EXISTS (
               SELECT 1 FROM challenges ch
               WHERE cr.owner_kind = 'challenge' AND ch.id = cr.owner_id AND ch.is_demo = TRUE
             )
             AND NOT EXISTS (
               SELECT 1 FROM signals s
               JOIN close_calls cc ON cc.id = s.close_call_id
               WHERE cr.owner_kind = 'signal' AND s.id = cr.owner_id AND cc.is_demo = TRUE
             )
             AND NOT EXISTS (
               SELECT 1 FROM exposure_checks ec
               JOIN callback_recipients rec ON rec.id = ec.recipient_id
               JOIN callbacks cb ON cb.id = rec.callback_id
               WHERE cr.owner_kind = 'exposure' AND ec.id = cr.owner_id AND cb.is_demo = TRUE
             )`,
        )
        .catch(() => ({ cnt: 0 })),
      db
        .queryOne<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM citation_refs WHERE source_ref LIKE 'confluence:%'",
        )
        .catch(() => ({ cnt: 0 })),
      db
        .queryOne<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM replays WHERE provenance = 'ci_confirmed' AND result IN ('pass', 'miss') AND finished_at IS NOT NULL",
        )
        .catch(() => ({ cnt: 0 })),
      db
        .queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM test_report_checks')
        .catch(() => ({ cnt: 0 })),
      getScopedSettings(db, 'site'),
      getTodayLlmUsage(db),
    ]);

    const hasDemoData = Number(demoRow?.cnt ?? 0) > 0;
    const hasRealRecords = Number(realRow?.cnt ?? 0) > 0;
    const realConfCount = Number(realConfRow?.cnt ?? 0);
    const anyConfCount = Number(anyConfRow?.cnt ?? 0);
    const verifiedReplayCount = Number(verifiedReplayRow?.cnt ?? 0);
    const testReportCount = Number(testReportRow?.cnt ?? 0);
    const graphAnyUnhealthy = graphHealth.some((g) => !g.healthy);
    const graphAllHealthy = graphHealth.length > 0 && !graphAnyUnhealthy;
    const bitbucketConfigured = Boolean(bridgeSecret && bridgeUrl);
    const bitbucketVerified = bitbucketConfigured && (verifiedReplayCount > 0 || testReportCount > 0);
    const llmOptedIn = isExternalLlmOptedIn();
    const llmKeyPresent = getGeminiApiKey().length > 0;
    const llmKeyConfigured = isLlmConfigured();
    const llmSmallCapZero = settings.llmDailyCallsSmall === 0;
    const llmAvailable =
      llmKeyConfigured && !llmSmallCapZero && usage.small.calls < settings.llmDailyCallsSmall;

    const capabilities: ReadinessCapability[] = [
      {
        key: 'jira_capture',
        label: 'Jira capture',
        status: hasRealRecords ? 'verified' : 'configured',
        owner: 'Project lead / Jira admin',
        explanation: llmAvailable
          ? hasRealRecords
            ? 'Verified with non-demo project records. Manual reporting, Stage 1 rules, and optional explicitly enabled Gemini API screening are active.'
            : 'Configured for manual reports, Stage 1 rules, and optional explicitly enabled Gemini API screening. No non-demo records confirmed yet.'
          : !llmOptedIn
            ? hasRealRecords
              ? 'Verified with non-demo project records in deterministic rules-only mode inside Atlassian (external Gemini API is off; zero project text leaves Atlassian). Manual reporting and Stage 1 rules work without an AI key.'
              : 'Running in deterministic rules-only mode inside Atlassian (external Gemini API is off; zero project text leaves Atlassian). Manual Close Call reports, Stage 1 rules, backfill, and CI verification work without an AI key.'
            : !llmKeyPresent
              ? 'External Gemini opt-in is set, but GEMINI_API_KEY is not configured; running in deterministic rules-only mode. Manual reporting and Stage 1 rules still work.'
              : llmSmallCapZero
                ? 'Optional Gemini screening is paused (small-tier daily cap is 0); running in rules-only mode. Manual reporting and Stage 1 rules still work.'
                : 'Daily small-tier Gemini request cap reached; running in rules-only mode until reset. Manual reporting and Stage 1 rules still work.',
        recoveryAction: llmAvailable
          ? hasRealRecords
            ? null
            : 'Confirm a close call on a work item, submit a manual report, or run a 90-day backfill.'
          : !llmOptedIn
            ? hasRealRecords
              ? null
              : 'Confirm a close call on a work item, submit a manual report, or run a rules-only 90-day backfill.'
            : !llmKeyPresent
              ? 'Set encrypted GEMINI_API_KEY via Forge variables (only in an eligible non-public environment) or leave external AI disabled for rules-only mode.'
              : 'Adjust daily request caps in Settings & bridge or wait for the daily reset.',
      },
      {
        key: 'defense_map',
        label: 'Defense Map',
        status: hasRealRecords ? 'verified' : 'configured',
        owner: 'Project team',
        explanation: hasRealRecords
          ? 'Verified with non-demo project records. Defense Map, effectiveness, and timeline views are populated.'
          : hasDemoData
            ? 'Configured and currently populated with labeled demo data only (no non-demo records yet).'
            : 'Configured and empty. Anyone can explore the built-in read-only example without changing this project.',
        recoveryAction: hasRealRecords
          ? null
          : 'Explore the read-only example from any project page, or confirm a real close call.',
      },
      {
        key: 'sample_challenges',
        label: 'Interactive playground & counterexample search',
        status: 'ready',
        owner: 'Any Jira viewer',
        explanation:
          'Built-in Payments, Inventory, and Scheduling models work immediately offline with zero external setup or AI budget.',
        recoveryAction: null,
      },
      {
        key: 'confluence_evidence',
        label: 'Confluence evidence & decision drift',
        status: realConfCount > 0 ? 'verified' : anyConfCount > 0 || hasDemoData ? 'configured' : 'unknown',
        owner: 'Jira & Confluence admin',
        explanation:
          realConfCount > 0
            ? `Verified with ${realConfCount} non-demo Confluence citation(s) linked to project records.`
            : anyConfCount > 0 || hasDemoData
              ? 'Demo Confluence references exist, but no live non-demo Confluence page has been verified yet.'
              : 'Confluence access has not been verified on a live page yet; run an exposure check on a team request to link permitted pages.',
        recoveryAction:
          realConfCount > 0
            ? null
            : 'Open Team requests (Callbacks) and select "Assess our exposure" on a project with accessible Confluence pages.',
      },
      {
        key: 'teamwork_graph',
        label: 'Teamwork Graph',
        status: graphAllHealthy
          ? 'verified'
          : graphAnyUnhealthy
            ? 'fallback_active'
            : 'available',
        owner: 'Organization admin',
        explanation: graphAllHealthy
          ? `All ${graphHealth.length} recorded Teamwork Graph health probe(s) succeeded.`
          : graphAnyUnhealthy
            ? 'One or more Teamwork Graph probes failed or returned unavailable; Using Jira fallback (shared areas and code clues) instead.'
            : 'No Teamwork Graph health probe has completed yet; Jira area and code-clue fallback runs automatically until Graph is verified.',
        recoveryAction: graphAllHealthy
          ? null
          : 'Confirm org-admin Graph access and set the persisted Cypher query key in Settings & bridge.',
      },
      {
        key: 'bitbucket_verification',
        label: 'Bitbucket verification & replay pipeline',
        status: bitbucketVerified
          ? 'verified'
          : bitbucketConfigured
            ? 'configured'
            : 'setup_required',
        owner: 'Jira admin & Bitbucket workspace admin',
        docsPath: 'snippets/README.md',
        explanation: bitbucketVerified
          ? `Signed bridge is configured and received ${verifiedReplayCount} CI replay(s) and ${testReportCount} normal-build test report(s).`
          : bitbucketConfigured
            ? 'Configured locally (bridge URL and secret saved), but no Bitbucket replay or normal-build test report has arrived yet. Custom repository binding currently uses the development setup path.'
            : 'Needs setup: Bitbucket companion bridge secret is not configured yet. Local fire drills and built-in exercises still work.',
        recoveryAction: bitbucketVerified
          ? null
          : bitbucketConfigured
            ? 'Complete workspace pairing, watched branch, repository binding, patches, and test-report steps in snippets/README.md, then run a pipeline build.'
            : 'Rotate a bridge secret in Settings & bridge, paste URL + secret in Bitbucket workspace settings, and follow snippets/README.md.',
      },
      {
        key: 'external_mcp',
        label: 'External MCP client',
        status: 'optional',
        owner: 'Organization admin & developer',
        explanation:
          'Ten read/drill MCP tools (including query_org_memory and investigate_change_risk) are declared for IDE coding agents.',
        recoveryAction:
          'Enable external MCP access in Atlassian Administration and connect your MCP client to the Jira site.',
      },
    ];

    return { capabilities, hasDemoData, hasRealRecords };
  }

  // ── #17: Abandoned Async Job & Stale Replay Recovery Sweep ──

  async function recoverAbandonedJobs(options?: {
    jobTimeoutMinutes?: number;
    replayTimeoutMinutes?: number;
    nowMs?: number;
  }): Promise<{
    recoveredJobs: number;
    recoveredRuleChecks: number;
    recoveredExposureChecks: number;
    recoveredReplays: number;
  }> {
    const nowMs = options?.nowMs ?? Date.now();
    const jobCutoff = nowUtcSql(new Date(nowMs - (options?.jobTimeoutMinutes ?? 20) * 60 * 1000));
    const replayCutoff = nowUtcSql(
      new Date(nowMs - (options?.replayTimeoutMinutes ?? 120) * 60 * 1000),
    );
    const nowSql = nowUtcSql(new Date(nowMs));

    const jRes = await db.execute(
      `UPDATE jobs
       SET status = 'failed',
           error = 'Recovered abandoned background job after timeout; safe to retry.',
           updated_at = ?,
           finished_at = ?
       WHERE status IN ('queued', 'running') AND updated_at < ?`,
      [nowSql, nowSql, jobCutoff],
    );

    const rcRes = await db.execute(
      `UPDATE rule_checks
       SET status = 'failed', verdict = 'incomplete', finished_at = ?
       WHERE status IN ('queued', 'running') AND created_at < ?`,
      [nowSql, jobCutoff],
    );

    const ecRows = await db.queryRows<{ id: string; checked_at: unknown }>(
      "SELECT id, checked_at FROM exposure_checks WHERE status IN ('queued', 'running')",
    );
    const jobCutoffMs = nowMs - (options?.jobTimeoutMinutes ?? 20) * 60 * 1000;
    let recoveredExposureChecks = 0;
    for (const ec of ecRows) {
      let createdMs: number | null = null;
      if (ec.checked_at) {
        createdMs = Date.parse(toIsoUtc(ec.checked_at));
      } else {
        try {
          createdMs = decodeTime(ec.id);
        } catch {
          // Non-ULID test fixture ID: treat as stale only if explicitly older via jobs table
          createdMs = 0;
        }
      }
      if (createdMs !== null && createdMs < jobCutoffMs) {
        const res = await db.execute(
          "UPDATE exposure_checks SET status = 'failed', checked_at = ? WHERE id = ? AND status IN ('queued', 'running')",
          [nowSql, ec.id],
        );
        recoveredExposureChecks += res.affectedRows;
      }
    }

    const staleReplays = await db.queryRows<{
      id: string;
      challenge_id: string;
      challenge_revision: number;
      repo_ref: string;
      created_at: string;
    }>(
      `SELECT id, challenge_id, challenge_revision, repo_ref, created_at FROM replays
       WHERE result = 'queued' AND created_at < ?`,
      [replayCutoff],
    );
    let recoveredReplays = 0;
    for (const rp of staleReplays) {
      const upd = await db.execute(
        `UPDATE replays
         SET result = 'inconclusive',
             reason = 'Pipeline result did not arrive within the collection window; marked inconclusive.',
             finished_at = ?
         WHERE id = ? AND result = 'queued'`,
        [nowSql, rp.id],
      );
      if (upd.affectedRows > 0) {
        recoveredReplays += 1;
        const newerCompleted = await db.queryOne<{ id: string }>(
          `SELECT id FROM replays
           WHERE challenge_id = ? AND challenge_revision = ? AND repo_ref = ? AND path = 'normal'
             AND result IN ('pass', 'miss', 'inconclusive')
             AND (created_at > ? OR (created_at = ? AND id > ?))
           LIMIT 1`,
          [
            rp.challenge_id,
            Number(rp.challenge_revision),
            rp.repo_ref,
            rp.created_at,
            rp.created_at,
            rp.id,
          ],
        );
        if (newerCompleted) continue;
        const ch = await db.queryOne<{ hole_id: string }>(
          'SELECT hole_id FROM challenges WHERE id = ?',
          [rp.challenge_id],
        );
        if (ch) {
          const sgs = await db.queryRows<{ id: string }>(
            "SELECT id FROM safeguards WHERE hole_id = ? AND repo_ref = ? AND kind = 'test'",
            [ch.hole_id, rp.repo_ref],
          );
          for (const sg of sgs) {
            await evidence.applySafeguardTransition({
              safeguardId: sg.id,
              event: {
                type: 'replay',
                checkedAt: new Date(nowMs).toISOString(),
                normalOutcome: 'inconclusive',
                inconclusiveReason:
                  'Pipeline result did not arrive within the collection window; marked inconclusive.',
              },
              actorAccountId: null,
            });
          }
        }
      }
    }

    const total =
      jRes.affectedRows + rcRes.affectedRows + recoveredExposureChecks + recoveredReplays;
    if (total > 0) {
      await recordAudit(db, {
        actorAccountId: null,
        action: 'maintenance.recover_abandoned_jobs',
        entity: 'maintenance',
        entityId: 'stale-sweep',
        details: {
          recoveredJobs: jRes.affectedRows,
          recoveredRuleChecks: rcRes.affectedRows,
          recoveredExposureChecks,
          recoveredReplays,
        },
      });
    }

    return {
      recoveredJobs: jRes.affectedRows,
      recoveredRuleChecks: rcRes.affectedRows,
      recoveredExposureChecks,
      recoveredReplays,
    };
  }

  return {
    getCrossTeamVerificationMatrix,
    recordTeamVerification,
    recordDecisionDriftOnPageUpdate,
    getDecisionDriftEvents,
    reviewDecisionDrift,
    getDependencyIntelligence,
    getReadinessStatus,
    recoverAbandonedJobs,
  };
}
