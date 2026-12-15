import { ulid } from 'ulid';
import type {
  ApproveCallbackInput,
  CallbackInboxResponse,
  CallbackItem,
  ContrastPair,
  ExposureCheckResponse,
  ForeshadowingResponse,
  ReassessFixInput,
  RespondToCallbackInput,
  StartExposureCheckInput,
  StartExposureCheckResponse,
} from '@close-call/contracts';
import {
  assembleExposureAnswers,
  buildContrastPairMessages,
  buildExposureComparisonMessages,
  enforceCitationRulesOnFit,
  buildProtectionAnswerFromRecords,
  LlmExposureComparisonSchema,
  LlmFitOnlySchema,
  ProposedContrastPairLlmSchema,
  validateContrastPair,
  type FetchedSourceDoc,
} from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, toIsoUtcNullable, type DbClient } from '../platform/db';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { JobManager } from '../platform/jobs';
import type { ProductApiClient } from '../platform/jiraClient';
import { createTeamworkGraphClient, type GraphTransport } from '../platform/graph';
import { recordAudit } from '../platform/audit';
import { getAreasForProject, getScopedSettings } from '../platform/settingsStore';
import { sha256Hex, storageText } from './captureService';
import { createEvidenceService } from './evidenceService';
import { createViewerAccess, queryByIds } from './viewerAccess';
import { fetchExposureSourceAsUser } from '../platform/exposureSource';
import {
  readQuestion,
  sourceRecord,
  storeQuestion,
  type StoredAnswers,
  type SourceRecord,
} from './exposureRecords';

export interface CallbackServiceDeps {
  db: DbClient;
  llm: LlmRunner;
  permissions: PermissionGate;
  jobs: JobManager;
  productApi: ProductApiClient;
  graphTransport?: GraphTransport;
  fetchSource?: typeof fetchExposureSourceAsUser;
}

export const FORESHADOWING_GENERIC_NOTICE =
  'Close Call found earlier close calls in this area. Open the Close Call panel to see the ones you can access.';

