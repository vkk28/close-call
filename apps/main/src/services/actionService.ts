import { createViewerAccess, queryByIds } from './viewerAccess';
import { ulid } from 'ulid';
import {
  ActionCompleteFireDrillInputSchema,
  ActionGetAgentGuardrailsInputSchema,
  ActionGetCloseCallsInputSchema,
  ActionInvestigateChangeRiskInputSchema,
  ActionQueryOrgMemoryInputSchema,
  type ProtectionStatus,
  ActionGetDefenseMapInputSchema,
  ActionGetProtectionStatusInputSchema,
  ActionPreflightAuditDiffInputSchema,
  ActionReportCloseCallInputSchema,
  ActionStartFireDrillInputSchema,
} from '@close-call/contracts';
import {
  extractCodeClues,
  findCounterexample,
  hashDrillToken,
  worstProtectionStatus,
  scoreClueOverlap,
} from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, type DbClient } from '../platform/db';
import type { PermissionGate } from '../platform/permissions';
import type { LlmRunner } from '../platform/llm';
import type { JobManager } from '../platform/jobs';
import type { ProductApiClient } from '../platform/jiraClient';
import { getFaultVectorsForProject, getLayersForProject } from '../platform/settingsStore';
import { createEvidenceService } from './evidenceService';
import { createMapService } from './mapService';
import { createCallbackService } from './callbackService';
import { createDrillService } from './drillService';
import { createGuardrailService } from './guardrailService';
import { createStrategyService } from './strategyService';
import { buildDefensePath, sha256Hex, suggestionSummary, isDemoIssue } from './captureService';

export const EMPTY_LEDGER_NOTICE =
  'No Close Call ledger records exist in this installation yet. Open Close Call from Jira to initialize or load the demo workspace.';

export interface ActionServiceDeps {
  db: DbClient;
  permissions: PermissionGate;
  llm: LlmRunner;
  jobs: JobManager;
  productApi: ProductApiClient;
}

