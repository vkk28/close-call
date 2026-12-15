import { canShowCrossTeamAggregate, runStage1Rules } from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, toIsoUtcNullable, type DbClient } from '../platform/db';
import { getTodayLlmUsage, type LlmRunner } from '../platform/llm';
import type { JobManager } from '../platform/jobs';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';
import { recordAudit } from '../platform/audit';
import { getScopedSettings } from '../platform/settingsStore';
import { createCaptureService } from './captureService';

export interface BackfillServiceDeps {
  db: DbClient;
  llm: LlmRunner;
  jobs: JobManager;
  permissions: PermissionGate;
  productApi: ProductApiClient;
}

interface ScanCursor {
  projectKeys: string[];
  projectIndex: number;
  windowDays: number;
  cutoff: number;
  nextPageToken?: string;
  resumeAt?: { issueId: string; commentId: string };
}

const projectPattern = /^[A-Z][A-Z0-9_]{0,31}$/;
const failure = 'The Jira scan could not finish. Check project access and restart the backfill.';

export function createBackfillService(deps: BackfillServiceDeps) {
  const { db, llm, jobs, permissions, productApi } = deps;
  const capture = createCaptureService({ db, llm, permissions, productApi });

  async function startBackfill(
    actorAccountId: string,
    params: { projectKeys: string[]; windowDays?: number },
  ): Promise<{ jobId: string; channel: string; realtimeToken: string | null }> {
    const projectKeys = [...new Set(params.projectKeys.map((key) => key.trim().toUpperCase()))];
    if (!projectKeys.length || projectKeys.some((key) => !projectPattern.test(key))) {
      throw new Error('Enter one or more valid Jira project keys.');
    }
    for (const project of projectKeys) {
      if (!(await permissions.isViewerInTeam(actorAccountId, project, 'browse'))) {
        throw new Error('You need access to each selected project.');
      }
    }
    const windowDays = Number.isFinite(params.windowDays)
      ? Math.min(Math.max(Math.floor(params.windowDays!), 7), 90)
      : 90;
    const progress = {
      step: 'queued',
      processedIssues: 0,
      suggestionsCreated: 0,
      budgetStopped: false,
      completed: 0,
      total: projectKeys.length,
    };
    const { jobId, channel, realtimeToken } = await jobs.createJob({
      kind: 'backfill',
      requestedBy: actorAccountId,
      progress,
      cursorState: {
        projectKeys,
        projectIndex: 0,
        windowDays,
        cutoff: Date.now() - windowDays * 86400000,
      },
    });

    try {
      await jobs.enqueue('cc-backfill', { jobId });
    } catch {
      await jobs.updateJob({
        jobId,
        kind: 'backfill',
        status: 'failed',
        progress: { ...progress, step: 'failed' },
        error: failure,
      });
      throw new Error(failure);
    }
    await recordAudit(db, {
      actorAccountId,
      action: 'backfill.start',
      entity: 'job',
      entityId: jobId,
      details: { projectCount: projectKeys.length, windowDays },
    });
    return { jobId, channel, realtimeToken };
  }

  // Each invocation owns one Jira page. Only IDs, counters and the Jira
  // continuation token cross invocations. Never persist the issue or comments.
  async function runBackfillBatch(jobId: string) {
    const claimed = await db.execute(
      // A redelivery after the 900s consumer timeout can reclaim its own checkpoint.
      `UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ? AND kind = 'backfill'
       AND (status = 'queued' OR (status = 'running' AND updated_at < ?))`,
      [nowUtcSql(), jobId, nowUtcSql(new Date(Date.now() - 900_000))],
    );
    if (!claimed.affectedRows) return { status: 'ignored' as const };
    let processedIssues = 0;
    let suggestionsCreated = 0;
    let completed = 0;
    let total = 0;
    const finish = async (
      step: 'scanning' | 'done' | 'budget_stopped' | 'failed',
      cursor?: ScanCursor,
    ) => {
      const status = step === 'failed' ? 'failed' : step === 'scanning' ? 'queued' : 'done';
      const progress = {
        step,
        processedIssues,
        suggestionsCreated,
        completed,
        total,
        budgetStopped: step === 'budget_stopped',
      };
      await jobs.updateJob({
        jobId,
        kind: 'backfill',
        status,
        progress,
        cursorState: cursor ? { ...cursor } : {},
        error: status === 'failed' ? failure : null,
      });
      if (status === 'queued') await jobs.enqueue('cc-backfill', { jobId });
      return { status, ...progress };
    };

    try {
      const row = await db.queryOne<{ cursor_state: unknown; progress: unknown }>(
        'SELECT cursor_state, progress FROM jobs WHERE id = ?',
        [jobId],
      );
      const cursor = parseJsonCol<ScanCursor | null>(row?.cursor_state, null);
      const prev = parseJsonCol<{ processedIssues?: number; suggestionsCreated?: number }>(
        row?.progress,
        {},
      );
      processedIssues = prev.processedIssues ?? 0;
      suggestionsCreated = prev.suggestionsCreated ?? 0;
      if (!cursor || !productApi.searchJiraBackfillPageAsApp) throw new Error(failure);
      completed = cursor.projectIndex;
      total = cursor.projectKeys.length;
      const projectKey = cursor.projectKeys[completed];
      if (!projectKey || !projectPattern.test(projectKey) || !Number.isInteger(cursor.windowDays))
        throw new Error(failure);
      const settings = await getScopedSettings(db, 'site');
      // Only stop on daily cap exhaustion/pause when external LLM is actually enabled.
      // When external AI is disabled (public rules-only default), backfill still scans
      // and processes deterministic Stage 1 rules without contacting an external provider.
      const modelEnabled = llm.isEnabled ? llm.isEnabled() : false;
      const exhausted = async () =>
        modelEnabled && (await getTodayLlmUsage(db)).small.calls >= settings.llmDailyCallsSmall;
      if (await exhausted()) return await finish('budget_stopped');
      const jql = `project = "${projectKey}" AND updated >= -${cursor.windowDays}d ORDER BY key ASC`;
      const page = await productApi.searchJiraBackfillPageAsApp(jql, cursor.nextPageToken);
      const cutoff = cursor.cutoff ?? Date.now() - cursor.windowDays * 86400000;

      // A particularly busy thread can take longer than a Forge invocation.
      // Re-fetch the current page and resume at its next unprocessed candidate.
      let resume = cursor.resumeAt;
      let candidates = 0;
      for (const issue of page.issues) {
        if (issue.projectKey !== projectKey) throw new Error(failure);
        if (resume && resume.issueId !== issue.id) continue;
        for (const comment of issue.comments) {
          if (resume && resume.commentId !== comment.id) continue;
          resume = undefined;
          const created = Date.parse(comment.created);
          if (!comment.id || !Number.isFinite(created) || created < cutoff) continue;
          const stage1 = runStage1Rules(comment.bodyText);
          if (!stage1.candidate) continue;
          if (await exhausted()) return await finish('budget_stopped');
          if (candidates >= 20) {
            return await finish('scanning', {
              ...cursor,
              resumeAt: { issueId: issue.id, commentId: comment.id },
            });
          }
          candidates++;
          const earlier = issue.comments
            .filter((c) => c.id !== comment.id && Date.parse(c.created) <= created)
            .map((c) => c.authorAccountId)
            .filter((id): id is string => Boolean(id));
          const result = await capture.processCapturedSignal({
            product: 'jira',
            projectId: issue.projectKey,
            issueId: issue.id,
            sourceRef: `jira:comment:${issue.id}:${comment.id}`,
            signalKind: stage1.kind ?? 'thanks',
            origin: 'backfill',
            rawText: comment.bodyText,
            actorAccountId: comment.authorAccountId,
            mentionedAccountIds: comment.mentionedAccountIds,
            earlierCommenterIds: earlier,
            isInternalJsm: comment.isInternalJsm,
            occurredAt: comment.updated,
            issueSummary: issue.summary,
            componentIds: issue.componentIds,
            componentNames: issue.componentNames,
          });
          if (result.closeCallId && !result.merged) suggestionsCreated++;
        }
        if (resume) throw new Error(failure);
        processedIssues++;
      }
      if (resume || (page.nextPageToken && cursor.nextPageToken === page.nextPageToken))
        throw new Error(failure);
      if (!page.nextPageToken) completed++;
      if (completed >= total) return await finish('done');
      return await finish('scanning', {
        ...cursor,
        projectIndex: completed,
        resumeAt: undefined,
        nextPageToken: page.nextPageToken,
      });
    } catch {
      return finish('failed');
    }
  }

  async function getJob(jobId: string) {
    const row = await db.queryOne<Record<string, unknown>>('SELECT * FROM jobs WHERE id = ?', [
      jobId,
    ]);
    if (!row) return null;
    return {
      id: String(row['id']),
      kind: String(row['kind']),
      status: String(row['status']),
      progress: parseJsonCol(row['progress'], {}),
      error: row['error'] ? String(row['error']) : null,
      createdAt: toIsoUtc(row['created_at']),
      updatedAt: toIsoUtc(row['updated_at']),
      finishedAt: toIsoUtcNullable(row['finished_at']),
    };
  }

  /**
   * Cross-team aggregate view (section 3.13 & 13.2):
   * - Excludes ALL demo records (`is_demo = FALSE`)
   * - Requires at least `crossTeam.minGroupSize` non-demo close calls
   * - NEVER names people
   */
  async function getCrossTeamView() {
    const settings = await getScopedSettings(db, 'site');
    const cutoff = nowUtcSql(new Date(Date.now() - settings.mapWindowDays * 24 * 60 * 60 * 1000));

    const totalRow = await db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM close_calls
       WHERE status = 'confirmed' AND impact_class <> 'minor' AND is_demo = FALSE AND occurred_at >= ?`,
      [cutoff],
    );
    const total = Number(totalRow?.cnt ?? 0);

    if (!canShowCrossTeamAggregate(total, settings.crossTeamMinGroupSize)) {
      return {
        enoughData: false,
        minGroupSize: settings.crossTeamMinGroupSize,
        totalRecordedCloseCalls: null,
        byFaultVector: [],
        bySaveLayer: [],
        notice: `Cross-team view requires at least ${settings.crossTeamMinGroupSize} non-demo confirmed close calls.`,
      };
    }

    const byFv = await db.queryRows<{ name: string; cnt: number }>(
      `SELECT COALESCE(fv.name, 'Other') AS name, COUNT(*) AS cnt
       FROM close_calls cc
       LEFT JOIN fault_vectors fv ON fv.id = cc.fault_vector_id AND fv.project_id = ''
       WHERE cc.status = 'confirmed' AND cc.impact_class <> 'minor' AND cc.is_demo = FALSE AND cc.occurred_at >= ?
       GROUP BY fv.name
       ORDER BY cnt DESC`,
      [cutoff],
    );

    const byLayer = await db.queryRows<{ name: string; cnt: number }>(
      `SELECT COALESCE(l.name, 'Unknown') AS name, COUNT(*) AS cnt
       FROM close_calls cc
       LEFT JOIN layers l ON l.id = cc.save_layer_id AND l.project_id = ''
       WHERE cc.status = 'confirmed' AND cc.impact_class <> 'minor' AND cc.is_demo = FALSE AND cc.occurred_at >= ?
       GROUP BY l.name
       ORDER BY cnt DESC`,
      [cutoff],
    );

    return {
      enoughData: true,
      minGroupSize: settings.crossTeamMinGroupSize,
      totalRecordedCloseCalls: total,
      byFaultVector: byFv
        .filter((r) => Number(r.cnt) >= settings.crossTeamMinGroupSize)
        .map((r) => ({ name: r.name, count: Number(r.cnt) })),
      bySaveLayer: byLayer
        .filter((r) => Number(r.cnt) >= settings.crossTeamMinGroupSize)
        .map((r) => ({ name: r.name, count: Number(r.cnt) })),
      notice: `Only groups of ${settings.crossTeamMinGroupSize} or more are shown. Demo records and names are excluded.`,
    };
  }

  async function getLlmUsageSummary() {
    const settings = await getScopedSettings(db, 'site');
    const today = await getTodayLlmUsage(db);
    const modelEnabled = llm.isEnabled ? llm.isEnabled() : false;
    return {
      today,
      caps: {
        small: settings.llmDailyCallsSmall,
        large: settings.llmDailyCallsLarge,
      },
      budgetExhausted:
        modelEnabled &&
        (today.small.calls >= settings.llmDailyCallsSmall ||
          today.large.calls >= settings.llmDailyCallsLarge),
    };
  }

  return {
    startBackfill,
    runBackfillBatch,
    getJob,
    getCrossTeamView,
    getLlmUsageSummary,
  };
}
