import { createViewerAccess, queryByIds } from './viewerAccess';
import crypto from 'node:crypto';
import { ulid } from 'ulid';
import {
  LlmClassificationOutputSchema,
  type ArtifactKind,
  type CloseCallOrigin,
  type CloseCallSummary,
  type ConfirmCloseCallInput,
  type ConfirmCloseCallResponse,
  type DismissSuggestionInput,
  type GetIssueCloseCallsInput,
  type GetIssueCloseCallsResponse,
  type InferAreaOutput,
  type LayerConfig,
  type PathStep,
  type PreviewClassificationOutput,
  type ReportCloseCallInput,
  type SignalKind,
  type SuggestionCard,
} from '@close-call/contracts';
import {
  attributeCatcher,
  buildClassificationMessages,
  canViewSuggestion,
  decideClassification,
  decideMerge,
  extractCodeClues,
  formatCatcherDisplay,
  inferAreaDeterministic,
  worstProtectionStatus,
  runStage1Rules,
} from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, toIsoUtcNullable, type DbClient } from '../platform/db';
import { getTodayLlmUsage, type LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import { recordAudit } from '../platform/audit';
import {
  getAreasForProject,
  getFaultVectorsForProject,
  getLayersForProject,
  getScopedSettings,
} from '../platform/settingsStore';
import type { ProductApiClient } from '../platform/jiraClient';

export interface CaptureServiceDeps {
  db: DbClient;
  llm: LlmRunner;
  permissions: PermissionGate;
  productApi: ProductApiClient;
  onAfterConfirm?: (params: {
    closeCallId: string;
    projectId: string;
    issueId: string | null;
    areaId: string | null;
    faultVectorId: string;
    consequence: string;
    proposedFix: string | null;
    actorAccountId: string;
    aiReviewHoleIds: string[];
  }) => Promise<{ callbackId: string | null; graphFallbackNotice: string | null }>;
  computeAdvisories?: (params: {
    viewerAccountId: string;
    projectId: string;
    issueId: string;
    areaIds: string[];
    clueList: string[];
  }) => Promise<GetIssueCloseCallsResponse['advisories']>;
  getForeshadowingForIssue?: (params: {
    issueId: string;
    projectId: string;
    viewerAccountId: string;
  }) => Promise<GetIssueCloseCallsResponse['foreshadowing']>;
}

export interface CaptureSignalInput {
  product: 'jira' | 'confluence' | 'bitbucket' | 'mcp';
  projectId: string;
  issueId: string | null;
  pageId?: string | null;
  prRef?: string | null;
  sourceRef: string;
  signalKind: SignalKind;
  origin: CloseCallOrigin;
  rawText: string; // NEVER stored in SQL or logs; discarded immediately after processing
  actorAccountId: string | null;
  mentionedAccountIds?: string[];
  parentCommentAuthorId?: string | null;
  earlierCommenterIds?: string[];
  reviewerWhoRequestedChangesId?: string | null;
  recentFailedBuild?: boolean;
  isInternalJsm?: boolean;
  revertedCommit?: string | null;
  occurredAt: string;
  issueSummary?: string;
  componentIds?: string[];
  componentNames?: string[];
  agentAuthored?: boolean;
  aiReviewPassed?: boolean | null;
}

// Model prose can repeat the source verbatim. Only use validated categories
// and app-owned wording for a persisted suggestion. The reporter can edit it.
export function suggestionSummary(vector: string, impact: string, text: string): string {
  if (impact === 'minor') return 'Minor issue caught before release';
  if (/refund/i.test(text) && /twice|duplicate|double/i.test(text))
    return 'Customers could receive a duplicate refund.';
  if (/charg|capture/i.test(text) && /twice|duplicate|double/i.test(text))
    return 'A payment could be collected twice.';
  return `${vector} risk caught before release (${impact})`;
}

export async function isDemoIssue(
  db: DbClient,
  issueId: string | null | undefined,
): Promise<boolean> {
  if (!issueId) return false;
  return Boolean(
    await db.queryOne(
      "SELECT 1 AS tracked FROM demo_records WHERE kind = 'jira_issue' AND record_ref = ? LIMIT 1",
      [issueId],
    ),
  );
}

export function storageText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function validateReportText(...values: (string | null | undefined)[]) {
  for (const value of values) {
    if (
      value &&
      /@|\[~|\b(?:authorization|password|secret|api[_-]?key|token)\s*[:=]\s*\S+|\bbearer\s+[\w.~-]{8,}|-----BEGIN .*PRIVATE KEY|\b[\w-]{40,}\b|\x60{3}|^@@ /im.test(
        value,
      )
    ) {
      throw new Error('Use a short summary without identifiers, credentials or code.');
    }
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function buildDefensePath(
  layers: LayerConfig[],
  saveLayerId: string,
  notApplicableLayerIds: string[] = [],
): PathStep[] {
  const activeLayers = [...layers].filter((l) => l.active).sort((a, b) => a.ordinal - b.ordinal);
  const saveLayer = activeLayers.find((l) => l.id === saveLayerId);
  const saveOrdinal = saveLayer?.ordinal ?? 999;
  const naSet = new Set(notApplicableLayerIds);

  return activeLayers.map((layer) => {
    if (naSet.has(layer.id) && layer.id !== saveLayerId) {
      return { layerId: layer.id, outcome: 'not_applicable' };
    }
    if (layer.id === saveLayerId) {
      return { layerId: layer.id, outcome: 'stopped' };
    }
    if (layer.ordinal < saveOrdinal) {
      return { layerId: layer.id, outcome: 'passed' };
    }
    return { layerId: layer.id, outcome: 'not_applicable' };
  });
}

export function artifactKindForLayerKey(layerKey: string): ArtifactKind {
  if (layerKey === 'tests' || layerKey === 'ci') return 'test_work_item';
  if (layerKey === 'ai_review') return 'guardrail';
  if (layerKey === 'design_review') return 'checklist_item';
  return 'check_work_item';
}

export async function inferProjectArea(
  db: DbClient,
  projectId: string,
  text: string,
): Promise<InferAreaOutput> {
  const clues = extractCodeClues(text);
  const areas = await getAreasForProject(db, projectId);
  const clueRows = await db.queryRows<{ area_id: string | null; clue: string }>(
    `SELECT cc.area_id, cl.clue
     FROM code_clues cl
     LEFT JOIN close_calls cc ON cl.close_call_id = cc.id
     WHERE cl.project_id = ?`,
    [projectId],
  );
  const statsRows = await db.queryRows<{ clue: string; doc_count: number }>(
    'SELECT clue, doc_count FROM clue_stats',
  );
  const totalCountRow = await db.queryOne<{ cnt: number }>(
    'SELECT COUNT(DISTINCT source_ref) AS cnt FROM code_clues',
  );

  const cluesByArea = new Map<string, string[]>();
  for (const row of clueRows) {
    if (!row.area_id) continue;
    const arr = cluesByArea.get(row.area_id) ?? [];
    arr.push(row.clue);
    cluesByArea.set(row.area_id, arr);
  }
  const docCounts: Record<string, number> = {};
  for (const row of statsRows) {
    docCounts[row.clue.toLowerCase()] = Number(row.doc_count);
  }

  const inferred = inferAreaDeterministic({
    text,
    extractedClues: clues.map((c) => c.clue),
    candidates: areas.map((a) => ({
      id: a.id,
      name: a.name,
      paths: a.paths,
      historicalClues: cluesByArea.get(a.id) ?? [],
    })),
    clueDocCounts: docCounts,
    totalSources: Math.max(Number(totalCountRow?.cnt ?? 1), 1),
  });

  return {
    best: inferred.best
      ? { id: inferred.best.id, name: inferred.best.name, score: inferred.best.score }
      : null,
    alternatives: inferred.alternatives.map((a) => ({
      id: a.id,
      name: a.name,
      score: a.score,
    })),
    reason: inferred.reason,
    extractedClues: clues,
  };
}

export function createCaptureService(deps: CaptureServiceDeps) {
  const { db, llm, permissions, productApi } = deps;

  async function processCapturedSignal(input: CaptureSignalInput): Promise<{
    closeCallId: string | null;
    merged: boolean;
    rulesOnlyNotice: boolean;
  }> {
    const contentHash = sha256Hex(`${input.sourceRef}:${input.occurredAt}:${input.rawText}`);

    // Dedupe on (source_ref, kind, content_hash)
    const existingSig = await db.queryOne<{ id: string; close_call_id: string | null }>(
      'SELECT id, close_call_id FROM signals WHERE source_ref = ? AND kind = ? AND content_hash = ?',
      [input.sourceRef, input.signalKind, contentHash],
    );
    if (existingSig) {
      return { closeCallId: existingSig.close_call_id, merged: true, rulesOnlyNotice: false };
    }

    const stage1 = runStage1Rules(input.rawText);
    const settings = await getScopedSettings(db, `project:${input.projectId}`);
    const layers = await getLayersForProject(db, input.projectId);
    const vectors = await getFaultVectorsForProject(db, input.projectId);

    const productForPrompt = input.product === 'mcp' ? 'jira' : input.product;
    const llmMessages = buildClassificationMessages({
      untrustedText: input.rawText,
      product: productForPrompt,
      issueSummary: input.issueSummary,
      availableLayers: layers.map((l) => l.keyName),
      availableFaultVectors: vectors.map((v) => v.keyName),
      trivialHint: stage1.trivialHint,
      explicitPrefix: stage1.explicitPrefix,
    });

    // Keep internal JSM comments out of any external AI provider path (rules-only inside Atlassian).
    const llmRes = input.isInternalJsm
      ? {
          ok: false as const,
          budgetExhausted: false,
          reason: 'Internal JSM comments are processed locally in rules-only mode',
        }
      : await llm.callJson({
          tier: 'small',
          messages: llmMessages,
          schema: LlmClassificationOutputSchema,
        });

    const decision = decideClassification({
      stage1:
        input.signalKind === 'bug_before_release' ||
        input.signalKind === 'revert' ||
        input.signalKind === 'rollback' ||
        input.signalKind === 'hotfix' ||
        input.signalKind.startsWith('silent_')
          ? { ...stage1, candidate: true, strongThanks: true }
          : stage1,
      llmOutput: llmRes.ok ? llmRes.data : null,
      minConfidence: settings.detectionMinConfidence,
      product: productForPrompt,
      rawTextForFallbackHeuristics: input.rawText,
    });

    if (!decision.shouldSuggest) {
      return { closeCallId: null, merged: false, rulesOnlyNotice: decision.rulesOnlyNotice };
    }

    // Catcher attribution (section 3.3)
    const attribution = attributeCatcher({
      thankerAccountId: input.actorAccountId,
      mentionedAccountIds: input.mentionedAccountIds ?? [],
      parentCommentAuthorId: input.parentCommentAuthorId ?? null,
      earlierCommenterIds: input.earlierCommenterIds ?? [],
      reviewerWhoRequestedChangesId: input.reviewerWhoRequestedChangesId ?? null,
      recentFailedBuild: Boolean(input.recentFailedBuild),
    });

    const layerKey = attribution.creditedLayerKey ?? decision.caughtByLayerKey;
    const saveLayer =
      layers.find((l) => l.keyName === layerKey) ??
      layers.find((l) => l.keyName === 'human_review') ??
      layers[0]!;
    const faultVector =
      vectors.find((v) => v.keyName === decision.faultVectorKey) ??
      vectors.find((v) => v.keyName === 'other') ??
      vectors[0]!;

    // Extract code clues & infer area (discard rawText afterward!)
    const inferredArea = await inferProjectArea(
      db,
      input.projectId,
      `${input.issueSummary ?? ''}\n${input.rawText}`,
    );
    const areas = await getAreasForProject(db, input.projectId);
    const componentMatch =
      input.componentIds && input.componentIds.length > 0
        ? areas.find((a) => a.jiraComponentId && input.componentIds!.includes(a.jiraComponentId))
        : null;
    const areaId = componentMatch?.id ?? inferredArea.best?.id ?? null;

    // Check merge against open close calls in the same project
    const existingRows = await db.queryRows<{
      id: string;
      issue_id: string | null;
      area_id: string | null;
      fault_vector_id: string | null;
      save_layer_id: string | null;
      visible_to: string | null;
      occurred_at: unknown;
    }>(
      `SELECT id, issue_id, area_id, fault_vector_id, save_layer_id, visible_to, occurred_at
       FROM close_calls
       WHERE project_id = ? AND status IN ('suggested', 'confirmed')
       ORDER BY occurred_at DESC
       LIMIT 50`,
      [input.projectId],
    );

    const existingSignals = await queryByIds<{
      close_call_id: string;
      source_ref: string;
      details: unknown;
    }>(
      db,
      'SELECT close_call_id,source_ref,details FROM signals WHERE close_call_id IN (:ids)',
      existingRows.map((r) => r.id),
    );
    const existingWithRefs = await Promise.all(
      existingRows.map(async (r) => {
        const sigs = existingSignals.filter((s) => s.close_call_id === r.id);
        const prRef =
          sigs
            .map((s) => parseJsonCol<Record<string, unknown>>(s.details, {})['prRef'])
            .find((v) => typeof v === 'string') ?? null;
        const mergeCommit =
          sigs
            .map((s) => parseJsonCol<Record<string, unknown>>(s.details, {})['mergeCommit'])
            .find((v) => typeof v === 'string') ?? null;
        return {
          id: r.id,
          issueId: r.issue_id,
          prRef: typeof prRef === 'string' ? prRef : null,
          areaId: r.area_id,
          faultVectorId: r.fault_vector_id,
          saveLayerId: r.save_layer_id,
          catcherAccountId: r.visible_to,
          occurredAt: toIsoUtc(r.occurred_at),
          sourceRefs: sigs.map((s) => s.source_ref),
          linkedMergeCommit: typeof mergeCommit === 'string' ? mergeCommit : null,
        };
      }),
    );

    const mergeDecision = decideMerge(existingWithRefs, {
      issueId: input.issueId,
      prRef: input.prRef ?? null,
      areaId,
      faultVectorId: faultVector.id,
      saveLayerId: saveLayer.id,
      catcherAccountId: attribution.catcherAccountId,
      occurredAt: input.occurredAt,
      sourceRef: input.sourceRef,
      revertedCommit: input.revertedCommit ?? null,
    });

    const now = nowUtcSql();
    const signalId = ulid();
    let closeCallId: string;
    let merged = false;

    if (mergeDecision.mergeIntoId) {
      closeCallId = mergeDecision.mergeIntoId;
      merged = true;
      await db.execute(
        `INSERT IGNORE INTO signals
         (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          signalId,
          closeCallId,
          input.signalKind,
          input.product,
          input.sourceRef,
          contentHash,
          input.actorAccountId,
          nowUtcSql(new Date(input.occurredAt)),
          JSON.stringify({
            prRef: input.prRef ?? null,
            isInternalJsm: Boolean(input.isInternalJsm),
            needsCatcherInput: mergeDecision.needsCatcherInput,
            rulesOnlyNotice: decision.rulesOnlyNotice,
            attributionMethod: attribution.method,
          }),
          now,
        ],
      );
      await db.execute('UPDATE close_calls SET updated_at = ? WHERE id = ?', [now, closeCallId]);
    } else {
      closeCallId = ulid();
      const path = buildDefensePath(layers, saveLayer.id);
      const visibleTo = attribution.catcherAccountId ?? input.actorAccountId;

      // Never auto-confirm: every captured close call starts as 'suggested'
      await db.execute(
        `INSERT INTO close_calls
         (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
          path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
          occurred_at, confirmed_at, created_at, updated_at, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'suggested', ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?)`,
        [
          closeCallId,
          input.projectId,
          input.issueId,
          areaId,
          faultVector.id,
          suggestionSummary(faultVector.name, decision.impactClass, input.rawText),
          decision.impactClass,
          saveLayer.id,
          JSON.stringify(path),
          visibleTo,
          input.origin,
          Boolean(input.agentAuthored),
          input.aiReviewPassed ?? null,
          decision.confidence,
          nowUtcSql(new Date(input.occurredAt)),
          now,
          now,
          await isDemoIssue(db, input.issueId),
        ],
      );

      await db.execute(
        `INSERT IGNORE INTO signals
         (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          signalId,
          closeCallId,
          input.signalKind,
          input.product,
          input.sourceRef,
          contentHash,
          input.actorAccountId,
          nowUtcSql(new Date(input.occurredAt)),
          JSON.stringify({
            prRef: input.prRef ?? null,
            isInternalJsm: Boolean(input.isInternalJsm),
            rulesOnlyNotice: decision.rulesOnlyNotice,
            shouldHaveLayerKeys: decision.shouldHaveLayerKeys.filter((key) =>
              layers.some((l) => l.keyName === key),
            ),
            areaReason: inferredArea.reason,
            attributionMethod: attribution.method,
          }),
          now,
        ],
      );
    }

    // Redeliveries can race the initial lookup. Only the winning signal owns
    // the suggestion and its derived clues.
    const persisted = await db.queryOne<{ id: string; close_call_id: string }>(
      'SELECT id,close_call_id FROM signals WHERE source_ref = ? AND kind = ? AND content_hash = ?',
      [input.sourceRef, input.signalKind, contentHash],
    );
    if (persisted?.id !== signalId) {
      if (!merged)
        await db.execute(
          "DELETE FROM close_calls WHERE id = ? AND status = 'suggested' AND NOT EXISTS (SELECT 1 FROM signals WHERE close_call_id = ?)",
          [closeCallId, closeCallId],
        );
      return {
        closeCallId: persisted?.close_call_id ?? null,
        merged: true,
        rulesOnlyNotice: decision.rulesOnlyNotice,
      };
    }
    if (input.product === 'confluence' && input.pageId) {
      await db.execute(
        "INSERT IGNORE INTO citation_refs (owner_kind, owner_id, source_ref, source_version) VALUES ('signal', ?, ?, NULL)",
        [signalId, 'confluence:page:' + input.pageId],
      );
    }

    // Store extracted code clues (identifiers only, never comment prose)
    for (const extracted of inferredArea.extractedClues.slice(0, 30)) {
      await db.execute(
        `INSERT INTO code_clues (id, clue, kind, project_id, close_call_id, issue_id, source_ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ulid(),
          extracted.clue,
          extracted.kind,
          input.projectId,
          closeCallId,
          input.issueId,
          input.sourceRef,
          now,
        ],
      );
    }

    return { closeCallId, merged, rulesOnlyNotice: decision.rulesOnlyNotice };
  }

  async function confirmCloseCall(
    viewerAccountId: string,
    input: ConfirmCloseCallInput,
  ): Promise<ConfirmCloseCallResponse> {
    // Enforce confidential isolation server-side regardless of client payload.
    const confidential = Boolean(input.confidential);
    const effectiveProposedFix = confidential ? null : (input.proposedFix ?? null);
    const effectiveCreateComponent = confidential ? false : Boolean(input.createJiraComponent);
    const effectiveCatcherHidden = confidential ? false : Boolean(input.catcherHidden);

    validateReportText(input.consequence, input.newAreaName, effectiveProposedFix);
    const cc = await db.queryOne<{
      id: string;
      project_id: string;
      issue_id: string | null;
      status: string;
      visible_to: string | null;
      is_demo: boolean;
    }>(
      'SELECT id, project_id, issue_id, status, visible_to, is_demo FROM close_calls WHERE id = ?',
      [input.closeCallId],
    );
    if (!cc) {
      throw new Error(`Close call ${input.closeCallId} not found.`);
    }
    if (
      cc.status !== 'suggested' ||
      cc.visible_to !== viewerAccountId ||
      !(await createViewerAccess(db, permissions, viewerAccountId).visibleIds([cc.id], true)).has(
        cc.id,
      )
    ) {
      throw new Error('Suggestions can only be confirmed by the person they are visible to.');
    }

    const now = nowUtcSql();
    let areaId = input.areaId ?? null;
    let createdComponentName: string | null = null;
    const unsentDrafts: string[] = [];
    const partialFailures: string[] = [];

    if (
      areaId &&
      !(await db.queryOne('SELECT id FROM areas WHERE id = ? AND project_id = ?', [
        areaId,
        cc.project_id,
      ]))
    ) {
      throw new Error('Choose an area in this project.');
    }
    if (!areaId && input.newAreaName) {
      let componentId: string | null = null;
      if (
        !confidential &&
        effectiveCreateComponent &&
        (await permissions.canCreateJiraComponent(cc.project_id))
      ) {
        try {
          const createdComp = await productApi.createJiraComponentAsUser({
            projectIdOrKey: cc.project_id,
            name: input.newAreaName,
          });
          componentId = createdComp?.id ?? null;
          if (componentId) {
            createdComponentName = input.newAreaName.trim();
          } else {
            partialFailures.push(
              `Saved area "${input.newAreaName.trim()}" in Close Call, but could not create the Jira component.`,
            );
          }
        } catch {
          partialFailures.push(
            `Saved area "${input.newAreaName.trim()}" in Close Call, but creating the Jira component failed.`,
          );
        }
      }
      areaId = ulid();
      await db.execute(
        `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
         VALUES (?, ?, ?, ?, '[]', ?, ?)`,
        [
          areaId,
          cc.project_id,
          input.newAreaName.trim(),
          componentId,
          confidential ? 'confidential' : viewerAccountId,
          now,
        ],
      );
    }

    const layers = await getLayersForProject(db, cc.project_id);
    const path = buildDefensePath(layers, input.caughtByLayerId, input.notApplicableLayerIds ?? []);

    const claimed = await db.execute(
      `UPDATE close_calls
       SET consequence = ?, impact_class = ?, area_id = ?, fault_vector_id = ?,
           save_layer_id = ?, path = ?, status = 'confirmed', visible_to = NULL,
           confirmed_at = ?, updated_at = ?
       WHERE id = ? AND status = 'suggested' AND visible_to = ?`,
      [
        input.consequence.slice(0, 280),
        input.impactClass,
        areaId,
        input.faultVectorId,
        input.caughtByLayerId,
        JSON.stringify(path),
        now,
        now,
        cc.id,
        viewerAccountId,
      ],
    );
    if (!claimed.affectedRows) throw new Error('This suggestion has already been handled.');
    if (confidential) {
      await db.execute('UPDATE signals SET actor_account_id = NULL WHERE close_call_id = ?', [
        cc.id,
      ]);
    }

    // Confidential reports store NULL reporter_account_id and NULL catcher_account_id
    const reportId = ulid();
    const reporterAccountId = confidential ? null : viewerAccountId;
    const catcherAccountId = confidential ? null : (input.catcherAccountId ?? viewerAccountId);

    await db.execute(
      `INSERT INTO reports
       (id, close_call_id, catcher_account_id, catcher_hidden, confidential, reporter_account_id,
        caught_by_layer_id, should_have_layer_ids, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reportId,
        cc.id,
        catcherAccountId,
        effectiveCatcherHidden,
        confidential,
        reporterAccountId,
        input.caughtByLayerId,
        JSON.stringify(input.shouldHaveLayerIds),
        null,
        now,
      ],
    );

    // Create one hole per "should have caught it" layer
    const createdHoleIds: string[] = [];
    const createdArtifactRefs: string[] = [];
    const aiReviewHoleIds: string[] = [];

    for (const layerId of new Set(input.shouldHaveLayerIds)) {
      if (layerId === input.caughtByLayerId) continue;
      const layer = layers.find((l) => l.id === layerId);
      if (!layer) continue;

      const holeId = ulid();
      const artifactKind = artifactKindForLayerKey(layer.keyName);
      let artifactRef: string | null = null;

      let patchedAtVal: string | null = null;

      if (confidential) {
        // An asUser write would identify the reporter in the destination product.
        artifactRef = null;
      } else if (artifactKind === 'test_work_item' || artifactKind === 'check_work_item') {
        const prefix =
          artifactKind === 'test_work_item'
            ? 'Add test for close call'
            : 'Add check for close call';
        try {
          const created = await productApi.createWorkItemAsUser({
            projectIdOrKey: cc.project_id,
            summary: `${prefix}: ${input.consequence}`.slice(0, 240),
            description: [
              `Created from Close Call ${cc.id}.`,
              `Expected defense layer: ${layer.name}.`,
              `Consequence: ${input.consequence}`,
            ].join('\n'),
            linkToIssueId: cc.issue_id,
          });
          artifactRef = created?.key ?? null;
          if (artifactRef) {
            createdArtifactRefs.push(artifactRef);
          } else {
            partialFailures.push(
              `Recorded the ${layer.name} gap, but could not create its Jira work item.`,
            );
          }
        } catch {
          partialFailures.push(
            `Recorded the ${layer.name} gap, but creating its Jira work item failed.`,
          );
        }
      } else if (artifactKind === 'guardrail') {
        artifactRef = 'guardrail pending';
        aiReviewHoleIds.push(holeId);
        unsentDrafts.push('AI review guardrail draft (awaiting admin review)');
      } else if (artifactKind === 'checklist_item') {
        // M8 Design-review hole: maintain area design checklist on a Confluence draft page
        const siteCfg = await getScopedSettings(db, `project:${cc.project_id}`);
        const spaceId = siteCfg.monthlyConfluenceSpaceId?.trim() || '';
        if (spaceId) {
          const areaRow = areaId
            ? await db.queryOne<{ name: string }>('SELECT name FROM areas WHERE id = ?', [areaId])
            : null;
          const areaLabel = areaRow?.name ?? cc.project_id;
          try {
            const draftPage = await productApi.createConfluenceDraftAsApp({
              spaceId,
              title: `Design review checklist — ${areaLabel}`,
              bodyHtml: `<p>De-identified Close Call design review checklist item for ${storageText(areaLabel)}.</p><ul><li>Verify defense against: ${storageText(input.consequence)}</li></ul>`,
            });
            if (draftPage?.id) {
              artifactRef = `confluence:page:${draftPage.id}`;
              createdArtifactRefs.push(artifactRef);
              unsentDrafts.push(`Confluence design checklist draft (${artifactRef})`);
              patchedAtVal = now;
            } else {
              artifactRef = 'checklist pending';
              partialFailures.push(
                'Recorded the design review gap, but could not create a Confluence checklist draft.',
              );
            }
          } catch {
            artifactRef = 'checklist pending';
            partialFailures.push(
              'Recorded the design review gap, but creating the Confluence checklist draft failed.',
            );
          }
        } else {
          artifactRef = 'checklist pending';
          unsentDrafts.push('Design checklist pending (configure a Confluence space in Settings)');
        }
      }

      await db.execute(
        `INSERT INTO holes
         (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref,
          patched_at, demonstrated_at, observed_at, created_at, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        [
          holeId,
          cc.id,
          layer.id,
          areaId,
          input.faultVectorId,
          artifactKind,
          artifactRef,
          patchedAtVal,
          now,
          Boolean(cc.is_demo),
        ],
      );

      if (artifactKind === 'checklist_item' && patchedAtVal && artifactRef) {
        const sgId = ulid();
        await db.execute(
          `INSERT INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
           VALUES (?, ?, 'check', ?, NULL, ?)`,
          [sgId, holeId, artifactRef, now],
        );
        await db.execute(
          `INSERT INTO evidence (id, hole_id, safeguard_id, label, provenance, ref, recorded_by, recorded_at)
           VALUES (?, ?, ?, 'patched', 'owner_confirmed', ?, ?, ?)`,
          [ulid(), holeId, sgId, artifactRef, input.confidential ? null : viewerAccountId, now],
        );
      }

      createdHoleIds.push(holeId);
    }

    // Matching a prior checklist's area and vector is a lead only. An owner
    // must explicitly attribute a later save via recordOwnerConfirmation.
    await recordAudit(db, {
      actorAccountId: input.confidential ? null : viewerAccountId,
      action: 'close_call.confirm',
      entity: 'close_call',
      entityId: cc.id,
      details: {
        confidential: Boolean(input.confidential),
        holeCount: createdHoleIds.length,
        impactClass: input.impactClass,
      },
    });

    let draftedCallbackId: string | null = null;
    let graphFallbackNotice: string | null = null;

    if (!confidential && deps.onAfterConfirm && input.impactClass !== 'minor') {
      try {
        const hookRes = await deps.onAfterConfirm({
          closeCallId: cc.id,
          projectId: cc.project_id,
          issueId: cc.issue_id,
          areaId,
          faultVectorId: input.faultVectorId,
          consequence: input.consequence,
          proposedFix: effectiveProposedFix,
          actorAccountId: viewerAccountId,
          aiReviewHoleIds,
        });
        draftedCallbackId = hookRes.callbackId;
        graphFallbackNotice = hookRes.graphFallbackNotice;
        if (draftedCallbackId) {
          unsentDrafts.push('Team request draft (unsent — requires lead approval in Team requests)');
        }
      } catch {
        partialFailures.push(
          'Close call saved, but drafting follow-up team requests or guardrails failed.',
        );
      }
    }

    return {
      closeCallId: cc.id,
      status: 'confirmed',
      createdHoleIds,
      createdArtifactRefs,
      draftedCallbackId,
      graphFallbackNotice,
      createdComponentName,
      unsentDrafts,
      partialFailures,
    };
  }

  async function reportCloseCall(
    viewerAccountId: string,
    input: ReportCloseCallInput,
  ): Promise<ConfirmCloseCallResponse> {
    const confidential = Boolean(input.confidential);
    const effectiveProposedFix = confidential ? null : (input.proposedFix ?? null);
    validateReportText(input.consequence, input.newAreaName, effectiveProposedFix);
    const closeCallId = ulid();
    const now = nowUtcSql();
    const layers = await getLayersForProject(db, input.projectId);
    const path = buildDefensePath(layers, input.caughtByLayerId, input.notApplicableLayerIds ?? []);

    await db.execute(
      `INSERT INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'suggested', ?, 'manual', FALSE, NULL, 1.0, NULL, ?, NULL, ?, ?, ?)`,
      [
        closeCallId,
        input.projectId,
        input.issueId ?? null,
        input.areaId ?? null,
        input.faultVectorId,
        input.consequence.slice(0, 280),
        input.impactClass,
        input.caughtByLayerId,
        JSON.stringify(path),
        viewerAccountId,
        now,
        now,
        now,
        await isDemoIssue(db, input.issueId),
      ],
    );

    const sourceRef = input.issueId
      ? `jira:issue:${input.issueId}`
      : `manual:${input.projectId}:${closeCallId}`;
    await db.execute(
      `INSERT INTO signals
       (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
       VALUES (?, ?, 'manual', 'jira', ?, ?, ?, ?, '{}', ?)`,
      [
        ulid(),
        closeCallId,
        sourceRef,
        sha256Hex(closeCallId),
        input.confidential ? null : viewerAccountId,
        now,
        now,
      ],
    );

    return confirmCloseCall(viewerAccountId, {
      closeCallId,
      consequence: input.consequence,
      impactClass: input.impactClass,
      areaId: input.areaId ?? null,
      newAreaName: input.newAreaName,
      createJiraComponent: false,
      faultVectorId: input.faultVectorId,
      caughtByLayerId: input.caughtByLayerId,
      shouldHaveLayerIds: input.shouldHaveLayerIds,
      notApplicableLayerIds: input.notApplicableLayerIds,
      catcherAccountId: confidential ? null : viewerAccountId,
      catcherHidden: confidential ? false : input.catcherHidden,
      confidential,
      note: input.note ?? null,
      proposedFix: effectiveProposedFix,
    });
  }

  async function dismissSuggestion(
    viewerAccountId: string,
    input: DismissSuggestionInput,
  ): Promise<{ closeCallId: string; status: 'dismissed' }> {
    const cc = await db.queryOne<{ id: string; status: string; visible_to: string | null }>(
      'SELECT id, status, visible_to FROM close_calls WHERE id = ?',
      [input.closeCallId],
    );
    if (!cc) throw new Error('Suggestion not found.');
    if (
      cc.status !== 'suggested' ||
      cc.visible_to !== viewerAccountId ||
      !(await createViewerAccess(db, permissions, viewerAccountId).visibleIds([cc.id], true)).has(
        cc.id,
      )
    ) {
      throw new Error('Only the recipient of a suggestion may dismiss it.');
    }

    const dismissed = await db.execute(
      "UPDATE close_calls SET status = 'dismissed', visible_to = NULL, updated_at = ? WHERE id = ? AND status = 'suggested' AND visible_to = ?",
      [nowUtcSql(), cc.id, viewerAccountId],
    );
    if (!dismissed.affectedRows) throw new Error('This suggestion has already been handled.');
    await recordAudit(db, {
      actorAccountId: viewerAccountId,
      action: 'close_call.dismiss',
      entity: 'close_call',
      entityId: cc.id,
      details: { reason: input.reason },
    });
    return { closeCallId: cc.id, status: 'dismissed' };
  }

  async function getIssueCloseCalls(
    viewerAccountId: string,
    input: GetIssueCloseCallsInput,
  ): Promise<GetIssueCloseCallsResponse> {
    const settings = await getScopedSettings(db, `project:${input.projectId}`);
    const viewerInTeam = await permissions.isViewerInTeam(
      viewerAccountId,
      input.projectId,
      settings.teamDefinition,
    );
    const canCreateComp = await permissions.canCreateJiraComponent(input.projectId);
    const layers = await getLayersForProject(db, input.projectId);
    const vectors = await getFaultVectorsForProject(db, input.projectId);
    const areas = await getAreasForProject(db, input.projectId);

    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT cc.*, r.catcher_account_id, r.catcher_hidden, r.confidential, r.demo_catcher_name
       FROM close_calls cc
       LEFT JOIN reports r ON r.close_call_id = cc.id
       WHERE cc.issue_id = ? AND cc.project_id = ? AND cc.status IN ('suggested', 'confirmed')
       ORDER BY cc.occurred_at DESC`,
      [input.issueId, input.projectId],
    );
    const ids = rows.map((row) => String(row['id']));
    const visibleIds = await createViewerAccess(db, permissions, viewerAccountId).visibleIds(
      ids,
      true,
    );
    const signals = await queryByIds<{ close_call_id: string; details: unknown }>(
      db,
      'SELECT close_call_id,details FROM signals WHERE close_call_id IN (:ids)',
      [...visibleIds],
    );
    const closeCalls: CloseCallSummary[] = [];
    const suggestions: SuggestionCard[] = [];
    let restrictedCount = 0;

    for (const row of rows) {
      const id = String(row['id']);
      const status = String(row['status']) as CloseCallSummary['status'];
      const visibleTo = row['visible_to'] ? String(row['visible_to']) : null;
      const isDemo = Boolean(row['is_demo']);

      if (
        !canViewSuggestion({
          viewerAccountId,
          visibleToAccountId: visibleTo,
          status,
        })
      ) {
        continue;
      }

      const sigs = signals
        .filter((s) => s.close_call_id === id)
        .map((s) => ({ details: parseJsonCol<Record<string, unknown>>(s.details, {}) }));
      if (!visibleIds.has(id)) {
        restrictedCount += 1;
        continue;
      }

      const area = areas.find((a) => a.id === row['area_id']);
      const fv = vectors.find((v) => v.id === row['fault_vector_id']);
      const saveLayer = layers.find((l) => l.id === row['save_layer_id']);
      const firstDetails = sigs[0]?.details ?? {};
      const rulesOnlyNotice = Boolean(firstDetails['rulesOnlyNotice']);
      const needsCatcherInput = sigs.some((s) => Boolean(s.details['needsCatcherInput']));

      if (status === 'suggested') {
        const shouldHaveKeys = Array.isArray(firstDetails['shouldHaveLayerKeys'])
          ? (firstDetails['shouldHaveLayerKeys'] as string[])
          : ['tests', 'ai_review'];
        const shouldHaveIds = shouldHaveKeys
          .map((k) => layers.find((l) => l.keyName === k)?.id)
          .filter((v): v is string => Boolean(v));

        suggestions.push({
          id,
          projectId: String(row['project_id']),
          issueId: row['issue_id'] ? String(row['issue_id']) : null,
          consequence: String(row['consequence']),
          impactClass: String(row['impact_class']) as SuggestionCard['impactClass'],
          areaId: area?.id ?? null,
          areaName: area?.name ?? null,
          areaAlternatives: areas
            .filter((a) => a.id !== area?.id)
            .slice(0, 3)
            .map((a) => ({ id: a.id, name: a.name })),
          areaReason:
            typeof firstDetails['areaReason'] === 'string' ? firstDetails['areaReason'] : null,
          faultVectorId: fv?.id ?? null,
          faultVectorKey: fv?.keyName ?? null,
          caughtByLayerId: saveLayer?.id ?? null,
          shouldHaveLayerIds: shouldHaveIds,
          catcherAccountId: visibleTo,
          catcherDisplay: formatCatcherDisplay({
            viewerInTeam,
            catcherName: visibleTo === viewerAccountId ? 'You' : null,
            catcherHidden: false,
            confidential: false,
            isDemo,
            demoCatcherName: row['demo_catcher_name'] ? String(row['demo_catcher_name']) : null,
          }),
          origin: String(row['origin']) as SuggestionCard['origin'],
          confidence:
            row['confidence'] !== null && row['confidence'] !== undefined
              ? Number(row['confidence'])
              : null,
          rulesOnlyNotice,
          needsCatcherInput,
          visibleOnlyToYou: true,
          canCreateJiraComponent: canCreateComp,
          isDemo,
          occurredAt: toIsoUtc(row['occurred_at']),
        });
      } else {
        const holeRows = await db.queryRows<{ id: string; patched_at: unknown }>(
          'SELECT id, patched_at FROM holes WHERE close_call_id = ?',
          [id],
        );
        const sgStatuses = await db.queryRows<{
          status: import('@close-call/contracts').ProtectionStatus;
        }>(
          `SELECT ss.status FROM safeguards sg
           JOIN safeguard_status ss ON ss.safeguard_id = sg.id
           JOIN holes h ON h.id = sg.hole_id
           WHERE h.close_call_id = ?`,
          [id],
        );
        const worstStatus = worstProtectionStatus(sgStatuses.map((s) => s.status));

        const catcherAccId = row['catcher_account_id'] ? String(row['catcher_account_id']) : null;
        const catcherName =
          viewerInTeam && catcherAccId && !isDemo && !row['catcher_hidden'] && !row['confidential']
            ? await productApi.getUserDisplayName(catcherAccId)
            : null;

        closeCalls.push({
          id,
          projectId: String(row['project_id']),
          issueId: row['issue_id'] ? String(row['issue_id']) : null,
          areaId: area?.id ?? null,
          areaName: area?.name ?? null,
          faultVectorId: fv?.id ?? null,
          faultVectorKey: fv?.keyName ?? null,
          faultVectorName: fv?.name ?? null,
          consequence: String(row['consequence']),
          impactClass: String(row['impact_class']) as CloseCallSummary['impactClass'],
          saveLayerId: saveLayer?.id ?? null,
          saveLayerName: saveLayer?.name ?? null,
          path: parseJsonCol<PathStep[]>(row['path'], []),
          status,
          origin: String(row['origin']) as CloseCallSummary['origin'],
          agentAuthored: Boolean(row['agent_authored']),
          aiReviewPassed:
            row['ai_review_passed'] === null || row['ai_review_passed'] === undefined
              ? null
              : Boolean(row['ai_review_passed']),
          confidence:
            row['confidence'] !== null && row['confidence'] !== undefined
              ? Number(row['confidence'])
              : null,
          catcherDisplay: formatCatcherDisplay({
            viewerInTeam,
            catcherName,
            catcherHidden: Boolean(row['catcher_hidden']),
            confidential: Boolean(row['confidential']),
            isDemo,
            demoCatcherName: row['demo_catcher_name'] ? String(row['demo_catcher_name']) : null,
          }),
          catcherHidden: Boolean(row['catcher_hidden']),
          confidential: Boolean(row['confidential']),
          occurredAt: toIsoUtc(row['occurred_at']),
          confirmedAt: toIsoUtcNullable(row['confirmed_at']),
          protectionStatus: worstStatus,
          openHoleCount: holeRows.filter((h) => !h.patched_at).length,
          isDemo,
          rulesOnlyNotice,
          needsCatcherInput,
        });
      }
    }

    const usage = await getTodayLlmUsage(db);
    const modelEnabled = llm.isEnabled ? llm.isEnabled() : false;
    const budgetExhausted = modelEnabled && usage.small.calls >= settings.llmDailyCallsSmall;

    const issueClues = await queryByIds<{ clue: string }>(
      db,
      'SELECT DISTINCT clue FROM code_clues WHERE close_call_id IN (:ids)',
      closeCalls.map((c) => c.id),
    );
    const matchedAreaIds = Array.from(
      new Set(closeCalls.map((c) => c.areaId).filter((v): v is string => Boolean(v))),
    );
    const advisories = deps.computeAdvisories
      ? await deps.computeAdvisories({
          viewerAccountId,
          projectId: input.projectId,
          issueId: input.issueId,
          areaIds: matchedAreaIds,
          clueList: issueClues.map((c) => c.clue),
        })
      : [];

    const foreshadowing = deps.getForeshadowingForIssue
      ? await deps.getForeshadowingForIssue({
          issueId: input.issueId,
          projectId: input.projectId,
          viewerAccountId,
        })
      : null;

    const notices: string[] = [];
    if (budgetExhausted) {
      notices.push('Daily LLM budget reached; rules-only detection is active.');
    }

    return {
      issueId: input.issueId,
      projectId: input.projectId,
      closeCalls,
      suggestions,
      advisories,
      foreshadowing,
      restrictedCount,
      budgetExhausted,
      notices,
    };
  }

  async function getSuggestion(
    viewerAccountId: string,
    closeCallId: string,
  ): Promise<SuggestionCard | null> {
    const cc = await db.queryOne<{ issue_id: string | null; project_id: string; status: string }>(
      'SELECT issue_id, project_id, status FROM close_calls WHERE id = ?',
      [closeCallId],
    );
    if (!cc || cc.status !== 'suggested') return null;
    if (cc.issue_id) {
      const panel = await getIssueCloseCalls(viewerAccountId, {
        issueId: cc.issue_id,
        projectId: cc.project_id,
      });
      return panel.suggestions.find((s) => s.id === closeCallId) ?? null;
    }
    return null;
  }

  async function previewClassification(text: string): Promise<PreviewClassificationOutput> {
    const stage1 = runStage1Rules(text);
    const clues = extractCodeClues(text);
    if (!stage1.candidate) {
      return {
        candidate: false,
        stage1Kind: stage1.kind,
        signals: stage1.signals,
        trivialHint: stage1.trivialHint,
        classification: null,
        rulesOnly: false,
        wouldSuggest: false,
        extractedClues: clues,
      };
    }

    const settings = await getScopedSettings(db, 'site');
    const msgs = buildClassificationMessages({
      untrustedText: text,
      product: 'jira',
      trivialHint: stage1.trivialHint,
      explicitPrefix: stage1.explicitPrefix,
    });
    const llmRes = await llm.callJson({
      tier: 'small',
      messages: msgs,
      schema: LlmClassificationOutputSchema,
    });
    const decision = decideClassification({
      stage1,
      llmOutput: llmRes.ok ? llmRes.data : null,
      minConfidence: settings.detectionMinConfidence,
      product: 'jira',
      rawTextForFallbackHeuristics: text,
    });

    return {
      candidate: true,
      stage1Kind: stage1.kind,
      signals: stage1.signals,
      trivialHint: stage1.trivialHint,
      classification: llmRes.ok ? llmRes.data : null,
      rulesOnly: decision.rulesOnlyNotice,
      wouldSuggest: decision.shouldSuggest,
      extractedClues: clues,
    };
  }

  async function createJiraComponentForArea(
    viewerAccountId: string,
    areaId: string,
  ): Promise<{ componentId: string; name: string }> {
    const area = await db.queryOne<{ id: string; project_id: string; name: string }>(
      'SELECT id, project_id, name FROM areas WHERE id = ?',
      [areaId],
    );
    if (!area) throw new Error('Area not found.');
    const allowed = await permissions.canCreateJiraComponent(area.project_id);
    if (!allowed) {
      throw new Error('You do not have permission to create Jira components in this project.');
    }
    const created = await productApi.createJiraComponentAsUser({
      projectIdOrKey: area.project_id,
      name: area.name,
    });
    if (!created) {
      throw new Error('Failed to create Jira component.');
    }
    await db.execute('UPDATE areas SET jira_component_id = ? WHERE id = ?', [created.id, area.id]);
    await recordAudit(db, {
      actorAccountId: viewerAccountId,
      action: 'area.create_jira_component',
      entity: 'area',
      entityId: area.id,
      details: { componentId: created.id },
    });
    return { componentId: created.id, name: created.name };
  }

  return {
    processCapturedSignal,
    confirmCloseCall,
    reportCloseCall,
    dismissSuggestion,
    getIssueCloseCalls,
    getSuggestion,
    inferArea: (projectId: string, text: string) => inferProjectArea(db, projectId, text),
    createJiraComponentForArea,
    previewClassification,
  };
}