export function createActionService(deps: ActionServiceDeps) {
  const { db, permissions, llm, jobs, productApi } = deps;
  const access = (viewer: string) => createViewerAccess(db, permissions, viewer);
  const evidence = createEvidenceService(db);
  const mapService = createMapService({ db, permissions });
  const callbackService = createCallbackService({ db, llm, permissions, jobs, productApi });
  const drillService = createDrillService(db);
  const guardrailService = createGuardrailService({ db, llm, jobs, permissions });
  const strategyService = createStrategyService({ db, permissions, productApi });

  async function isLedgerEmpty(): Promise<boolean> {
    const row = await db.queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM close_calls');
    return Number(row?.cnt ?? 0) === 0;
  }

  // 1. get_close_calls (GET, MCP)
  async function getCloseCalls(viewerAccountId: string, rawInput: unknown) {
    const input = ActionGetCloseCallsInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return { items: [], restrictedCount: 0, emptyLedgerNotice: EMPTY_LEDGER_NOTICE };
    }

    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT cc.*, a.name AS area_name, a.paths AS area_paths,
              fv.name AS fv_name, l.name AS layer_name
       FROM close_calls cc
       LEFT JOIN areas a ON a.id = cc.area_id
       LEFT JOIN fault_vectors fv ON fv.id = cc.fault_vector_id
       LEFT JOIN layers l ON l.id = cc.save_layer_id
       WHERE cc.status = 'confirmed' AND cc.impact_class <> 'minor'
       ${input.area ? 'AND LOWER(a.name) = LOWER(?)' : ''}
       ${
         input.repo
           ? `AND EXISTS (SELECT 1 FROM safeguards sg JOIN holes h ON h.id = sg.hole_id
         WHERE h.close_call_id = cc.id AND sg.repo_ref = ?)`
           : ''
       }
       ORDER BY cc.occurred_at DESC, cc.id DESC
       LIMIT 100`,
      [...(input.area ? [input.area] : []), ...(input.repo ? [input.repo] : [])],
    );

    const fileClues = input.file
      ? [input.file.toLowerCase(), ...extractCodeClues(input.file).map((c) => c.clue)]
      : [];
    const matchedRows: Array<Record<string, unknown>> = [];

    const fileMatches = input.file
      ? await queryByIds<{ close_call_id: string; clue: string }>(
          db,
          'SELECT close_call_id, clue FROM code_clues WHERE close_call_id IN (:ids)',
          rows.map((r) => String(r['id'])),
        )
      : [];

    for (const r of rows) {
      if (input.file) {
        const areaPaths = parseJsonCol<string[]>(r['area_paths'], []);
        const pathHit = areaPaths.some((p) =>
          input.file!.toLowerCase().includes(p.toLowerCase().replace(/\*+$/, '')),
        );
        const ccClues = fileMatches.filter((c) => c.close_call_id === r['id']);
        const clueHit = ccClues.some((c) =>
          fileClues.some(
            (fc) => fc.includes(c.clue.toLowerCase()) || c.clue.toLowerCase().includes(fc),
          ),
        );
        if (!pathHit && !clueHit) continue;
      }
      matchedRows.push(r);
    }

    const items: Array<Record<string, unknown>> = [];
    let restrictedCount = 0;

    const visible = await access(viewerAccountId).visibleIds(
      matchedRows.map((r) => String(r['id'])),
    );
    // Preserve chronological ordering even when the permission query returns
    // rows in index order. A hidden match must not consume the result limit.
    const permitted = matchedRows.filter((r) => visible.has(String(r['id']))).slice(0, input.limit);
    const details = await queryByIds<{
      close_call_id: string;
      id: string;
      patched_at: unknown;
      status: ProtectionStatus | null;
    }>(
      db,
      `SELECT h.close_call_id,h.id,h.patched_at,ss.status
        FROM holes h LEFT JOIN safeguards sg ON sg.hole_id=h.id
        LEFT JOIN safeguard_status ss ON ss.safeguard_id=sg.id
        WHERE h.close_call_id IN (:ids)`,
      permitted.map((row) => String(row['id'])),
    );
    for (const r of matchedRows) {
      const id = String(r['id']);
      const isDemo = Boolean(r['is_demo']);
      if (!visible.has(id)) {
        restrictedCount += 1;
        continue;
      }

      if (items.length >= input.limit) break;
      const holes = details.filter((detail) => detail.close_call_id === id);
      const protectionStatus = worstProtectionStatus(
        holes.flatMap((h) => (h.status ? [h.status] : [])),
      );

      const ageDays = Math.max(
        0,
        Math.floor((Date.now() - Date.parse(toIsoUtc(r['occurred_at']))) / (24 * 60 * 60 * 1000)),
      );

      items.push({
        id,
        consequence: String(r['consequence']),
        areaName: r['area_name'] ? String(r['area_name']) : null,
        faultVector: r['fv_name'] ? String(r['fv_name']) : null,
        savedByLayer: r['layer_name'] ? String(r['layer_name']) : null,
        path: parseJsonCol(r['path'], []),
        protectionStatus,
        openHoles: new Set(holes.filter((h) => !h.patched_at).map((h) => h.id)).size,
        ageDays,
        isDemo,
      });
    }

    return { items, restrictedCount, emptyLedgerNotice: null };
  }

  // 2. get_defense_map (GET, MCP)
  async function getDefenseMap(viewerAccountId: string, rawInput: unknown) {
    const input = ActionGetDefenseMapInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return { emptyLedgerNotice: EMPTY_LEDGER_NOTICE };
    }

    await access(viewerAccountId).requireProject(input.projectKey);
    let areaId: string | null = null;
    if (input.area) {
      const a = await db.queryOne<{ id: string }>(
        'SELECT id FROM areas WHERE project_id = ? AND LOWER(name) = LOWER(?)',
        [input.projectKey, input.area],
      );
      if (!a) return { emptyLedgerNotice: 'No accessible area matched this project.' };
      areaId = a.id;
    }
    const map = await mapService.getDefenseMap(viewerAccountId, {
      projectId: input.projectKey,
      areaId,
      windowDays: input.windowDays,
    });

    // Return compact payload (<100 KB, fast for Rovo/MCP)
    return {
      projectId: map.projectId,
      areaName: map.areaName,
      windowDays: map.windowDays,
      totals: map.totals,
      lanes: map.lanes.map((l) => ({
        name: l.name,
        totalCount: l.totalCount,
        escapeCount: l.escapeCount,
        summaryText: l.summaryText,
      })),
      protectionLostCount: map.protectionLostCards.length,
      notices: map.notices,
      hasDemoData: map.hasDemoData,
      emptyLedgerNotice: null,
    };
  }

  // 3. get_protection_status (GET, MCP)
  async function getProtectionStatus(viewerAccountId: string, rawInput: unknown) {
    const input = ActionGetProtectionStatusInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return { safeguards: [], emptyLedgerNotice: EMPTY_LEDGER_NOTICE };
    }

    const list = await evidence.getProtectionStatusList({
      projectId: input.projectKey,
      areaId: input.area,
      onlyProblems: true,
    });

    return {
      safeguards: (await access(viewerAccountId).filterHoles(list)).slice(0, 50).map((s) => ({
        isDemo: s.isDemo,
        safeguardId: s.safeguardId,
        holeId: s.holeId,
        identifier: s.identifier,
        areaName: s.areaName,
        status: s.status,
        reason: s.reason,
        lastCheckedAt: s.lastCheckedAt,
      })),
      emptyLedgerNotice: null,
    };
  }

  // 4. report_close_call (CREATE, MCP) -> Pending suggestion ONLY, never auto-confirmed!
  async function reportCloseCall(viewerAccountId: string, rawInput: unknown) {
    const input = ActionReportCloseCallInputSchema.parse(rawInput ?? {});
    const issue = await permissions.resolveIssue?.(input.issueKey);
    if (!issue) throw new Error('Work item unavailable.');
    const projectId = issue.projectKey;
    await access(viewerAccountId).requireProject(projectId);
    const layers = await getLayersForProject(db, projectId);
    const vectors = await getFaultVectorsForProject(db, projectId);
    const fv =
      vectors.find((v) => v.keyName === input.faultVector) ??
      vectors.find((v) => v.keyName === 'other') ??
      vectors[0]!;
    const layer =
      layers.find((l) => l.keyName === input.caughtBy) ??
      layers.find((l) => l.keyName === 'human_review') ??
      layers[0]!;

    const id = ulid();
    const now = nowUtcSql();
    const path = buildDefensePath(layers, layer.id);

    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES (?, ?, ?, NULL, ?, ?, 'customer', ?, ?, 'suggested', ?, 'agent', FALSE, NULL, NULL, NULL, ?, NULL, ?, ?, ?)`,
      [
        id,
        projectId,
        issue.id,
        fv.id,
        suggestionSummary(fv.name, 'customer', input.consequence),
        layer.id,
        JSON.stringify(path),
        viewerAccountId,
        now,
        now,
        now,
        await isDemoIssue(db, issue.id),
      ],
    );

    await db.execute(
      `INSERT INTO signals
       (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
       VALUES (?, ?, 'mcp', 'mcp', ?, ?, ?, ?, '{}', ?)`,
      [ulid(), id, `jira:issue:${issue.id}`, sha256Hex(id), viewerAccountId, now, now],
    );

    return {
      suggestionId: id,
      status: 'suggested',
      note: 'Pending a person’s confirmation in Close Call; never auto-confirmed.',
    };
  }

  // 5. preflight_audit_diff (GET, MCP) -> Extracts clues in memory; diff is NEVER stored!
  async function preflightAuditDiff(viewerAccountId: string, rawInput: unknown) {
    const input = ActionPreflightAuditDiffInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return {
        closeCalls: [],
        openHoles: [],
        callbacks: [],
        guardrails: { label: 'team-approved review rules' as const, rules: [] },
        protectionStatus: [],
        emptyLedgerNotice: EMPTY_LEDGER_NOTICE,
      };
    }

    let filesList: string[] = [];
    try {
      const parsed = JSON.parse(input.files);
      if (
        !Array.isArray(parsed) ||
        parsed.length === 0 ||
        parsed.length > 100 ||
        !parsed.every((p) => typeof p === 'string' && p.trim() && p.length <= 255)
      )
        throw new Error();
      filesList = parsed;
    } catch {
      throw new Error('files input must be a JSON array of file path strings.');
    }

    // Extract code clues purely in memory — NEVER write diffExcerpt to SQL or logs
    const inMemoryClues = [
      ...filesList.map((f) => f.toLowerCase()),
      ...extractCodeClues(input.diffExcerpt.slice(0, 24576)).map((c) => c.clue),
    ];

    const clueKeys = [...new Set(inMemoryClues.map((c) => c.toLowerCase()))].slice(0, 500);
    const statsRows = await queryByIds<{ clue: string; doc_count: number }>(
      db,
      'SELECT clue, doc_count FROM clue_stats WHERE LOWER(clue) IN (:ids)',
      clueKeys,
    );
    const docCounts: Record<string, number> = {};
    for (const s of statsRows) docCounts[s.clue.toLowerCase()] = Number(s.doc_count);
    const totalRow = await db.queryOne<{ cnt: number }>(
      'SELECT COUNT(DISTINCT source_ref) AS cnt FROM code_clues',
    );
    const totalSources = Math.max(Number(totalRow?.cnt ?? 1), 1);

    // Match close calls by rarity-weighted clue overlap or area path match
    const allCcClues = await queryByIds<{ close_call_id: string; clue: string }>(
      db,
      `SELECT cl.close_call_id, cl.clue FROM code_clues cl JOIN close_calls cc ON cc.id=cl.close_call_id
      WHERE cc.status='confirmed' AND cc.impact_class <> 'minor' AND LOWER(cl.clue) IN (:ids)`,
      clueKeys,
    );
    const scopedCalls = input.repo
      ? new Set(
          (
            await db.queryRows<{ close_call_id: string }>(
              'SELECT DISTINCT h.close_call_id FROM holes h JOIN safeguards sg ON sg.hole_id=h.id WHERE sg.repo_ref=?',
              [input.repo],
            )
          ).map((row) => row.close_call_id),
        )
      : null;
    const cluesByCc = new Map<string, string[]>();
    for (const row of allCcClues) {
      if (scopedCalls && !scopedCalls.has(row.close_call_id)) continue;
      const arr = cluesByCc.get(row.close_call_id) ?? [];
      arr.push(row.clue);
      cluesByCc.set(row.close_call_id, arr);
    }

    const scoredIds: Array<{ id: string; score: number; matchedClues: string[] }> = [];
    for (const [ccId, targetClues] of cluesByCc.entries()) {
      const match = scoreClueOverlap(inMemoryClues, targetClues, docCounts, totalSources);
      if (match.score > 0) {
        scoredIds.push({
          id: ccId,
          score: match.score,
          matchedClues: match.matchedClues.map((m) => m.clue),
        });
      }
    }
    scoredIds.sort((a, b) => b.score - a.score);

    // Also include path-based close calls via getCloseCalls for first few files
    const matchedCloseCalls: Array<Record<string, unknown>> = [];
    const seenCc = new Set<string>();
    const viewer = access(viewerAccountId);
    const top = scoredIds.slice(0, 10);
    const visible = await viewer.visibleIds(top.map((e) => e.id));
    for (const entry of top) {
      if (!visible.has(entry.id)) continue;
      const cc = await db.queryOne<Record<string, unknown>>(
        `SELECT cc.*, a.name AS area_name, fv.name AS fv_name
         FROM close_calls cc
         LEFT JOIN areas a ON a.id = cc.area_id
         LEFT JOIN fault_vectors fv ON fv.id = cc.fault_vector_id
         WHERE cc.id = ? AND cc.status = 'confirmed'`,
        [entry.id],
      );
      if (!cc) continue;
      const isDemo = Boolean(cc['is_demo']);
      seenCc.add(entry.id);
      matchedCloseCalls.push({
        id: entry.id,
        consequence: String(cc['consequence']),
        areaName: cc['area_name'] ? String(cc['area_name']) : null,
        faultVector: cc['fv_name'] ? String(cc['fv_name']) : null,
        matchedClues: entry.matchedClues.slice(0, 5),
        isDemo,
      });
    }

    for (const f of filesList.slice(0, 5)) {
      const byFile = await getCloseCalls(viewerAccountId, { file: f, repo: input.repo, limit: 5 });
      for (const item of byFile.items) {
        const id = String(item['id']);
        if (!seenCc.has(id)) {
          seenCc.add(id);
          matchedCloseCalls.push(item);
        }
      }
    }

    const ids = matchedCloseCalls.map((c) => String(c['id']));
    const approvedCallbacks = await queryByIds<{
      id: string;
      lesson: string;
      proposed_fix: string | null;
      is_demo: number;
    }>(
      db,
      "SELECT id, lesson, proposed_fix, is_demo FROM callbacks WHERE status = 'sent' AND source_close_call_id IN (:ids) ORDER BY approved_at DESC LIMIT 10",
      ids,
    );
    const relevantHoles = await queryByIds<{
      id: string;
      patched_at: unknown;
      artifact_kind: string;
      artifact_ref: string | null;
      is_demo: boolean;
    }>(
      db,
      'SELECT id,patched_at,artifact_kind,artifact_ref,is_demo FROM holes WHERE close_call_id IN (:ids)',
      ids,
    );
    const openHoles = relevantHoles
      .filter((h) => !h.patched_at)
      .map((h) => ({
        holeId: h.id,
        artifactKind: h.artifact_kind,
        artifactRef: h.artifact_ref,
        isDemo: Boolean(h.is_demo),
      }));
    const allowedHoles = new Set(relevantHoles.map((h) => h.id));
    const guardrails = await guardrailService.serveApprovedGuardrails({
      actorAccountId: viewerAccountId,
      files: filesList,
      repo: input.repo,
    });
    const protectionStatus = await evidence.getProtectionStatusList({ onlyProblems: true });

    return {
      closeCalls: matchedCloseCalls.slice(0, 15),
      openHoles: openHoles.slice(0, 15),
      callbacks: approvedCallbacks.map((c) => ({
        id: c.id,
        isDemo: Boolean(c.is_demo),
        lesson: c.lesson,
        proposedFix: c.proposed_fix,
      })),
      guardrails: { label: 'team-approved review rules' as const, rules: guardrails },
      protectionStatus: protectionStatus.filter((s) => allowedHoles.has(s.holeId)).slice(0, 10),
      emptyLedgerNotice: null,
    };
  }

  // 6. start_fire_drill (CREATE, MCP)
  async function startFireDrill(viewerAccountId: string, rawInput: unknown) {
    const input = ActionStartFireDrillInputSchema.parse(rawInput ?? {});
    const challenge = await drillService.getChallenge(input.challengeId ?? input.holeId!);
    if (!challenge || (input.holeId && input.holeId !== challenge.holeId))
      throw new Error('Challenge unavailable.');
    await access(viewerAccountId).requireHole(challenge.holeId);
    return drillService.startFireDrill(viewerAccountId, input);
  }

  // 7. complete_fire_drill (UPDATE, MCP)
  async function completeFireDrill(viewerAccountId: string, rawInput: unknown) {
    const input = ActionCompleteFireDrillInputSchema.parse(rawInput ?? {});
    const challenge = await db.queryOne<{ hole_id: string }>(
      'SELECT c.hole_id FROM fire_drills d JOIN challenges c ON c.id = d.challenge_id WHERE d.token_hash = ? AND d.account_id = ?',
      [hashDrillToken(input.token), viewerAccountId],
    );
    if (!challenge) throw new Error('Invalid fire drill token.');
    await access(viewerAccountId).requireHole(challenge.hole_id);
    return drillService.completeFireDrill(viewerAccountId, {
      token: input.token,
      path: input.path,
      commit: input.commit,
      resultsJson: input.results,
    });
  }

  // 8. get_agent_guardrails (GET, MCP)
  async function getAgentGuardrails(viewerAccountId: string, rawInput: unknown) {
    const input = ActionGetAgentGuardrailsInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return {
        label: 'team-approved review rules' as const,
        rules: [],
        emptyLedgerNotice: EMPTY_LEDGER_NOTICE,
      };
    }
    const rules = await guardrailService.serveApprovedGuardrails({
      actorAccountId: viewerAccountId,
      area: input.area,
      file: input.file,
      repo: input.repo,
    });
    return {
      label: 'team-approved review rules' as const,
      rules,
      emptyLedgerNotice: null,
    };
  }

  // 9. get_exposure_check (GET, Rovo only)
  async function getExposureCheck(viewerAccountId: string, rawInput: { callbackId?: string }) {
    const id = String(rawInput?.callbackId ?? '');
    if (!id) throw new Error('callbackId is required.');
    const recipients = await db.queryRows<{ id: string; project_id: string }>(
      `SELECT r.id, r.project_id FROM callback_recipients r JOIN callbacks c ON c.id = r.callback_id
       WHERE (r.id = ? OR r.callback_id = ?) AND c.status = 'sent' AND r.delivered_at IS NOT NULL ORDER BY r.id`,
      [id, id],
    );
    const viewer = access(viewerAccountId);
    const allowed = [];
    for (const recipient of recipients) {
      if (await viewer.canBrowse(recipient.project_id)) allowed.push(recipient);
    }
    if (allowed.length > 1)
      return {
        found: false,
        note: 'Choose a recipientId from list_callbacks for the receiving project.',
      };
    const check = allowed[0]
      ? await callbackService.getExposureCheck(viewerAccountId, allowed[0].id)
      : null;
    if (!check) {
      return { found: false, note: "The records checked don't show an exposure check yet." };
    }
    return { found: true, check };
  }

  // 10. list_callbacks (GET, Rovo only)
  async function listCallbacks(viewerAccountId: string, rawInput: { projectKey?: string }) {
    const projectKey = String(rawInput?.projectKey ?? '');
    if (!projectKey) throw new Error('projectKey is required.');
    await access(viewerAccountId).requireProject(projectKey);
    return callbackService.getCallbackInbox(viewerAccountId, projectKey);
  }

  // 11. explain_hole (GET, Rovo only)
  async function explainHole(viewerAccountId: string, rawInput: { holeId?: string }) {
    const holeId = String(rawInput?.holeId ?? '');
    if (!holeId) throw new Error('holeId is required.');
    await access(viewerAccountId).requireHole(holeId);
    const detail = await evidence.getHoleDetail(holeId);
    if (!detail) return { found: false, note: "The records checked don't show this hole." };

    let nextStep = 'No further action needed.';
    if (detail.safeguards.some((s) => s.status === 'protection_lost')) {
      nextStep =
        'Protection lost: compare test selection, repair discovery or assertion, and replay.';
    } else if (!detail.patchedAt) {
      nextStep =
        detail.artifactKind === 'guardrail'
          ? 'Review and approve the drafted guardrail rule.'
          : 'Add the missing safeguard test or check and confirm it in CI.';
    } else if (!detail.demonstratedAt) {
      nextStep = 'Run a three-way fire drill or CI replay against the challenge.';
    } else if (!detail.observedAt) {
      nextStep =
        'Protected and demonstrated; waiting for ordinary work to trigger an Observed catch.';
    }

    return {
      found: true,
      hole: detail,
      claimCard: detail.claimCard ?? null,
      nextStep,
    };
  }

  // 12. investigate_change_risk (GET, Rovo & MCP — #7 Multi-step prevention investigation)
  async function investigateChangeRisk(viewerAccountId: string, rawInput: unknown) {
    const input = ActionInvestigateChangeRiskInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return {
        findings: [],
        visibleWorkItems: [],
        insufficientEvidence: true,
        insufficientEvidenceReason: EMPTY_LEDGER_NOTICE,
        requiresHumanApprovalNote:
          'Close Call is advisory only. Human confirmation is required for any repair work item, challenge revision, or cross-team sharing.',
        emptyLedgerNotice: EMPTY_LEDGER_NOTICE,
      };
    }

    const viewer = access(viewerAccountId);
    if (input.projectKey) {
      await viewer.requireProject(input.projectKey);
    }

    // 1. Gather visible sprint/open work items matching project & query terms
    const terms = Array.from(
      new Set(
        `${input.query} ${input.area ?? ''} ${input.proposedChange ?? ''}`
          .toLowerCase()
          .split(/[^a-z0-9_-]+/)
          .filter((w) => w.length >= 4),
      ),
    ).slice(0, 6);

    const visibleWorkItems: Array<{ key: string; summary: string }> = [];
    if (input.projectKey) {
      const issues = await productApi
        .searchJiraIssuesAsUser(
          `project = "${input.projectKey.replace(/"/g, '')}" AND statusCategory != Done ORDER BY updated DESC`,
          10,
        )
        .catch(() => []);
      for (const iss of issues) {
        const hay = `${iss.summary} ${iss.descriptionText}`.toLowerCase();
        if (terms.length === 0 || terms.some((t) => hay.includes(t))) {
          visibleWorkItems.push({ key: iss.key, summary: iss.summary });
        }
      }
    }

    // 2. Retrieve confirmed near misses visible to the viewer
    const ccRes = await getCloseCalls(viewerAccountId, {
      area: input.area,
      limit: 15,
    });
    const relevantCloseCalls = ccRes.items.filter((item) => {
      if (terms.length === 0) return true;
      const hay = `${item['consequence'] ?? ''} ${item['areaName'] ?? ''} ${item['faultVector'] ?? ''}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
    const effectiveCloseCalls = relevantCloseCalls.length > 0 ? relevantCloseCalls : ccRes.items;

    // 3. Check current protection status (lost / needs_recheck / inconclusive)
    const protection = await getProtectionStatus(viewerAccountId, {
      projectKey: input.projectKey,
      area: input.area,
    });

    // 4. Check approved cross-team exceptions (contrast pairs) & decision drift events
    const findings: Array<{
      topic: string;
      severity:
        | 'protection_lost'
        | 'exception_conflict'
        | 'decision_drift'
        | 'open_hole'
        | 'historical_pattern';
      summary: string;
      sources: string[];
      recommendedNextStep: string;
    }> = [];

    for (const sg of protection.safeguards.slice(0, 5)) {
      findings.push({
        topic: `${sg.areaName ?? 'Safeguard'} · ${sg.identifier}`,
        severity: sg.status === 'protection_lost' ? 'protection_lost' : 'open_hole',
        summary:
          sg.status === 'protection_lost'
            ? `The normal build may pass, but safeguard ${sg.identifier} currently reports Protection lost (${sg.reason ?? 'defect no longer rejected'}).`
            : `Safeguard ${sg.identifier} currently reports ${sg.status.replace('_', ' ')} (${sg.reason ?? 'revalidation required'}).`,
        sources: [`safeguard:${sg.safeguardId}`, `hole:${sg.holeId}`],
        recommendedNextStep:
          'Compare normal-build test selection, inspect assertion strength, and rerun the approved behavioral challenge.',
      });
    }

    if (input.projectKey) {
      const driftEvents = await strategyService.getDecisionDriftEvents(
        viewerAccountId,
        input.projectKey,
      );
      for (const drift of driftEvents.filter((d) => d.status === 'pending_review').slice(0, 3)) {
        findings.push({
          topic: 'Confluence decision drift',
          severity: 'decision_drift',
          summary: drift.proposedSummary,
          sources: [drift.sourceRef],
          recommendedNextStep:
            'Review the Confluence change to confirm whether it is editorial or requires a revised challenge.',
        });
      }

      const inbox = await callbackService.getCallbackInbox(viewerAccountId, input.projectKey);
      for (const cb of inbox.callbacks.slice(0, 5)) {
        if (cb.exposureCheck?.fit?.verdict === 'conflicts' && !cb.exposureCheck.fit.hiddenDueToPermissions) {
          findings.push({
            topic: `Cross-team exception (${cb.areaName ?? 'Shared area'})`,
            severity: 'exception_conflict',
            summary: `Proposed fix conflicts with documented team policy: ${cb.exposureCheck.fit.explanation}`,
            sources: cb.exposureCheck.fit.citations.map((c) => c.sourceRef),
            recommendedNextStep:
              'Preserve the documented exception by adopting the approved contrasting behavioral pair instead of a blanket limit.',
          });
        }
      }
    }

    // Check source-accepted contrast pairs on visible close calls
    const visibleCcIds = effectiveCloseCalls.map((c) => String(c['id']));
    if (visibleCcIds.length > 0) {
      const acceptedPairs = await queryByIds<{
        id: string;
        rationale_shared: string | null;
        examples: unknown;
      }>(
        db,
        `SELECT cp.id, cp.rationale_shared, cp.examples
         FROM contrast_pairs cp
         JOIN callbacks cb ON cb.id = cp.callback_id
         WHERE cb.source_close_call_id IN (:ids) AND cp.status = 'source_accepted'`,
        visibleCcIds,
      );
      for (const pair of acceptedPairs.slice(0, 3)) {
        const examples = parseJsonCol<Array<{ label?: string; sequence?: string[]; expected?: string[] }>>(
          pair.examples,
          [],
        );
        const allowsMultipleDistinctOps = examples.some(
          (ex) => Array.isArray(ex.expected) && new Set(ex.expected).size >= 2,
        );
        const proposedCapsPerOrder =
          Boolean(input.proposedChange) &&
          /\b(?:one|single|max(?:imum)?\s+1|at\s+most\s+one)\b[\w\s-]{0,30}\b(?:per\s+order)\b/i.test(
            input.proposedChange!,
          );
        const proposalConflicts = proposedCapsPerOrder && allowsMultipleDistinctOps;
        findings.push({
          topic: proposalConflicts
            ? 'Proposed change conflicts with approved cross-team exception'
            : 'Approved cross-team behavioral exception',
          severity: 'exception_conflict',
          summary: proposalConflicts
            ? `Proposed restriction ("${input.proposedChange}") would block a documented legitimate exception: ${pair.rationale_shared ?? 'multiple distinct authorized operations on the same order must succeed.'}`
            : (pair.rationale_shared ??
              'An approved cross-team exception requires preserving legitimate distinct operations while rejecting duplicates.'),
          sources: [`contrast_pair:${pair.id}`],
          recommendedNextStep: proposalConflicts
            ? 'Replace the per-order limit with per-operation deduplication (allow distinct authorized shipments while deduplicating retries of the same operation) and verify both contrast-pair cases.'
            : 'Verify both the duplicate-rejection case and the legitimate-exception case in your challenge run.',
        });
      }
    }

    if (effectiveCloseCalls.length > 0) {
      findings.push({
        topic: `Recorded near misses (${effectiveCloseCalls.length} visible)`,
        severity: 'historical_pattern',
        summary: `${effectiveCloseCalls.length} confirmed near miss(es) match this scope. Most recent: ${String(effectiveCloseCalls[0]!['consequence'])}.`,
        sources: effectiveCloseCalls.slice(0, 5).map((c) => `close_call:${String(c['id'])}`),
        recommendedNextStep:
          'Load team-approved guardrails via get_agent_guardrails and verify active behavioral challenges before merging.',
      });
    }

    const unavailableEvidence: string[] = [];
    if (!input.projectKey) {
      unavailableEvidence.push(
        'Open Jira work items, Confluence decision drift, and receiving-team callback conflicts were not checked because no projectKey was provided.',
      );
    }
    if (ccRes.restrictedCount > 0) {
      unavailableEvidence.push(
        `${ccRes.restrictedCount} matching close call(s) were excluded because of source permissions.`,
      );
    }
    const scopePrompt =
      !input.projectKey && !input.area
        ? 'Specify a Jira project key (for example BILL) or area name to check open work items, policy drift, and team-specific exceptions.'
        : null;

    const insufficientEvidence = findings.length === 0;
    const lead = findings[0] ?? null;
    const headlineFinding = lead
      ? `${lead.topic}: ${lead.summary}`
      : "The records checked don't establish enough evidence for this scope.";
    const nextCheck = lead
      ? lead.recommendedNextStep
      : scopePrompt ??
        'Confirm relevant close calls or verify project and Confluence permissions.';

    return {
      headlineFinding,
      nextCheck,
      scopePrompt,
      unavailableEvidence,
      query: input.query,
      projectKey: input.projectKey ?? null,
      area: input.area ?? null,
      visibleWorkItems,
      findings,
      restrictedCount: ccRes.restrictedCount,
      insufficientEvidence,
      insufficientEvidenceReason: insufficientEvidence
        ? "The records checked don't establish enough evidence for this scope. Confirm relevant close calls or verify project/Confluence permissions."
        : null,
      requiresHumanApprovalNote:
        'Close Call is advisory only. Human approval is required before creating repair issues, revising challenges, or sharing lessons across teams.',
      emptyLedgerNotice: null,
    };
  }

  // 13. query_org_memory (GET, MCP & Rovo — #8 IDE-native organizational memory)
  async function queryOrgMemory(viewerAccountId: string, rawInput: unknown) {
    const input = ActionQueryOrgMemoryInputSchema.parse(rawInput ?? {});
    if (await isLedgerEmpty()) {
      return {
        confirmedLessons: [],
        behavioralConstraints: [],
        smallestCounterexample: null,
        legitimateExceptions: [],
        currentVerificationStatus: [],
        guardrails: { label: 'team-approved review rules' as const, rules: [] },
        accessibleSources: [],
        restrictedCount: 0,
        activeChallengeId: null,
        emptyLedgerNotice: EMPTY_LEDGER_NOTICE,
      };
    }

    if (input.projectKey) {
      await access(viewerAccountId).requireProject(input.projectKey);
    }

    const ccRes = await getCloseCalls(viewerAccountId, {
      area: input.area,
      repo: input.repo,
      file: input.file,
      limit: 10,
    });
    const ccIds = ccRes.items.map((i) => String(i['id']));

    // Active challenges & behavioral constraints on visible close calls
    const challengeRows = await queryByIds<Record<string, unknown>>(
      db,
      `SELECT ch.id, ch.hole_id, ch.revision, ch.examples, ch.versions, ch.scope, ch.status, ch.is_demo
       FROM challenges ch
       JOIN holes h ON h.id = ch.hole_id
       WHERE h.close_call_id IN (:ids) AND ch.status = 'active'
       ORDER BY ch.revision DESC`,
      ccIds,
    );

    const behavioralConstraints = challengeRows.slice(0, 5).map((ch) => ({
      challengeId: String(ch['id']),
      holeId: String(ch['hole_id']),
      revision: Number(ch['revision']),
      examples: parseJsonCol(ch['examples'], []),
      scope: parseJsonCol(ch['scope'], { repoRef: '', paths: [] }),
      isDemo: Boolean(ch['is_demo']),
    }));

    // Accepted legitimate exceptions (de-identified only — never private receiver evidence!)
    const exceptionRows = await queryByIds<{
      id: string;
      rationale_shared: string | null;
      examples: unknown;
    }>(
      db,
      `SELECT cp.id, cp.rationale_shared, cp.examples
       FROM contrast_pairs cp
       JOIN callbacks cb ON cb.id = cp.callback_id
       WHERE cb.source_close_call_id IN (:ids) AND cp.status = 'source_accepted'`,
      ccIds,
    );

    const guardrails = await guardrailService.serveApprovedGuardrails({
      actorAccountId: viewerAccountId,
      area: input.area,
      file: input.file,
      repo: input.repo,
    });

    const visibleHoleIds = new Set(behavioralConstraints.map((b) => b.holeId));
    const allProt = await evidence.getProtectionStatusList({
      projectId: input.projectKey,
      areaId: input.area,
      onlyProblems: false,
    });
    const permittedProt = await access(viewerAccountId).filterHoles(allProt);
    const statusPriority: Record<ProtectionStatus, number> = {
      protection_lost: 0,
      needs_recheck: 1,
      inconclusive: 2,
      unverified: 3,
      protected: 4,
    };
    const currentVerificationStatus = permittedProt
      .filter((s) => visibleHoleIds.size === 0 || visibleHoleIds.has(s.holeId))
      .sort((a, b) => statusPriority[a.status] - statusPriority[b.status])
      .slice(0, 10);

    // Derive smallest known counterexample from domain context (retry/payment, inventory, or scheduling)
    const hintText = `${input.question ?? ''} ${input.file ?? ''} ${input.area ?? ''}`.toLowerCase();
    const inferredDomain = /invent|stock|reserv/.test(hintText)
      ? 'inventory'
      : /schedul|appoint|dst|timezone/.test(hintText)
        ? 'scheduling'
        : 'payments';
    const ce =
      ccRes.items.length > 0
        ? findCounterexample({
            domain: inferredDomain,
            variant: 'original',
            selectedAssertions:
              inferredDomain === 'payments'
                ? ['total_amount', 'capture_count']
                : inferredDomain === 'inventory'
                  ? ['stock_non_negative', 'reserved_units_match']
                  : ['occurrence_count_matches', 'non_empty_schedule'],
            maxLength: 4,
          })
        : null;

    const accessibleSources = Array.from(
      new Set([
        ...ccIds.map((id) => `close_call:${id}`),
        ...behavioralConstraints.map((c) => `challenge:${c.challengeId}`),
        ...exceptionRows.map((e) => `contrast_pair:${e.id}`),
      ]),
    );

    const unavailableEvidence: string[] = [];
    if (!input.projectKey && !input.area && !input.file && !input.repo) {
      unavailableEvidence.push(
        'No projectKey, area, file, or repo filter was supplied — results are broad across accessible records.',
      );
    }
    if (ccRes.restrictedCount > 0) {
      unavailableEvidence.push(
        `${ccRes.restrictedCount} matching close call(s) were excluded due to permissions.`,
      );
    }
    const nextCheck =
      currentVerificationStatus.some((s) => s.status === 'protection_lost')
        ? 'At least one safeguard reports Protection lost: compare normal-build test selection and assertion strength, then rerun the active challenge.'
        : behavioralConstraints[0]
          ? `Run the active behavioral challenge (${behavioralConstraints[0].challengeId}) and check legitimate exceptions before merging.`
          : 'Provide a projectKey, area, or file path to narrow matching safeguards and guardrails.';

    return {
      nextCheck,
      unavailableEvidence,
      confirmedLessons: ccRes.items,
      behavioralConstraints,
      smallestCounterexample: ce
        ? {
            modelLabel: ce.modelLabel,
            domain: ce.domain,
            sequence: ce.counterexampleSequence,
            expectedSummary: ce.expectedSummary,
            actualSummary: ce.actualSummary,
            explanation: ce.explanation,
          }
        : null,
      legitimateExceptions: exceptionRows.map((e) => ({
        id: e.id,
        rationale: e.rationale_shared,
        examples: parseJsonCol(e.examples, []),
      })),
      currentVerificationStatus,
      guardrails: { label: 'team-approved review rules' as const, rules: guardrails },
      accessibleSources,
      restrictedCount: ccRes.restrictedCount,
      activeChallengeId: behavioralConstraints[0]?.challengeId ?? null,
      emptyLedgerNotice: null,
    };
  }

  return {
    getCloseCalls,
    getDefenseMap,
    getProtectionStatus,
    reportCloseCall,
    preflightAuditDiff,
    startFireDrill,
    completeFireDrill,
    getAgentGuardrails,
    getExposureCheck,
    listCallbacks,
    explainHole,
    investigateChangeRisk,
    queryOrgMemory,
    drillService,
    guardrailService,
  };
}