// Free text only crosses a team boundary after an explicit review. Block
// direct identifiers, account mentions, pasted links and common secret forms.
function safeForSharing(text: string) {
  return !/@|\[~|https?:\/\/|\b(?:authorization|bearer|password|secret|api[_-]?key|token)\s*[:= ]\s*\S+|\b[\w-]{40,}\b/i.test(
    text,
  );
}

function requireShareable(text: string) {
  if (!text.trim() || !safeForSharing(text)) {
    throw new Error('Remove identifiers, links and credentials before sharing.');
  }
}

export function createCallbackService(deps: CallbackServiceDeps) {
  const { db, llm, permissions, jobs, productApi } = deps;
  const graph = createTeamworkGraphClient(db, deps.graphTransport);
  const evidence = createEvidenceService(db);
  const fetchSource = deps.fetchSource ?? fetchExposureSourceAsUser;
  const access = (viewer: string) => createViewerAccess(db, permissions, viewer);

  /**
   * Called on close-call confirmation (user context) to discover teams sharing the risk
   * via Teamwork Graph with fallback to shared areas/clues/subscriptions, and draft a callback.
   */
  async function draftCallbackForCloseCall(params: {
    viewerAccountId: string;
    closeCallId: string;
    sourceProjectId: string;
    sourceIssueId: string | null;
    areaId: string | null;
    faultVectorId: string;
    lesson: string;
    proposedFix: string | null;
  }): Promise<{ callbackId: string | null; graphFallbackNotice: string | null }> {
    const settings = await getScopedSettings(db, `project:${params.sourceProjectId}`);
    const now = nowUtcSql();

    const recipientMatches = new Map<
      string,
      { method: 'graph' | 'clues' | 'subscription'; reasons: string[] }
    >();
    let graphFallbackNotice: string | null = null;

    if (params.sourceIssueId) {
      const graphRes = await graph.findTeamsSharingRisk({
        viewerAccountId: params.viewerAccountId,
        issueAri: `ari:cloud:jira::issue/${params.sourceIssueId}`,
        sourceProjectKey: params.sourceProjectId,
        persistedQueryKey: settings.graphSharedRepoQueryKey,
        canAccessProject: (projectKey) => access(params.viewerAccountId).canBrowse(projectKey),
      });
      if (graphRes.ok && graphRes.data) {
        for (const m of graphRes.data) {
          // Defense-in-depth: never surface or suggest projects inaccessible to the invoking viewer.
          if (!(await access(params.viewerAccountId).canBrowse(m.projectKey))) continue;
          const cur = recipientMatches.get(m.projectKey) ?? { method: 'graph', reasons: [] };
          cur.reasons.push(`Shared repository ${m.repoAri} via Teamwork Graph`);
          recipientMatches.set(m.projectKey, cur);
        }
      } else {
        graphFallbackNotice = graphRes.fallbackNotice;
      }
    }

    // Fallback: match other projects sharing area name, code clues, or area subscriptions
    if (recipientMatches.size === 0) {
      if (params.areaId) {
        const srcArea = await db.queryOne<{ name: string }>('SELECT name FROM areas WHERE id = ?', [
          params.areaId,
        ]);
        if (srcArea) {
          const otherAreaProjects = await db.queryRows<{ project_id: string }>(
            'SELECT DISTINCT project_id FROM areas WHERE LOWER(name) = LOWER(?) AND project_id <> ?',
            [srcArea.name, params.sourceProjectId],
          );
          for (const row of otherAreaProjects) {
            recipientMatches.set(row.project_id, {
              method: 'clues',
              reasons: [`Matching area "${srcArea.name}"`],
            });
          }

          // Subscriptions in settings
          const subRows = await db.queryRows<{ scope_key: string; value: unknown }>(
            "SELECT scope_key, value FROM settings WHERE key_name = 'area.subscriptions'",
          );
          for (const row of subRows) {
            const subs = parseJsonCol<string[]>(row.value, []);
            const targetProject = row.scope_key.replace(/^project:/, '');
            if (
              targetProject &&
              targetProject !== 'site' &&
              targetProject !== params.sourceProjectId &&
              subs.some((s) => s.toLowerCase() === srcArea.name.toLowerCase())
            ) {
              recipientMatches.set(targetProject, {
                method: 'subscription',
                reasons: [`Subscribed to area "${srcArea.name}"`],
              });
            }
          }
        }
      }

      // Shared code clues across projects
      const clueMatches = await db.queryRows<{ project_id: string; clue: string }>(
        `SELECT DISTINCT other.project_id, other.clue
         FROM code_clues src
         JOIN code_clues other ON LOWER(src.clue) = LOWER(other.clue)
         WHERE src.close_call_id = ? AND other.project_id <> ?
         LIMIT 20`,
        [params.closeCallId, params.sourceProjectId],
      );
      for (const m of clueMatches) {
        const cur = recipientMatches.get(m.project_id) ?? { method: 'clues', reasons: [] };
        if (cur.reasons.length < 4) cur.reasons.push(`Shared code clue "${m.clue}"`);
        recipientMatches.set(m.project_id, cur);
      }
    }

    if (recipientMatches.size === 0) {
      return { callbackId: null, graphFallbackNotice };
    }

    const callbackId = ulid();
    // Minor saves are excluded from this hook. Material lessons always need
    // a source lead to approve the wording before any other project sees it.
    await db.execute(
      `INSERT INTO callbacks
       (id, source_close_call_id, source_project_id, lesson, proposed_fix, fault_vector_id, area_id,
        status, approved_by, approved_at, created_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, ?, COALESCE((SELECT is_demo FROM close_calls WHERE id = ?), FALSE))`,
      [
        callbackId,
        params.closeCallId,
        params.sourceProjectId,
        params.lesson.slice(0, 600),
        params.proposedFix ? params.proposedFix.slice(0, 600) : null,
        params.faultVectorId,
        params.areaId,
        now,
        params.closeCallId,
      ],
    );

    for (const [targetProjectId, info] of recipientMatches.entries()) {
      await db.execute(
        `INSERT INTO callback_recipients
         (id, callback_id, project_id, team_ref, match_info, delivered_at)
         VALUES (?, ?, ?, NULL, ?, ?)`,
        [
          ulid(),
          callbackId,
          targetProjectId,
          JSON.stringify({
            method: info.method,
            reasons: info.reasons,
            computedBy: params.viewerAccountId,
          }),
          null,
        ],
      );
    }

    await recordAudit(db, {
      actorAccountId: params.viewerAccountId,
      action: 'callback.draft',
      entity: 'callback',
      entityId: callbackId,
      details: { recipientCount: recipientMatches.size, status: 'draft' },
    });

    return { callbackId, graphFallbackNotice };
  }

  async function getCallbackDrafts(sourceProjectId: string): Promise<CallbackItem[]> {
    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT cb.*, a.name AS area_name, fv.name AS fv_name
       FROM callbacks cb
       LEFT JOIN areas a ON a.id = cb.area_id
       LEFT JOIN fault_vectors fv ON fv.id = cb.fault_vector_id
       WHERE cb.source_project_id = ?
       ORDER BY cb.created_at DESC`,
      [sourceProjectId],
    );

    // Select only explicit share-backs. Receiver identities, notes kept local
    // and supporting citations never enter the outgoing card.
    const replies = await queryByIds<{
      callback_id: string;
      response: RespondToCallbackInput['response'];
      response_text: string;
      shared_back_at: string;
    }>(
      db,
      `SELECT callback_id,response,response_text,shared_back_at FROM callback_recipients
           WHERE callback_id IN (:ids) AND shared_back_at IS NOT NULL AND delivered_at IS NOT NULL
             AND response IS NOT NULL AND response_text IS NOT NULL ORDER BY shared_back_at DESC`,
      rows.filter((r) => r['status'] === 'sent').map((r) => String(r['id'])),
    );
    return rows.map((r) => ({
      id: String(r['id']),
      sharedResponses: replies
        .filter((reply) => reply.callback_id === r['id'] && safeForSharing(reply.response_text))
        .map((reply) => ({
          response: reply.response,
          text: reply.response_text,
          sharedAt: toIsoUtc(reply.shared_back_at),
        })),
      recipientId: null,
      sourceCloseCallId: String(r['source_close_call_id']),
      sourceProjectId: String(r['source_project_id']),
      targetProjectId: null,
      lesson: String(r['lesson']),
      proposedFix: r['proposed_fix'] ? String(r['proposed_fix']) : null,
      faultVectorName: r['fv_name'] ? String(r['fv_name']) : null,
      areaName: r['area_name'] ? String(r['area_name']) : null,
      status: String(r['status']) as CallbackItem['status'],
      matchInfo: null,
      deliveredAt: null,
      response: null,
      responseText: null,
      sharedBackAt: null,
      exposureCheck: null,
      contrastPair: null,
      isDemo: Boolean(r['is_demo']),
    }));
  }

  async function approveCallback(
    actorAccountId: string,
    input: ApproveCallbackInput,
  ): Promise<{ callbackId: string; status: 'sent'; deliveredCount: number }> {
    const cb = await db.queryOne<{ id: string; source_project_id: string }>(
      'SELECT id, source_project_id FROM callbacks WHERE id = ?',
      [input.callbackId],
    );
    if (!cb) throw new Error('Callback not found.');

    const now = nowUtcSql();
    requireShareable(input.lesson);
    if (input.proposedFix) requireShareable(input.proposedFix);
    const approved = await db.execute(
      `UPDATE callbacks
       SET lesson = ?, proposed_fix = ?, status = 'sent', approved_by = ?, approved_at = ?
       WHERE id = ? AND status = 'draft'`,
      [
        input.lesson.slice(0, 600),
        input.proposedFix ? input.proposedFix.slice(0, 600) : null,
        actorAccountId,
        now,
        cb.id,
      ],
    );

    if (!approved.affectedRows) throw new Error('Only a draft callback can be sent.');
    const recipients = await db.queryRows<{ id: string; project_id: string }>(
      'SELECT id, project_id FROM callback_recipients WHERE callback_id = ?',
      [cb.id],
    );

    for (const rec of recipients) {
      await db.execute('UPDATE callback_recipients SET delivered_at = ? WHERE id = ?', [
        now,
        rec.id,
      ]);
      const recSettings = await getScopedSettings(db, `project:${rec.project_id}`);
      if (recSettings.callbacksDeliverAsWorkItem) {
        await productApi.createWorkItemAsUser({
          projectIdOrKey: rec.project_id,
          summary: `Close Call lesson: ${input.lesson}`.slice(0, 240),
          description: [
            `De-identified lesson shared from ${cb.source_project_id}:`,
            input.lesson,
            input.proposedFix ? `\nProposed fix (separate from lesson): ${input.proposedFix}` : '',
          ].join('\n'),
        });
      }
    }

    await recordAudit(db, {
      actorAccountId,
      action: 'callback.approve',
      entity: 'callback',
      entityId: cb.id,
      details: { deliveredCount: recipients.length },
    });

    return { callbackId: cb.id, status: 'sent', deliveredCount: recipients.length };
  }

  async function withdrawCallback(
    actorAccountId: string,
    callbackId: string,
  ): Promise<{ callbackId: string; status: 'withdrawn' }> {
    await db.execute("UPDATE callbacks SET status = 'withdrawn' WHERE id = ?", [callbackId]);
    await recordAudit(db, {
      actorAccountId,
      action: 'callback.withdraw',
      entity: 'callback',
      entityId: callbackId,
    });
    return { callbackId, status: 'withdrawn' };
  }

  async function buildExposureCheckResponse(
    viewerAccountId: string,
    row: Record<string, unknown>,
  ): Promise<ExposureCheckResponse> {
    const answers = parseJsonCol<StoredAnswers>(row['answers'], {});
    const sourcesChecked = parseJsonCol<SourceRecord[]>(row['sources_checked'], []);
    const gaps = parseJsonCol<string[]>(row['gaps'], []).map((gap) =>
      gap.startsWith('Source "') ? 'A record exceeded the preview limit.' : gap,
    );
    const cited = [
      ...new Set(
        [...(answers.applies?.citations ?? []), ...(answers.fit?.citations ?? [])].map(
          (citation) => citation.sourceRef,
        ),
      ),
    ];
    const visibility = await permissions.visibleTo(viewerAccountId, [
      ...cited,
      ...sourcesChecked.map((source) => source.sourceRef),
    ]);
    const sources = new Map<string, FetchedSourceDoc>();
    for (let i = 0; i < cited.length; i += 6) {
      await Promise.all(
        cited.slice(i, i + 6).map(async (ref) => {
          if (!visibility[ref]) return;
          const source = await fetchSource(ref).catch(() => null);
          if (source) sources.set(ref, source);
          else visibility[ref] = false;
        }),
      );
    }

    const rawApplies = readQuestion(answers.applies, 'applies', sources, visibility);
    const rawFit = readQuestion(answers.fit, 'fit', sources, visibility);
    const skippedGap = gaps.find((g) => /^Automated comparison skipped:/i.test(g)) ?? null;
    const applySkippedNotice = <
      T extends
        | {
            verdict: string;
            explanation: string;
            citations: unknown[];
            openQuestion?: string | null;
            hiddenDueToPermissions?: boolean;
          }
        | null,
    >(
      q: T,
      manualHint: string,
    ): T => {
      if (
        skippedGap &&
        q &&
        q.verdict === 'unknown' &&
        q.citations.length === 0 &&
        !q.hiddenDueToPermissions
      ) {
        return {
          ...q,
          explanation: skippedGap,
          openQuestion: manualHint,
        };
      }
      return q;
    };
    const applies = applySkippedNotice(
      rawApplies,
      'Review the lesson against your team’s Confluence pages and Jira issues manually.',
    );
    const fit = applySkippedNotice(
      rawFit,
      'Review the proposed fix manually and choose Adopt, Adapt (manual contrast pair), or Ask.',
    );
    const outdated = [applies, fit].some((answer) => answer?.hiddenDueToPermissions === false);
    const visibleSources = sourcesChecked
      .filter((s) => visibility[s.sourceRef] === true)
      .map(({ sourceRef, version, updatedAt }) => ({
        sourceRef,
        version,
        updatedAt,
        title: sources.get(sourceRef)?.title ?? sourceRef,
      }));
    const protection = answers.protection
      ? buildProtectionAnswerFromRecords(
          await access(viewerAccountId).filterHoles(answers.protection.safeguards),
        )
      : null;

    return {
      id: String(row['id']),
      recipientId: String(row['recipient_id']),
      status: String(row['status']) as ExposureCheckResponse['status'],
      title: 'From cited docs and records',
      isDraft: !row['confirmed_at'],
      needsRecheck: Boolean(row['needs_recheck']) || outdated,
      applies,
      fit,
      protection,
      sourcesChecked: visibleSources,
      gaps,
      checkedAt: toIsoUtcNullable(row['checked_at']),
      confirmedBy: row['confirmed_by'] ? String(row['confirmed_by']) : null,
      confirmedAt: toIsoUtcNullable(row['confirmed_at']),
    };
  }

  async function getExposureCheck(
    viewerAccountId: string,
    recipientOrCheckId: string,
  ): Promise<ExposureCheckResponse | null> {
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM exposure_checks
       WHERE id = ? OR recipient_id = ?
       ORDER BY id DESC LIMIT 1`,
      [recipientOrCheckId, recipientOrCheckId],
    );
    if (!row) return null;
    return buildExposureCheckResponse(viewerAccountId, row);
  }

  function receiverMatchInfo(value: unknown): CallbackItem['matchInfo'] {
    const info = parseJsonCol<CallbackItem['matchInfo']>(value, null);
    if (!info) return null;
    return {
      method: info.method,
      computedBy: null,
      reasons: [
        info.method === 'graph'
          ? 'Shared repository'
          : info.method === 'subscription'
            ? 'Area subscription'
            : 'Matching area or code clue',
      ],
    };
  }

  async function getCallbackInbox(
    viewerAccountId: string,
    projectId: string,
  ): Promise<CallbackInboxResponse> {
    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT cr.id AS recipient_id, cr.project_id AS target_project_id, cr.match_info,
              cr.delivered_at, cr.response, cr.response_text, cr.shared_back_at,
              cb.id AS callback_id, cb.source_close_call_id, cb.source_project_id,
              cb.lesson, cb.proposed_fix, cb.status, cb.is_demo,
              a.name AS area_name, fv.name AS fv_name
       FROM callback_recipients cr
       JOIN callbacks cb ON cb.id = cr.callback_id
       LEFT JOIN areas a ON a.id = cb.area_id
       LEFT JOIN fault_vectors fv ON fv.id = cb.fault_vector_id
       WHERE cr.project_id = ? AND cb.status = 'sent' AND cr.delivered_at IS NOT NULL
       ORDER BY cr.delivered_at DESC`,
      [projectId],
    );

    const callbacks: CallbackItem[] = [];
    for (const r of rows) {
      const recipientId = String(r['recipient_id']);
      const exposureCheck = await getExposureCheck(viewerAccountId, recipientId);
      const cpRow = await db.queryOne<Record<string, unknown>>(
        'SELECT * FROM contrast_pairs WHERE recipient_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1',
        [recipientId],
      );
      const evidenceRefs = new Set(parseJsonCol<string[]>(cpRow?.['receiver_evidence'], []));
      const parsedPairExamples = cpRow
        ? parseJsonCol<ContrastPair['examples']>(cpRow['examples'], [])
        : [];
      const contrastPair: ContrastPair | null = cpRow
        ? {
            id: String(cpRow['id']),
            recipientId,
            callbackId: String(cpRow['callback_id']),
            examples: parsedPairExamples,
            rationaleShared: cpRow['rationale_shared'] ? String(cpRow['rationale_shared']) : null,
            // Never return previously stored excerpts. Use only evidence reconstructed for this viewer.
            receiverEvidence: evidenceRefs.size
              ? (exposureCheck?.fit?.citations ?? []).filter((citation) =>
                  evidenceRefs.has(citation.sourceRef),
                )
              : null,
            status: String(cpRow['status']) as ContrastPair['status'],
            targetIssueId: String(cpRow['target_issue_id']),
            receiverApprovedBy: cpRow['receiver_approved_by']
              ? String(cpRow['receiver_approved_by'])
              : null,
            sourceAcceptedBy: null,
            isTemplate: parsedPairExamples.some((ex) =>
              ex.label.startsWith('Editable template'),
            ),
            createdAt: toIsoUtc(cpRow['created_at']),
            updatedAt: toIsoUtc(cpRow['updated_at']),
          }
        : null;

      callbacks.push({
        id: String(r['callback_id']),
        recipientId,
        sourceCloseCallId: String(r['source_close_call_id']),
        sourceProjectId: String(r['source_project_id']),
        targetProjectId: String(r['target_project_id']),
        lesson: String(r['lesson']),
        proposedFix: r['proposed_fix'] ? String(r['proposed_fix']) : null,
        faultVectorName: r['fv_name'] ? String(r['fv_name']) : null,
        areaName: r['area_name'] ? String(r['area_name']) : null,
        status: String(r['status']) as CallbackItem['status'],
        matchInfo: receiverMatchInfo(r['match_info']),
        deliveredAt: toIsoUtcNullable(r['delivered_at']),
        response: r['response'] ? (String(r['response']) as CallbackItem['response']) : null,
        responseText: r['response_text'] ? String(r['response_text']) : null,
        sharedBackAt: toIsoUtcNullable(r['shared_back_at']),
        exposureCheck,
        contrastPair,
        isDemo: Boolean(r['is_demo']),
      });
    }

    const health = await graph.getGraphHealth();
    const riskHealth = health.find((h) => h.jobKey === 'teams_sharing_risk');
    return {
      projectId,
      callbacks,
      graphFallbackNotice:
        riskHealth && !riskHealth.healthy
          ? "Couldn't check the Teamwork Graph; used Jira data."
          : null,
    };
  }

  async function fetchSourcesForRecipientAsUser(params: {
    projectId: string;
    lesson: string;
    proposedFix: string | null;
  }): Promise<{ fetchedSources: FetchedSourceDoc[]; extraGaps: string[] }> {
    const areas = await getAreasForProject(db, params.projectId);
    const areaName = areas[0]?.name ?? '';
    const extraGaps: string[] = [];

    // 1. Fetch receiving project's Jira work items as user (bounded <= 20)
    const jql = `project = "${params.projectId.replace(/"/g, '')}" ORDER BY updated DESC`;
    const jiraIssues = await productApi.searchJiraIssuesAsUser(jql, 20);

    // 2. Extract project-specific domain terms from receiving project's Jira issues + area/lesson
    const STOPWORDS = new Set([
      'sample',
      'content',
      'created',
      'close',
      'call',
      'work',
      'item',
      'with',
      'from',
      'that',
      'this',
      'have',
      'must',
      'only',
      'same',
      'most',
      'each',
      'allow',
      'order',
      'support',
      'uses',
      'calls',
      'updates',
      'handling',
      'integration',
      'daily',
    ]);
    const extractKeywords = (txt: string): string[] =>
      Array.from(
        new Set(
          txt
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 4 && !STOPWORDS.has(w)),
        ),
      );

    const projectIssueText = jiraIssues.map((i) => `${i.summary} ${i.descriptionText}`).join(' ');
    const projectTerms = extractKeywords(projectIssueText);
    const lessonTerms = extractKeywords(`${areaName} ${params.lesson} ${params.proposedFix ?? ''}`);
    const lessonTermSet = new Set(lessonTerms);
    const distinctProjectTerms = projectTerms.filter((t) => !lessonTermSet.has(t));

    // Prefer terms from the receiving team's own issues first so Checkout matches Payment Retry Rules
    // and Refunds matches Partial Capture & Split Settlement (and works identically for real projects).
    const cqlTerms = (
      distinctProjectTerms.length > 0
        ? distinctProjectTerms
        : projectTerms.length > 0
          ? projectTerms
          : lessonTerms
    ).slice(0, 4);
    const cql =
      cqlTerms.length > 0
        ? `type = page AND (${cqlTerms.map((t) => `text ~ "${t}"`).join(' OR ')})`
        : `type = page AND text ~ "${(areaName || 'retry').replace(/"/g, '')}"`;

    const rawPages = await productApi.searchConfluencePagesAsUser(cql, 20);

    // Rank pages by overlap with receiving project's specific issue terms (title + body)
    // to surface the team's own design docs and avoid noisy unrelated KB pages.
    const scorePage = (p: { title: string; bodyText: string }) => {
      const titleLow = p.title.toLowerCase();
      const bodyLow = p.bodyText.toLowerCase();
      let specificHits = 0;
      for (const t of distinctProjectTerms) {
        if (titleLow.includes(t)) specificHits += 6;
        if (bodyLow.includes(t)) specificHits += 3;
      }
      let projHits = specificHits;
      for (const t of projectTerms) {
        if (titleLow.includes(t)) projHits += 3;
        if (bodyLow.includes(t)) projHits += 1;
      }
      let lessonHits = 0;
      for (const t of lessonTerms) {
        if (titleLow.includes(t)) lessonHits += 2;
        if (bodyLow.includes(t)) lessonHits += 1;
      }
      return { specificHits, projHits, total: projHits + lessonHits };
    };

    const rankedPages = rawPages
      .map((p) => ({ p, score: scorePage(p) }))
      .sort(
        (a, b) =>
          b.score.specificHits - a.score.specificHits ||
          b.score.projHits - a.score.projHits ||
          b.score.total - a.score.total,
      );

    // Keep only strongly relevant pages when specific project-term matches exist (max 10 pages per spec)
    const bestSpecific = rankedPages[0]?.score.specificHits ?? 0;
    const bestProj = rankedPages[0]?.score.projHits ?? 0;
    const selectedPages = (
      bestSpecific >= 6
        ? rankedPages.filter(
            (r) => r.score.specificHits >= Math.max(3, Math.ceil(bestSpecific * 0.5)),
          )
        : bestSpecific >= 3
          ? rankedPages.filter((r) => r.score.specificHits >= 3)
          : bestProj >= 6
            ? rankedPages.filter((r) => r.score.projHits >= Math.max(3, Math.ceil(bestProj * 0.5)))
            : rankedPages.filter((r) => r.score.total > 0)
    )
      .slice(0, 10)
      .map((r) => r.p);

    const confluencePages = selectedPages.length > 0 ? selectedPages : rawPages.slice(0, 5);
    console.info(
      `[close-call exposure] source fetch project=${params.projectId} candidates=${rawPages.length} selected=${confluencePages.length} issues=${jiraIssues.length}`,
    );
    if (confluencePages.length === 0) {
      extraGaps.push('No matching Confluence pages returned (or Confluence not connected).');
    }

    const fetchedSources: FetchedSourceDoc[] = [
      ...confluencePages.map((p) => ({
        sourceRef: `confluence:page:${p.id}`,
        title: p.title,
        version: p.version,
        updatedAt: p.updatedAt,
        bodyText: p.bodyText.slice(0, 6000),
        truncated: p.bodyText.length > 6000,
      })),
      ...jiraIssues.map((i) => ({
        sourceRef: `jira:issue:${i.id}`,
        title: `${i.key}: ${i.summary}`,
        version: null,
        updatedAt: null,
        bodyText: `${i.summary}\n${i.descriptionText}`.slice(0, 2000),
        truncated: i.summary.length + 1 + i.descriptionText.length > 2000,
      })),
    ];

    return { fetchedSources, extraGaps };
  }

  async function queueExposure(
    viewerAccountId: string,
    checkId: string,
    payload: Omit<Parameters<typeof runExposureCheckConsumer>[0], 'jobId' | 'checkId'>,
    metadata: SourceRecord[],
    previous: SourceRecord[] = [],
  ): Promise<StartExposureCheckResponse> {
    let jobId: string | undefined;
    const kind = payload.fitOnly ? 'exposure_reassess_fix' : 'exposure_check';
    try {
      const currentRefs = new Set(metadata.map((source) => source.sourceRef));
      if (metadata.length) {
        await db.execute(
          `INSERT INTO citation_refs (owner_kind, owner_id, source_ref, source_version)
           VALUES ${metadata.map(() => "('exposure', ?, ?, ?)").join(',')}
           ON DUPLICATE KEY UPDATE source_version = VALUES(source_version)`,
          metadata.flatMap((source) => [checkId, source.sourceRef, source.version]),
        );
      }
      const stale = previous
        .map((source) => source.sourceRef)
        .filter((ref) => !currentRefs.has(ref));
      if (stale.length) {
        await db.execute(
          `DELETE FROM citation_refs WHERE owner_kind = 'exposure' AND owner_id = ?
           AND source_ref IN (${stale.map(() => '?').join(',')})`,
          [checkId, ...stale],
        );
      }
      const job = await jobs.createJob({
        kind,
        requestedBy: viewerAccountId,
        progress: { step: 'queued', checkId, completed: 0, total: 3 },
      });
      jobId = job.jobId;
      await jobs.enqueue('cc-exposure', { jobId, checkId, ...payload });
      return { checkId, ...job };
    } catch {
      const error = 'Could not queue this exposure check. Please retry.';
      await db.execute(
        "UPDATE exposure_checks SET status = 'failed' WHERE id = ? AND status = 'queued'",
        [checkId],
      );
      if (jobId) await jobs.updateJob({ jobId, kind, status: 'failed', error });
      throw new Error(error);
    }
  }

  /**
   * Starts an exposure check AS THE USER (bounded Jira <= 20 + Confluence <= 10),
   * stores citation_refs, and enqueues cc-exposure with fetched text (which consumer discards).
   */
  async function startExposureCheck(
    viewerAccountId: string,
    input: StartExposureCheckInput,
  ): Promise<StartExposureCheckResponse> {
    const rec = await db.queryOne<{
      id: string;
      callback_id: string;
      project_id: string;
    }>('SELECT id, callback_id, project_id FROM callback_recipients WHERE id = ?', [
      input.recipientId,
    ]);
    if (!rec) throw new Error('Callback recipient not found.');

    const cb = await db.queryOne<{
      id: string;
      lesson: string;
      proposed_fix: string | null;
      area_id: string | null;
      fault_vector_id: string | null;
    }>('SELECT id, lesson, proposed_fix, area_id, fault_vector_id FROM callbacks WHERE id = ?', [
      rec.callback_id,
    ]);
    if (!cb) throw new Error('Callback not found.');

    const proposedFix =
      input.overrideProposedFix !== undefined ? input.overrideProposedFix : cb.proposed_fix;

    const { fetchedSources, extraGaps } = await fetchSourcesForRecipientAsUser({
      projectId: rec.project_id,
      lesson: cb.lesson,
      proposedFix,
    });

    const checkId = ulid();
    const fixHash = proposedFix ? sha256Hex(proposedFix) : null;

    await db.execute(
      `INSERT INTO exposure_checks
       (id, recipient_id, status, fix_text_hash, answers, sources_checked, safeguard_refs, gaps,
        requested_by, checked_at, confirmed_by, confirmed_at, needs_recheck)
       VALUES (?, ?, 'queued', ?, NULL, ?, '[]', ?, ?, NULL, NULL, NULL, FALSE)`,
      [
        checkId,
        rec.id,
        fixHash,
        JSON.stringify(fetchedSources.map(sourceRecord)),
        JSON.stringify(extraGaps),
        viewerAccountId,
      ],
    );

    const queued = await queueExposure(
      viewerAccountId,
      checkId,
      {
        recipientId: rec.id,
        targetProjectId: rec.project_id,
        faultVectorId: cb.fault_vector_id,
        lesson: cb.lesson,
        proposedFix,
        fetchedSources,
        extraGaps,
        fitOnly: false,
      },
      fetchedSources.map(sourceRecord),
    );

    await recordAudit(db, {
      actorAccountId: viewerAccountId,
      action: 'exposure_check.start',
      entity: 'exposure_check',
      entityId: checkId,
      details: { sourceCount: fetchedSources.length },
    });

    return queued;
  }

  async function matchingSafeguards(
    projectId: string,
    faultVectorId: string | null,
  ): Promise<NonNullable<ExposureCheckResponse['protection']>['safeguards']> {
    if (!faultVectorId) return [];
    type Item = NonNullable<ExposureCheckResponse['protection']>['safeguards'][number];
    const rows = await db.queryRows<{
      id: string;
      hole_id: string;
      identifier: string;
      status: Item['status'];
      label: Item['labels'][number] | null;
      provenance: Item['provenances'][number] | null;
    }>(
      `SELECT sg.id, sg.hole_id, sg.identifier, ss.status, e.label, e.provenance
       FROM safeguards sg
       JOIN safeguard_status ss ON ss.safeguard_id = sg.id
       JOIN holes h ON h.id = sg.hole_id
       JOIN close_calls cc ON cc.id = h.close_call_id
       JOIN fault_vectors own ON own.id = h.fault_vector_id
       JOIN fault_vectors shared ON shared.id = ? AND shared.key_name = own.key_name
       LEFT JOIN evidence e ON e.safeguard_id = sg.id AND e.hole_id = h.id
       WHERE cc.project_id = ? AND cc.status = 'confirmed'`,
      [faultVectorId, projectId],
    );
    const matches = new Map<string, Item>();
    for (const row of rows) {
      const item: Item = matches.get(row.id) ?? {
        safeguardId: row.id,
        holeId: row.hole_id,
        identifier: row.identifier,
        status: row.status,
        labels: [],
        provenances: [],
      };
      if (row.label && !item.labels.includes(row.label)) item.labels.push(row.label);
      if (row.provenance && !item.provenances.includes(row.provenance))
        item.provenances.push(row.provenance);
      matches.set(row.id, item);
    }
    return [...matches.values()];
  }

  /**
   * Consumer `cc-exposure`: runs Sonnet comparison & citation verification, stores answers,
   * discards source text, and publishes Realtime job progress.
   */
  async function runExposureCheckConsumer(body: {
    jobId: string;
    checkId: string;
    recipientId: string;
    targetProjectId: string;
    faultVectorId: string | null;
    lesson: string;
    proposedFix: string | null;
    fetchedSources: FetchedSourceDoc[];
    extraGaps?: string[];
    fitOnly?: boolean;
    existingApplies?: StoredAnswers['applies'];
    existingProtection?: ExposureCheckResponse['protection'];
  }): Promise<{ status: 'done' | 'failed' }> {
    try {
      console.info(
        `[close-call exposure] starting check=${body.checkId} project=${body.targetProjectId} sources=${body.fetchedSources.length} fitOnly=${Boolean(body.fitOnly)}`,
      );
      const fixHash = body.proposedFix ? sha256Hex(body.proposedFix) : null;
      const claim = await db.execute(
        `UPDATE exposure_checks SET status = 'running' WHERE id = ? AND status = 'queued'
          AND (fix_text_hash = ? OR (fix_text_hash IS NULL AND ? IS NULL))`,
        [body.checkId, fixHash, fixHash],
      );
      if (!claim.affectedRows) return { status: 'done' };
      await jobs.updateJob({
        jobId: body.jobId,
        kind: 'exposure_check',
        status: 'running',
        progress: { step: 'comparing_sources', checkId: body.checkId, completed: 1, total: 3 },
      });
      const sourcesByRef = new Map(body.fetchedSources.map((s) => [s.sourceRef, s]));

      const isAvailabilityGap = (gap: string) =>
        /^Automated comparison skipped:/i.test(gap) ||
        /^AI comparison unavailable/i.test(gap);

      const skippedComparisonGap = (budgetExhausted: boolean, reason: string): string =>
        budgetExhausted
          ? 'Automated comparison skipped: daily large-tier AI cap reached. Review the listed records manually and choose Adopt, Adapt, or Ask.'
          : /disabled|not configured/i.test(reason)
            ? 'Automated comparison skipped: external AI comparison is off (rules-only mode). Review your team’s records manually and choose Adopt, Adapt, or Ask.'
            : 'Automated comparison skipped: AI comparison was temporarily unavailable. Review your team’s records manually or retry later.';

      const skippedExplanation = (budgetExhausted: boolean, reason: string): string =>
        budgetExhausted
          ? 'Automated comparison was skipped because the daily large-tier AI cap was reached. Review your team’s records manually.'
          : /disabled|not configured/i.test(reason)
            ? 'Automated comparison was skipped because external AI comparison is disabled (rules-only mode). Review your team’s Confluence pages and Jira issues manually.'
            : "The records checked don't settle this automatically because AI comparison was unavailable. Review your team's records manually.";

      if (body.fitOnly && body.existingApplies && body.existingProtection) {
        const msgs = buildExposureComparisonMessages({
          lesson: body.lesson,
          proposedFix: body.proposedFix,
          sources: body.fetchedSources,
          fitOnly: true,
        });
        const llmRes = await llm.callJson({
          tier: 'large',
          messages: msgs,
          schema: LlmFitOnlySchema,
          timeoutMs: 45000,
          maxTokens: 1024,
        });
        console.info(`[close-call exposure] fitOnly check=${body.checkId} llmOk=${llmRes.ok}`);

        const verifiedFit = llmRes.ok
          ? enforceCitationRulesOnFit(llmRes.data.fit, sourcesByRef)
          : {
              verdict: 'unknown' as const,
              explanation: skippedExplanation(llmRes.budgetExhausted, llmRes.reason),
              citations: [],
              openQuestion:
                'Review your team’s documented rules manually to decide whether the revised fix fits.',
              droppedCitations: 0,
            };

        const existingCheckRow = await db.queryOne<{ gaps: unknown }>(
          'SELECT gaps FROM exposure_checks WHERE id = ?',
          [body.checkId],
        );
        const existingGaps = parseJsonCol<string[]>(existingCheckRow?.gaps, []);
        // Clear any stale AI-availability warnings when reassessment succeeds; otherwise record why it was skipped.
        const updatedGaps = existingGaps.filter((g) => !isAvailabilityGap(g));
        if (!llmRes.ok) {
          updatedGaps.push(skippedComparisonGap(llmRes.budgetExhausted, llmRes.reason));
        }

        const answers = {
          applies: body.existingApplies,
          fit: storeQuestion(verifiedFit, sourcesByRef),
          protection: body.existingProtection,
        };

        await db.execute(
          `UPDATE exposure_checks
           SET status = 'done', answers = ?, gaps = ?, checked_at = ?
           WHERE id = ?`,
          [JSON.stringify(answers), JSON.stringify(updatedGaps), nowUtcSql(), body.checkId],
        );
        await jobs.updateJob({
          jobId: body.jobId,
          kind: 'exposure_check',
          status: 'done',
          progress: { step: 'done', checkId: body.checkId, completed: 3, total: 3 },
        });
        return { status: 'done' };
      }

      const msgs = buildExposureComparisonMessages({
        lesson: body.lesson,
        proposedFix: body.proposedFix,
        sources: body.fetchedSources,
        fitOnly: false,
      });
      const llmRes = await llm.callJson({
        tier: 'large',
        messages: msgs,
        schema: LlmExposureComparisonSchema,
        timeoutMs: 45000,
        maxTokens: 1536,
      });
      console.info(`[close-call exposure] check=${body.checkId} llmOk=${llmRes.ok}`);

      const protectionSafeguards = await matchingSafeguards(
        body.targetProjectId,
        body.faultVectorId,
      );
      const mergedExtraGaps = [...(body.extraGaps ?? [])];
      if (!llmRes.ok) {
        mergedExtraGaps.push(skippedComparisonGap(llmRes.budgetExhausted, llmRes.reason));
      }
      const assembled = assembleExposureAnswers({
        lesson: body.lesson,
        proposedFix: body.proposedFix,
        sources: body.fetchedSources,
        llmResult: llmRes.ok ? llmRes.data : null,
        safeguards: protectionSafeguards,
        extraGaps: mergedExtraGaps,
      });
      if (!llmRes.ok) {
        const expText = skippedExplanation(llmRes.budgetExhausted, llmRes.reason);
        assembled.applies = {
          ...assembled.applies,
          explanation: expText,
          openQuestion:
            'Review the lesson against your team’s Confluence pages and Jira issues manually.',
        };
        assembled.fit = {
          ...assembled.fit,
          explanation: expText,
          openQuestion:
            'Review the proposed fix manually and choose Adopt, Adapt (manual contrast pair), or Ask.',
        };
      }

      await db.execute(
        `UPDATE exposure_checks
         SET status = 'done',
             answers = ?,
             safeguard_refs = ?,
             gaps = ?,
             checked_at = ?
         WHERE id = ?`,
        [
          JSON.stringify({
            applies: storeQuestion(assembled.applies, sourcesByRef),
            fit: storeQuestion(assembled.fit, sourcesByRef),
            protection: assembled.protection,
          }),
          JSON.stringify(protectionSafeguards.map((s) => s.safeguardId)),
          JSON.stringify(
            assembled.gaps.map((gap) =>
              gap.startsWith('Source "') ? 'A record exceeded the preview limit.' : gap,
            ),
          ),
          nowUtcSql(),
          body.checkId,
        ],
      );

      await jobs.updateJob({
        jobId: body.jobId,
        kind: 'exposure_check',
        status: 'done',
        progress: { step: 'done', checkId: body.checkId, completed: 3, total: 3 },
      });

      return { status: 'done' };
    } catch {
      const msg = 'Exposure check failed. Please retry.';
      console.error('[close-call exposure] consumer failed');
      await db.execute(
        `UPDATE exposure_checks SET status = 'failed', checked_at = ? WHERE id = ?`,
        [nowUtcSql(), body.checkId],
      );
      await jobs.updateJob({
        jobId: body.jobId,
        kind: 'exposure_check',
        status: 'failed',
        error: msg,
        progress: { step: 'failed', checkId: body.checkId, completed: 3, total: 3 },
      });
      return { status: 'failed' };
    }
  }

  /**
   * Re-runs ONLY the `fit` answer when a user rewords the proposed fix (section 6.3 & acceptance test).
   * Preserves `applies`, `protection`, and recorded holes/evidence untouched.
   */
  async function reassessFix(
    viewerAccountId: string,
    input: ReassessFixInput,
  ): Promise<StartExposureCheckResponse> {
    const existing = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM exposure_checks WHERE recipient_id = ? ORDER BY id DESC LIMIT 1',
      [input.recipientId],
    );
    if (!existing) {
      return startExposureCheck(viewerAccountId, {
        recipientId: input.recipientId,
        overrideProposedFix: input.proposedFix,
      });
    }

    const rec = await db.queryOne<{ id: string; callback_id: string; project_id: string }>(
      'SELECT id, callback_id, project_id FROM callback_recipients WHERE id = ?',
      [input.recipientId],
    );
    const cb = rec
      ? await db.queryOne<{ lesson: string; fault_vector_id: string | null }>(
          'SELECT lesson, fault_vector_id FROM callbacks WHERE id = ?',
          [rec.callback_id],
        )
      : null;
    if (!rec || !cb) throw new Error('Callback recipient not found.');

    if (existing['status'] !== 'done' || existing['needs_recheck']) {
      throw new Error('Run a current exposure check before reassessing a fix.');
    }
    const current = await buildExposureCheckResponse(viewerAccountId, existing);
    if (
      current.needsRecheck ||
      current.applies?.hiddenDueToPermissions ||
      current.fit?.hiddenDueToPermissions
    ) {
      throw new Error('Reassess only after checking the sources you can open.');
    }
    // Re-fetch previously checked sources as user
    const sourcesMeta = parseJsonCol<SourceRecord[]>(existing['sources_checked'], []);
    const { fetchedSources } = await fetchSourcesForRecipientAsUser({
      projectId: rec.project_id,
      lesson: cb.lesson,
      proposedFix: input.proposedFix,
    });

    const checkId = String(existing['id']);
    const previous = parseJsonCol<StoredAnswers>(existing['answers'], {});
    if (!previous.applies || !previous.protection)
      throw new Error('Run a new exposure check first.');
    const savedRefs = new Set(previous.applies.citations.map((c) => c.sourceRef));
    const metadata = new Map(fetchedSources.map((s) => [s.sourceRef, sourceRecord(s)]));
    for (const { sourceRef, version, updatedAt } of sourcesMeta) {
      if (savedRefs.has(sourceRef)) metadata.set(sourceRef, { sourceRef, version, updatedAt });
    }
    const queued = await db.execute(
      `UPDATE exposure_checks SET status = 'queued', fix_text_hash = ?, confirmed_by = NULL,
        confirmed_at = NULL, requested_by = ?, sources_checked = ?
       WHERE id = ? AND status = 'done' AND needs_recheck = FALSE`,
      [
        sha256Hex(input.proposedFix),
        viewerAccountId,
        JSON.stringify([...metadata.values()]),
        checkId,
      ],
    );
    if (!queued.affectedRows) throw new Error('This check has changed. Refresh and retry.');
    const reassessment = await queueExposure(
      viewerAccountId,
      checkId,
      {
        recipientId: rec.id,
        targetProjectId: rec.project_id,
        faultVectorId: cb.fault_vector_id,
        lesson: cb.lesson,
        proposedFix: input.proposedFix,
        fetchedSources,
        fitOnly: true,
        existingApplies: {
          verdict: previous.applies.verdict,
          citations: previous.applies.citations,
        },
        existingProtection: previous.protection,
      },
      [...metadata.values()],
      sourcesMeta,
    );

    await recordAudit(db, {
      actorAccountId: viewerAccountId,
      action: 'exposure_check.reassess_fix',
      entity: 'exposure_check',
      entityId: checkId,
    });

    return reassessment;
  }

  async function confirmExposureCheck(
    actorAccountId: string,
    checkId: string,
  ): Promise<{ checkId: string; confirmedAt: string }> {
    const check = await getExposureCheck(actorAccountId, checkId);
    if (
      !check ||
      check.status !== 'done' ||
      check.needsRecheck ||
      !check.applies ||
      !check.fit ||
      check.applies.hiddenDueToPermissions ||
      check.fit.hiddenDueToPermissions
    ) {
      throw new Error('A complete, current and visible assessment is required.');
    }
    const now = nowUtcSql();
    const confirmed = await db.execute(
      `UPDATE exposure_checks SET confirmed_by = ?, confirmed_at = ?
       WHERE id = ? AND status = 'done' AND needs_recheck = FALSE AND confirmed_at IS NULL`,
      [actorAccountId, now, checkId],
    );
    if (!confirmed.affectedRows)
      throw new Error('This assessment has already changed. Refresh and retry.');
    await recordAudit(db, {
      actorAccountId,
      action: 'exposure_check.confirm',
      entity: 'exposure_check',
      entityId: checkId,
    });
    return { checkId, confirmedAt: toIsoUtc(now) };
  }

  async function respondToCallback(
    actorAccountId: string,
    input: RespondToCallbackInput,
  ): Promise<{ recipientId: string; response: string; sharedBackAt: string | null }> {
    requireShareable(input.responseText);
    // Adapt responses always save privately first; sharing the Adapt note happens only on
    // explicit contrast-pair approval (shareAdaptNote: true), even for older callers that omit
    // shareBack and inherit the schema default.
    const effectiveShareBack = input.response === 'adapt' ? false : input.shareBack;
    const now = nowUtcSql();
    await db.execute(
      `UPDATE callback_recipients
       SET response = ?, response_text = ?, response_confirmed_by = ?, shared_back_at = ?
       WHERE id = ?`,
      [
        input.response,
        input.responseText.slice(0, 1000),
        actorAccountId,
        effectiveShareBack ? now : null,
        input.recipientId,
      ],
    );
    await recordAudit(db, {
      actorAccountId,
      action: `callback.respond_${input.response}`,
      entity: 'callback_recipient',
      entityId: input.recipientId,
      details: { shareBack: effectiveShareBack },
    });
    return {
      recipientId: input.recipientId,
      response: input.response,
      sharedBackAt: effectiveShareBack ? toIsoUtc(now) : null,
    };
  }

  // Contrast pairs (Adapt flow, section 3.10)
  async function proposeContrastPair(params: {
    actorAccountId: string;
    recipientId: string;
  }): Promise<ContrastPair> {
    const rec = await db.queryOne<{
      id: string;
      callback_id: string;
      response_text: string | null;
    }>('SELECT id, callback_id, response_text FROM callback_recipients WHERE id = ?', [
      params.recipientId,
    ]);
    if (!rec) throw new Error('Callback recipient not found.');

    const check = await getExposureCheck(params.actorAccountId, rec.id);
    const receiverEvidence = check?.fit?.citations ?? [];

    // Deduplicate repeat clicks: if a draft ('proposed') contrast pair already exists for this
    // recipient, return it cleanly rather than creating duplicate draft rows.
    const existingProposed = await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM contrast_pairs
       WHERE recipient_id = ? AND status = 'proposed'
       ORDER BY created_at DESC LIMIT 1`,
      [rec.id],
    );
    if (existingProposed) {
      const existingExamples = parseJsonCol<ContrastPair['examples']>(
        existingProposed['examples'],
        [],
      );
      return {
        id: String(existingProposed['id']),
        recipientId: rec.id,
        callbackId: String(existingProposed['callback_id']),
        examples: existingExamples,
        rationaleShared: existingProposed['rationale_shared']
          ? String(existingProposed['rationale_shared'])
          : null,
        receiverEvidence,
        status: 'proposed',
        targetIssueId: String(existingProposed['target_issue_id']),
        receiverApprovedBy: null,
        sourceAcceptedBy: null,
        isTemplate: existingExamples.some((ex) => ex.label.startsWith('Editable template')),
        createdAt: toIsoUtc(existingProposed['created_at']),
        updatedAt: toIsoUtc(existingProposed['updated_at']),
      };
    }

    const cb = await db.queryOne<{
      id: string;
      source_close_call_id: string;
      lesson: string;
      proposed_fix: string | null;
    }>('SELECT id, source_close_call_id, lesson, proposed_fix FROM callbacks WHERE id = ?', [
      rec.callback_id,
    ]);
    if (!cb) throw new Error('Callback not found.');

    const cc = await db.queryOne<{ issue_id: string | null }>(
      'SELECT issue_id FROM close_calls WHERE id = ?',
      [cb.source_close_call_id],
    );

    const exceptionContext = [
      rec.response_text ? `Reviewed exception note: ${rec.response_text}` : null,
      check?.fit?.citations[0]?.quote ?? check?.fit?.explanation ?? null,
    ]
      .filter((s): s is string => Boolean(s && s.trim().length > 0))
      .join('\n');

    const llmRes = await llm.callJson({
      tier: 'large',
      messages: buildContrastPairMessages({
        sourceLesson: cb.lesson,
        proposedFix: cb.proposed_fix ?? 'Blanket restriction',
        receiverRuleExplanation: exceptionContext || 'Conflicting receiving team rule',
      }),
      schema: ProposedContrastPairLlmSchema,
    });

    const tokenRe = /^(?:[A-Z]|(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?)$/;

    // Never silently substitute a hardcoded Payments pair for an unrelated policy when generation
    // is disabled or unavailable, and never pre-copy the team's private Adapt note into the
    // public rationale field. Start rationaleShared empty so the reviewer explicitly writes a
    // shareable explanation while keeping the original Adapt note private unless opted in.
    let examples: ContrastPair['examples'] = [
      {
        label: 'Editable template — Bad case to block (edit before approving)',
        sequence: ['X', 'X'],
        expected: ['X'],
      },
      {
        label: 'Editable template — Valid exception to keep (edit before approving)',
        sequence: ['X', 'Y'],
        expected: ['X', 'Y'],
      },
    ];
    const rationaleShared: string | null = null;
    let isTemplate = true;

    if (llmRes.ok) {
      const validated = validateContrastPair(llmRes.data);
      if (
        validated.valid &&
        validated.examples.every((ex) =>
          [...ex.sequence, ...ex.expected].every((token) => tokenRe.test(token)),
        )
      ) {
        examples = validated.examples.map((ex, index) => ({
          label:
            safeForSharing(ex.label) && ex.label.trim().length > 0
              ? ex.label.trim().slice(0, 160)
              : `Case ${index + 1}`,
          sequence: ex.sequence,
          expected: ex.expected,
        }));
        isTemplate = false;
      }
    }

    const id = ulid();
    const now = nowUtcSql();
    const targetIssueId = cc?.issue_id ?? cb.source_close_call_id;

    await db.execute(
      `INSERT INTO contrast_pairs
       (id, recipient_id, callback_id, examples, rationale_shared, receiver_evidence, status,
        target_issue_id, receiver_approved_by, source_accepted_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?, NULL, NULL, ?, ?)`,
      [
        id,
        rec.id,
        cb.id,
        JSON.stringify(examples),
        rationaleShared,
        JSON.stringify(receiverEvidence.map((c) => c.sourceRef)),
        targetIssueId,
        now,
        now,
      ],
    );

    return {
      id,
      recipientId: rec.id,
      callbackId: cb.id,
      examples,
      rationaleShared,
      receiverEvidence,
      status: 'proposed',
      targetIssueId,
      receiverApprovedBy: null,
      sourceAcceptedBy: null,
      isTemplate,
      createdAt: toIsoUtc(now),
      updatedAt: toIsoUtc(now),
    };
  }

  async function approveContrastPair(
    actorAccountId: string,
    params: {
      pairId: string;
      rationaleShared: string;
      examples?: ContrastPair['examples'];
      shareAdaptNote?: boolean;
    },
  ): Promise<{ pairId: string; status: 'receiver_approved'; sharedAdaptNote: boolean }> {
    const trimmedRationale = params.rationaleShared.trim();
    if (!trimmedRationale) {
      throw new Error('Write a de-identified shareable rationale before approving.');
    }
    requireShareable(trimmedRationale);
    const tokenRe = /^(?:[A-Z]|(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?)$/;
    if (params.examples) {
      if (params.examples.length !== 2) {
        throw new Error('Exactly two contrasting examples are required.');
      }
      const [e1, e2] = params.examples;
      for (const ex of [e1!, e2!]) {
        requireShareable(ex.label);
        if (![...ex.sequence, ...ex.expected].every((t) => tokenRe.test(t))) {
          throw new Error(
            'Contrast pair tokens must be de-identified single uppercase letters (e.g. A, B, X, Y) or HH:MM times.',
          );
        }
      }
      const checkValid = validateContrastPair({
        examples: [
          { ...e1!, sourceRule: 'source_lesson' },
          { ...e2!, sourceRule: 'receiver_rule' },
        ],
        sharedAttributes: {},
        varyingAttribute: 'operation',
        rationaleShared: trimmedRationale,
      });
      if (!checkValid.valid) {
        throw new Error(checkValid.reason ?? 'Invalid contrast pair examples.');
      }
    }

    const pairRow = await db.queryOne<{ id: string; recipient_id: string; status: string }>(
      'SELECT id, recipient_id, status FROM contrast_pairs WHERE id = ?',
      [params.pairId],
    );
    if (!pairRow || pairRow.status !== 'proposed') {
      throw new Error('Only a proposed pair can be approved.');
    }

    const rec = await db.queryOne<{ response: string | null; response_text: string | null }>(
      'SELECT response, response_text FROM callback_recipients WHERE id = ?',
      [pairRow.recipient_id],
    );
    const normalizeText = (value: string) => value.trim().replace(/\s+/g, ' ');
    if (
      !params.shareAdaptNote &&
      rec?.response === 'adapt' &&
      rec.response_text &&
      normalizeText(trimmedRationale) === normalizeText(rec.response_text)
    ) {
      throw new Error(
        'Shareable rationale matches your private Adapt note while note sharing is unchecked. Write a separate de-identified rationale or enable "Also share our Adapt summary note".',
      );
    }

    const now = nowUtcSql();
    const result = params.examples
      ? await db.execute(
          `UPDATE contrast_pairs
           SET status = 'receiver_approved', examples = ?, rationale_shared = ?, receiver_approved_by = ?, updated_at = ?
           WHERE id = ? AND status = 'proposed'`,
          [
            JSON.stringify(params.examples),
            trimmedRationale.slice(0, 1000),
            actorAccountId,
            now,
            params.pairId,
          ],
        )
      : await db.execute(
          `UPDATE contrast_pairs
           SET status = 'receiver_approved', rationale_shared = ?, receiver_approved_by = ?, updated_at = ?
           WHERE id = ? AND status = 'proposed'`,
          [trimmedRationale.slice(0, 1000), actorAccountId, now, params.pairId],
        );
    if (!result.affectedRows) throw new Error('Only a proposed pair can be approved.');

    let sharedAdaptNote = false;
    if (params.shareAdaptNote) {
      if (rec?.response === 'adapt' && rec.response_text && safeForSharing(rec.response_text)) {
        const shareRes = await db.execute(
          `UPDATE callback_recipients
           SET shared_back_at = ?
           WHERE id = ? AND response = 'adapt' AND shared_back_at IS NULL`,
          [now, pairRow.recipient_id],
        );
        sharedAdaptNote = shareRes.affectedRows > 0;
      }
    }

    await recordAudit(db, {
      actorAccountId,
      action: 'contrast_pair.receiver_approve',
      entity: 'contrast_pair',
      entityId: params.pairId,
      details: { sharedAdaptNote, editedExamples: Boolean(params.examples) },
    });
    return { pairId: params.pairId, status: 'receiver_approved', sharedAdaptNote };
  }

  async function getPendingContrastPairs(viewerAccountId: string, sourceProjectId: string) {
    const rows = await db.queryRows<{
      id: string;
      callback_id: string;
      source_close_call_id: string;
      examples: unknown;
      target_issue_id: string;
      rationale_shared: string | null;
      is_demo: boolean;
    }>(
      `SELECT p.id, p.callback_id, p.examples, p.rationale_shared, p.target_issue_id, c.source_close_call_id, c.is_demo
       FROM contrast_pairs p JOIN callbacks c ON c.id = p.callback_id
       WHERE c.source_project_id = ? AND c.status = 'sent' AND p.status = 'receiver_approved'
       ORDER BY p.updated_at DESC`,
      [sourceProjectId],
    );
    const visible = await access(viewerAccountId).visibleIds(
      rows.map((r) => r.source_close_call_id),
    );
    return rows
      .filter((r) => visible.has(r.source_close_call_id))
      .map((row) => ({
        id: row.id,
        callbackId: row.callback_id,
        targetIssueId: row.target_issue_id,
        isDemo: Boolean(row.is_demo),
        examples: parseJsonCol<ContrastPair['examples']>(row.examples, []),
        rationaleShared: row.rationale_shared,
      }));
  }

  async function acceptContrastPair(
    actorAccountId: string,
    pairId: string,
  ): Promise<{ pairId: string; status: 'source_accepted'; challengeId: string; revision: number }> {
    const pair = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM contrast_pairs WHERE id = ?',
      [pairId],
    );
    if (!pair) throw new Error('Contrast pair not found.');
    if (pair['status'] === 'disputed') {
      throw new Error('A disputed contrast pair cannot be accepted into a challenge.');
    }

    if (pair['status'] !== 'receiver_approved') {
      throw new Error('Only a receiver-approved pair can be accepted.');
    }
    const cb = await db.queryOne<{ source_close_call_id: string; is_demo: number }>(
      "SELECT source_close_call_id, is_demo FROM callbacks WHERE id = ? AND status = 'sent'",
      [String(pair['callback_id'])],
    );
    if (!cb) throw new Error('Source callback not found.');

    const hole = await db.queryOne<{ id: string }>(
      "SELECT id FROM holes WHERE close_call_id = ? AND artifact_kind = 'test_work_item' LIMIT 1",
      [cb.source_close_call_id],
    );
    const anyHole =
      hole ??
      (await db.queryOne<{ id: string }>('SELECT id FROM holes WHERE close_call_id = ? LIMIT 1', [
        cb.source_close_call_id,
      ]));

    const examples = parseJsonCol<Array<{ label: string; sequence: string[]; expected: string[] }>>(
      pair['examples'],
      [],
    );
    const now = nowUtcSql();

    if (!anyHole) throw new Error('Create a source hole before accepting this pair.');
    const claimed = await db.execute(
      `UPDATE contrast_pairs
       SET status = 'source_accepted', source_accepted_by = ?, updated_at = ?
       WHERE id = ? AND status = 'receiver_approved'`,
      [actorAccountId, now, pairId],
    );
    if (!claimed.affectedRows) throw new Error('This pair has already been reviewed.');

    // Create or bump challenge revision on source hole
    const challengeId = ulid();
    let revision = 1;
    try {
      const existingCh = await db.queryOne<{
        id: string;
        revision: number;
        versions: unknown;
        scope: unknown;
      }>(
        'SELECT id, revision, versions, scope FROM challenges WHERE hole_id = ? ORDER BY revision DESC LIMIT 1',
        [anyHole.id],
      );
      revision = existingCh ? Number(existingCh.revision) + 1 : 1;
      const defaultVersions = existingCh
        ? parseJsonCol(existingCh.versions, [])
        : [
            { key: 'original', expect: 'fail', intendedTests: [] },
            { key: 'overcorrection', expect: 'fail', intendedTests: [] },
            { key: 'corrected', expect: 'pass', intendedTests: [] },
          ];
      const scope = existingCh
        ? parseJsonCol(existingCh.scope, { repoRef: '', paths: [] })
        : { repoRef: '', paths: [] };

      await db.execute(
        `INSERT INTO challenges
         (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
        [
          challengeId,
          anyHole.id,
          revision,
          actorAccountId,
          JSON.stringify(examples),
          JSON.stringify(defaultVersions),
          JSON.stringify(scope),
          JSON.stringify({ sourceAcceptedBy: actorAccountId, contrastPairId: pairId }),
          now,
          now,
          Boolean(cb.is_demo),
        ],
      );
    } catch {
      const persisted = await db.queryOne('SELECT id FROM challenges WHERE id = ?', [challengeId]);
      if (!persisted) {
        await db.execute(
          `UPDATE contrast_pairs SET status = 'receiver_approved', source_accepted_by = NULL
           WHERE id = ? AND status = 'source_accepted' AND source_accepted_by = ?`,
          [pairId, actorAccountId],
        );
        throw new Error('Could not save this challenge. Retry acceptance.');
      }
    }

    // Post de-identified contrast pair comment on source work item AS USER (never quoting receiver_evidence!)
    const targetIssueId = String(pair['target_issue_id']);
    const lines = [
      'Shared acceptance criterion accepted from cross-team Adapt:',
      ...examples.map(
        (ex) => `- ${ex.label}: [${ex.sequence.join(', ')}] -> [${ex.expected.join(', ')}]`,
      ),
      pair['rationale_shared'] ? `Rationale: ${String(pair['rationale_shared'])}` : '',
    ].filter(Boolean);
    await productApi.addJiraCommentAsUser(targetIssueId, lines.join('\n'));

    await recordAudit(db, {
      actorAccountId,
      action: 'contrast_pair.source_accept',
      entity: 'contrast_pair',
      entityId: pairId,
      details: { challengeId, revision },
    });

    return { pairId, status: 'source_accepted', challengeId, revision };
  }

  async function disputeContrastPair(
    actorAccountId: string,
    pairId: string,
  ): Promise<{ pairId: string; status: 'disputed' }> {
    const now = nowUtcSql();
    const disputed = await db.execute(
      "UPDATE contrast_pairs SET status = 'disputed', updated_at = ? WHERE id = ? AND status = 'receiver_approved'",
      [now, pairId],
    );
    if (!disputed.affectedRows) throw new Error('Only a receiver-approved pair can be disputed.');
    await recordAudit(db, {
      actorAccountId,
      action: 'contrast_pair.dispute',
      entity: 'contrast_pair',
      entityId: pairId,
    });
    return { pairId, status: 'disputed' };
  }

  /**
   * Confluence page updated trigger (`avi:confluence:updated:page`):
   * Marks every exposure check and challenge citing that page as needing recheck / owner review.
   */
  async function onConfluencePageUpdated(pageId: string): Promise<{
    exposureChecksMarked: number;
    challengesMarked: number;
  }> {
    const sourceRef = `confluence:page:${pageId}`;
    const refs = await db.queryRows<{ owner_kind: string; owner_id: string }>(
      'SELECT owner_kind, owner_id FROM citation_refs WHERE source_ref = ?',
      [sourceRef],
    );

    let exposureChecksMarked = 0;
    let challengesMarked = 0;
    const nowIso = new Date().toISOString();

    for (const ref of refs) {
      if (ref.owner_kind === 'exposure') {
        const res = await db.execute(
          'UPDATE exposure_checks SET needs_recheck = TRUE WHERE id = ?',
          [ref.owner_id],
        );
        exposureChecksMarked += res.affectedRows;
      } else if (ref.owner_kind === 'challenge') {
        const res = await db.execute(
          "UPDATE challenges SET status = 'needs_owner_review', updated_at = ? WHERE id = ?",
          [nowUtcSql(), ref.owner_id],
        );
        challengesMarked += res.affectedRows;

        // Also mark safeguards on that challenge's hole as needs_recheck
        const ch = await db.queryOne<{ hole_id: string }>(
          'SELECT hole_id FROM challenges WHERE id = ?',
          [ref.owner_id],
        );
        if (ch) {
          const sgs = await db.queryRows<{ id: string }>(
            'SELECT id FROM safeguards WHERE hole_id = ?',
            [ch.hole_id],
          );
          for (const sg of sgs) {
            await evidence.applySafeguardTransition({
              safeguardId: sg.id,
              event: {
                type: 'dependency_changed',
                checkedAt: nowIso,
                reason: `Cited Confluence page ${pageId} was edited`,
              },
              actorAccountId: null,
            });
          }
        }
      }
    }

    return { exposureChecksMarked, challengesMarked };
  }

  /**
   * Foreshadowing fallback consumer (`cc-trace`):
   * Matches earlier close calls by project/area/code clues and posts the generic notice comment as app.
   */
  async function runForeshadowingFallback(params: {
    incidentRef: string;
    issueId: string;
    projectId: string;
  }): Promise<{ matchedCount: number }> {
    const cutoff = nowUtcSql(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000));
    const earlier = await db.queryRows<{ id: string }>(
      `SELECT id FROM close_calls
       WHERE project_id = ? AND status = 'confirmed' AND impact_class <> 'minor' AND occurred_at >= ?
       ORDER BY occurred_at DESC LIMIT 10`,
      [params.projectId, cutoff],
    );

    if (earlier.length === 0) return { matchedCount: 0 };

    const ids = earlier.map((e) => e.id);
    await db.execute(
      `INSERT INTO foreshadowing (id, incident_ref, project_id, close_call_ids, method, trace, computed_by, computed_at)
       VALUES (?, ?, ?, ?, 'fallback', ?, NULL, ?)
       ON DUPLICATE KEY UPDATE close_call_ids = VALUES(close_call_ids), computed_at = VALUES(computed_at)`,
      [
        ulid(),
        params.incidentRef,
        params.projectId,
        JSON.stringify(ids),
        JSON.stringify({ basis: 'same_project_and_window' }),
        nowUtcSql(),
      ],
    );

    // Generic notice comment posted as app — reveals ZERO close-call detail (section 4 & M3 task 8)
    await productApi.addGenericNoticeCommentAsApp(params.issueId, FORESHADOWING_GENERIC_NOTICE);
    return { matchedCount: ids.length };
  }

  async function getForeshadowing(params: {
    viewerAccountId: string;
    issueId: string;
    projectId: string;
  }): Promise<ForeshadowingResponse> {
    const incidentRef = `jira:issue:${params.issueId}`;
    let method: 'graph' | 'fallback' = 'fallback';
    let fallbackNotice: string | null = null;
    let ccIds: string[] = [];

    const graphRes = await graph.traceIncident(
      params.viewerAccountId,
      `ari:cloud:jira::issue/${params.issueId}`,
    );

    if (graphRes.ok && graphRes.data && graphRes.data.relatedIssueIds.length > 0) {
      method = 'graph';
      const placeholders = graphRes.data.relatedIssueIds.map(() => '?').join(',');
      const linked = await db.queryRows<{ id: string }>(
        `SELECT id FROM close_calls WHERE issue_id IN (${placeholders}) AND status = 'confirmed'`,
        graphRes.data.relatedIssueIds,
      );
      ccIds = linked.map((r) => r.id);
      if (ccIds.length > 0) {
        await db.execute(
          `INSERT INTO foreshadowing (id, incident_ref, project_id, close_call_ids, method, trace, computed_by, computed_at)
           VALUES (?, ?, ?, ?, 'graph', ?, ?, ?)
           ON DUPLICATE KEY UPDATE close_call_ids = VALUES(close_call_ids), computed_at = VALUES(computed_at)`,
          [
            ulid(),
            incidentRef,
            params.projectId,
            JSON.stringify(ccIds),
            JSON.stringify(graphRes.data),
            params.viewerAccountId,
            nowUtcSql(),
          ],
        );
      }
    } else if (!graphRes.ok) {
      fallbackNotice = graphRes.fallbackNotice;
    }

    if (ccIds.length === 0) {
      const stored = await db.queryOne<{ close_call_ids: unknown }>(
        'SELECT close_call_ids FROM foreshadowing WHERE incident_ref = ? ORDER BY computed_at DESC LIMIT 1',
        [incidentRef],
      );
      ccIds = stored ? parseJsonCol<string[]>(stored.close_call_ids, []) : [];
    }

    const items: ForeshadowingResponse['items'] = [];
    const visible = await access(params.viewerAccountId).visibleIds(ccIds);
    const restrictedCount = ccIds.length - visible.size;
    for (const id of ccIds) {
      if (!visible.has(id)) continue;
      const row = await db.queryOne<Record<string, unknown>>(
        `SELECT cc.id, cc.consequence, cc.occurred_at, cc.is_demo, cc.issue_id,
                a.name AS area_name, fv.name AS fv_name
         FROM close_calls cc
         LEFT JOIN areas a ON a.id = cc.area_id
         LEFT JOIN fault_vectors fv ON fv.id = cc.fault_vector_id
         WHERE cc.id = ?`,
        [id],
      );
      if (!row) continue;
      const isDemo = Boolean(row['is_demo']);
      items.push({
        closeCallId: String(row['id']),
        consequence: String(row['consequence']),
        areaName: row['area_name'] ? String(row['area_name']) : null,
        faultVectorName: row['fv_name'] ? String(row['fv_name']) : null,
        occurredAt: toIsoUtc(row['occurred_at']),
        isDemo,
      });
    }

    return {
      incidentRef,
      method,
      fallbackNotice,
      items,
      restrictedCount,
    };
  }

  /**
   * Monthly Callback Confluence draft (cc-monthly, runs weekly and gates by day-of-month <= 7).
   * Contains ONLY approved, de-identified lessons; never names people; saved as a draft.
   */
  async function runMonthlyCallbackDraft(force = false): Promise<{ createdPageId: string | null }> {
    const today = new Date();
    if (!force && today.getUTCDate() > 7) {
      return { createdPageId: null };
    }
    const settings = await getScopedSettings(db, 'site');
    if (!settings.monthlyConfluenceSpaceId) {
      return { createdPageId: null };
    }

    const thirtyDaysAgo = nowUtcSql(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
    const lessons = await db.queryRows<{
      lesson: string;
      fv_name: string | null;
      area_name: string | null;
    }>(
      `SELECT cb.lesson, fv.name AS fv_name, a.name AS area_name
       FROM callbacks cb
       LEFT JOIN fault_vectors fv ON fv.id = cb.fault_vector_id
       LEFT JOIN areas a ON a.id = cb.area_id
       WHERE cb.status = 'sent' AND cb.is_demo = FALSE AND cb.approved_at >= ?
       ORDER BY cb.approved_at DESC LIMIT 30`,
      [thirtyDaysAgo],
    );

    const approved = lessons.filter((l) =>
      [l.lesson, l.fv_name, l.area_name].every((value) => !value || safeForSharing(value)),
    );
    if (!approved.length) return { createdPageId: null };

    const monthLabel = today.toISOString().slice(0, 7);
    const itemsHtml = approved
      .map(
        (l) =>
          `<li><strong>${storageText(l.area_name ?? 'Shared area')} (${storageText(l.fv_name ?? 'General')}):</strong> ${storageText(l.lesson)}</li>`,
      )
      .join('');
    const draft = await productApi.createConfluenceDraftAsApp({
      spaceId: settings.monthlyConfluenceSpaceId,
      title: `Close Call CALLBACK — ${monthLabel}`,
      bodyHtml: `<p>De-identified engineering lessons approved this month. Review before publishing.</p><ul>${itemsHtml}</ul>`,
    });

    if (draft) {
      await recordAudit(db, {
        actorAccountId: null,
        action: 'callback.monthly_draft',
        entity: 'confluence_page',
        entityId: draft.id,
        details: { lessonCount: lessons.length },
      });
    }

    return { createdPageId: draft?.id ?? null };
  }

  return {
    draftCallbackForCloseCall,
    getCallbackDrafts,
    approveCallback,
    withdrawCallback,
    getCallbackInbox,
    startExposureCheck,
    runExposureCheckConsumer,
    getExposureCheck,
    confirmExposureCheck,
    reassessFix,
    respondToCallback,
    proposeContrastPair,
    approveContrastPair,
    getPendingContrastPairs,
    acceptContrastPair,
    disputeContrastPair,
    onConfluencePageUpdated,
    runForeshadowingFallback,
    getForeshadowing,
    runMonthlyCallbackDraft,
    graph,
  };
}
