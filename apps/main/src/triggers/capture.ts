import { ulid } from 'ulid';
import { runStage1Rules } from '@close-call/core';
import { nowUtcSql, type DbClient } from '../platform/db';
import { ensureMigrated, extractInstallationScope } from '../platform/migrations';
import type { JobManager } from '../platform/jobs';
import { extractTextAndMentionsFromAdf, type ProductApiClient } from '../platform/jiraClient';
import { createCaptureService, sha256Hex } from '../services/captureService';
import { createStrategyService } from '../services/strategyService';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';

export interface TriggerDeps {
  db: DbClient;
  jobs: JobManager;
  llm: LlmRunner;
  permissions: PermissionGate;
  productApi: ProductApiClient;
}

export function createTriggerHandlers(deps: TriggerDeps) {
  const { db, jobs, productApi } = deps;
  const capture = createCaptureService({
    db: deps.db,
    llm: deps.llm,
    permissions: deps.permissions,
    productApi: deps.productApi,
  });

  async function onLifecycle(
    event?: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): Promise<{ migrated: string[] }> {
    const migrated = await ensureMigrated(db, {
      force: true,
      installationScope: extractInstallationScope(context, event),
    });
    return { migrated };
  }

  /**
   * Jira comment trigger (avi:jira:commented:issue).
   * Fires on create and update; dedupes on commentId + updated timestamp.
   * Skips self-generated events immediately.
   */
  async function onJiraComment(
    event: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): Promise<{ enqueued: boolean }> {
    if (event['selfGenerated'] === true) return { enqueued: false };
    await ensureMigrated(db, { installationScope: extractInstallationScope(context, event) });

    const comment = (event['comment'] ?? {}) as Record<string, unknown>;
    const issue = (event['issue'] ?? {}) as Record<string, unknown>;
    const issueId = String(issue['id'] ?? '');
    const commentId = String(comment['id'] ?? '');
    if (!issueId || !commentId) return { enqueued: false };

    const updated = String(comment['updated'] ?? comment['created'] ?? new Date().toISOString());
    const extracted = extractTextAndMentionsFromAdf(comment['body']);
    const stage1 = runStage1Rules(extracted.text);
    if (!stage1.candidate) {
      return { enqueued: false };
    }

    const dedupeRef = `jira:comment:${issueId}:${commentId}`;
    const updatedHash = sha256Hex(`${dedupeRef}:${updated}`);
    const alreadySeen = await db.queryOne<{ id: string }>(
      'SELECT id FROM signals WHERE source_ref = ? AND content_hash = ?',
      [dedupeRef, updatedHash],
    );
    if (alreadySeen) return { enqueued: false };

    const fields = (issue['fields'] ?? {}) as Record<string, unknown>;
    const project = (fields['project'] ?? {}) as Record<string, unknown>;
    const projectId = String(project['key'] ?? project['id'] ?? '');

    await jobs.enqueue('cc-capture', {
      product: 'jira',
      issueId,
      commentId,
      projectId,
      updated,
      signalKind: stage1.kind ?? 'thanks',
      origin: 'explicit',
    });

    return { enqueued: true };
  }

  /**
   * Jira issue trigger (avi:jira:created:issue, avi:jira:updated:issue).
   * Captures:
   * - Bugs found before their fix version shipped (or in QA/staging) -> cc-capture
   * - Incidents / customer-reported bugs -> escapes table + enqueue cc-trace foreshadowing
   */
  async function onJiraIssue(
    event: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): Promise<{ action: string }> {
    if (event['selfGenerated'] === true) return { action: 'ignored_self' };
    await ensureMigrated(db, { installationScope: extractInstallationScope(context, event) });

    const issue = (event['issue'] ?? {}) as Record<string, unknown>;
    const issueId = String(issue['id'] ?? '');
    const issueKey = String(issue['key'] ?? issueId);
    const fields = (issue['fields'] ?? {}) as Record<string, unknown>;
    const project = (fields['project'] ?? {}) as Record<string, unknown>;
    const projectId = String(project['key'] ?? project['id'] ?? '');
    if (!issueId || !projectId) return { action: 'ignored_missing_ids' };

    const issueType = String((fields['issuetype'] as Record<string, unknown> | undefined)?.['name'] ?? '').toLowerCase();
    const labels = Array.isArray(fields['labels']) ? fields['labels'].map((l) => String(l).toLowerCase()) : [];
    const envText = extractTextAndMentionsFromAdf(fields['environment']).text.toLowerCase();
    const fixVersions = Array.isArray(fields['fixVersions'])
      ? (fields['fixVersions'] as Array<Record<string, unknown>>)
      : [];

    const isIncident =
      issueType.includes('incident') || labels.includes('incident') || labels.includes('outage');
    const isCustomerBug =
      issueType.includes('bug') &&
      (labels.includes('customer') || labels.includes('customer-bug') || labels.includes('production'));

    if (isIncident || isCustomerBug) {
      const escapeKind = isIncident ? 'incident' : 'customer_bug';
      const sourceRef = `jira:issue:${issueId}`;
      await db.execute(
        `INSERT IGNORE INTO escapes (id, project_id, area_id, fault_vector_id, source_ref, kind, occurred_at, created_at)
         VALUES (?, ?, NULL, NULL, ?, ?, ?, ?)`,
        [ulid(), projectId, sourceRef, escapeKind, nowUtcSql(), nowUtcSql()],
      );

      if (isIncident) {
        await jobs.enqueue('cc-trace', {
          incidentRef: sourceRef,
          issueId,
          issueKey,
          projectId,
        });
      }
      return { action: `recorded_${escapeKind}` };
    }

    // Bug found before its fix version shipped, or caught in QA / staging
    const hasUnreleasedFixVersion = fixVersions.some((v) => v['released'] === false);
    const foundPreProd = /\b(?:qa|staging|canary|preprod)\b/.test(envText) || labels.some((l) => l === 'qa' || l === 'staging');

    if (issueType.includes('bug') && (hasUnreleasedFixVersion || foundPreProd)) {
      await jobs.enqueue('cc-capture', {
        product: 'jira',
        issueId,
        projectId,
        signalKind: 'bug_before_release',
        origin: 'explicit',
        updated: String(fields['updated'] ?? new Date().toISOString()),
      });
      return { action: 'enqueued_bug_before_release' };
    }

    return { action: 'noop' };
  }

  /**
   * Confluence comment trigger (M1 thanks & prefix; M8 adds inline design-review resolution).
   */
  async function onConfluenceComment(
    event: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): Promise<{ enqueued: boolean }> {
    if (event['selfGenerated'] === true) return { enqueued: false };
    await ensureMigrated(db, { installationScope: extractInstallationScope(context, event) });

    const comment = (event['comment'] ?? {}) as Record<string, unknown>;
    const commentId = String(comment['id'] ?? '');
    if (!commentId) return { enqueued: false };

    const isInline = comment['location'] === 'inline';
    const fetched = await productApi.getConfluenceCommentAsApp(commentId, isInline);
    if (!fetched) return { enqueued: false };

    const stage1 = runStage1Rules(fetched.bodyText);
    if (stage1.candidate) {
      await jobs.enqueue('cc-capture', {
        product: 'confluence',
        commentId,
        pageId: fetched.pageId,
        isInline,
        signalKind: stage1.kind ?? 'thanks',
        origin: 'explicit',
        updated: fetched.updatedAt,
      });
      return { enqueued: true };
    }

    // M8 silent design-review save: inline comment resolved after a page edit
    if (isInline && fetched.resolutionStatus === 'resolved' && stage1.riskyTokens.length > 0) {
      await jobs.enqueue('cc-capture', {
        product: 'confluence',
        commentId,
        pageId: fetched.pageId,
        isInline: true,
        signalKind: 'silent_design',
        origin: 'silent',
        updated: fetched.updatedAt,
      });
      return { enqueued: true };
    }

    return { enqueued: false };
  }

  /**
   * cc-capture async consumer (up to 900s):
   * Fetches source text as app, classifies, merges, attributes, extracts clues, infers area, discards text.
   */
  async function ccCaptureConsumer(
    event: { body?: Record<string, unknown> },
    context?: Record<string, unknown>,
  ): Promise<{
    closeCallId: string | null;
  }> {
    await ensureMigrated(db, {
      installationScope: extractInstallationScope(context, event as Record<string, unknown>),
    });
    const body = event.body ?? {};
    const product = String(body['product'] ?? 'jira') as 'jira' | 'confluence' | 'bitbucket';

    if (product === 'jira') {
      const issueId = String(body['issueId'] ?? '');
      const commentId = body['commentId'] ? String(body['commentId']) : null;
      const issue = await productApi.getJiraIssueAsApp(issueId);
      if (!issue) return { closeCallId: null };

      if (commentId) {
        const comment = await productApi.getJiraCommentAsApp(issueId, commentId);
        if (!comment) return { closeCallId: null };

        const earlierCommenters = issue.comments
          .filter((c) => c.id !== commentId && c.created <= comment.created)
          .map((c) => c.authorAccountId)
          .filter((v): v is string => Boolean(v));

        const res = await capture.processCapturedSignal({
          product: 'jira',
          projectId: issue.projectKey || issue.projectId || String(body['projectId'] ?? ''),
          issueId: issue.id,
          sourceRef: `jira:comment:${issue.id}:${commentId}`,
          signalKind: (body['signalKind'] as 'thanks' | 'prefix') ?? 'thanks',
          origin: (body['origin'] as 'explicit' | 'backfill') ?? 'explicit',
          rawText: comment.bodyText,
          actorAccountId: comment.authorAccountId,
          mentionedAccountIds: comment.mentionedAccountIds,
          earlierCommenterIds: earlierCommenters,
          isInternalJsm: comment.isInternalJsm,
          occurredAt: comment.updated,
          issueSummary: issue.summary,
          componentIds: issue.componentIds,
          componentNames: issue.componentNames,
        });
        return { closeCallId: res.closeCallId };
      }

      // Structured bug_before_release or hotfix
      const res = await capture.processCapturedSignal({
        product: 'jira',
        projectId: issue.projectKey || issue.projectId || String(body['projectId'] ?? ''),
        issueId: issue.id,
        sourceRef: `jira:issue:${issue.id}`,
        signalKind: (body['signalKind'] as 'bug_before_release' | 'hotfix') ?? 'bug_before_release',
        origin: 'explicit',
        rawText: `${issue.summary}\n${issue.descriptionText}`,
        actorAccountId: null,
        occurredAt: String(body['updated'] ?? new Date().toISOString()),
        issueSummary: issue.summary,
        componentIds: issue.componentIds,
        componentNames: issue.componentNames,
      });
      return { closeCallId: res.closeCallId };
    }

    if (product === 'confluence') {
      const commentId = String(body['commentId'] ?? '');
      const isInline = Boolean(body['isInline']);
      const fetched = await productApi.getConfluenceCommentAsApp(commentId, isInline);
      if (!fetched) return { closeCallId: null };

      let parentAuthor: string | null = null;
      if (fetched.parentCommentId) {
        const parent = await productApi.getConfluenceCommentAsApp(fetched.parentCommentId, isInline);
        parentAuthor = parent?.authorAccountId ?? null;
      }

      const res = await capture.processCapturedSignal({
        product: 'confluence',
        projectId: String(body['projectId'] ?? 'confluence'),
        issueId: null,
        sourceRef: `confluence:comment:${commentId}`,
        pageId: fetched.pageId,
        signalKind: (body['signalKind'] as 'thanks' | 'prefix' | 'silent_design') ?? 'thanks',
        origin: (body['origin'] as 'explicit' | 'silent') ?? 'explicit',
        rawText: fetched.bodyText,
        actorAccountId: fetched.authorAccountId,
        parentCommentAuthorId: parentAuthor,
        occurredAt: fetched.updatedAt,
      });
      return { closeCallId: res.closeCallId };
    }

    return { closeCallId: null };
  }

  /**
   * Daily scheduled trigger:
   * 1. Hotfix detection (fix shipped within 48 hours of a prior release)
   * 2. Cleanup: bridge_nonces > 1 day, expired graph_cache, expired fire_drills
   * 3. Enqueue cc-maintenance to recompute clue_stats
   */
  async function ccDailyScheduled(
    event?: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): Promise<{ cleaned: boolean; hotfixesChecked: number }> {
    await ensureMigrated(db, { installationScope: extractInstallationScope(context, event) });
    const nowMs = Date.now();
    const oneDayAgo = nowUtcSql(new Date(nowMs - 24 * 60 * 60 * 1000));
    const nowSql = nowUtcSql(new Date(nowMs));

    await db.execute('DELETE FROM bridge_nonces WHERE seen_at < ?', [oneDayAgo]);
    await db.execute('DELETE FROM graph_cache WHERE expires_at < ?', [nowSql]);
    await db.execute(
      "UPDATE fire_drills SET status = 'expired' WHERE status = 'issued' AND expires_at < ?",
      [nowSql],
    );

    // Hotfix detection across known projects
    const projectRows = await db.queryRows<{ project_id: string }>(
      "SELECT DISTINCT project_id FROM areas WHERE project_id <> ''",
    );
    let hotfixesChecked = 0;
    for (const row of projectRows) {
      const versions = await productApi.listProjectVersionsAsApp(row.project_id);
      const released = versions
        .filter((v) => v.released && v.releaseDate)
        .sort((a, b) => Date.parse(a.releaseDate!) - Date.parse(b.releaseDate!));

      for (let i = 1; i < released.length; i += 1) {
        const prev = released[i - 1]!;
        const curr = released[i]!;
        const diffHours =
          (Date.parse(curr.releaseDate!) - Date.parse(prev.releaseDate!)) / (1000 * 60 * 60);
        if (diffHours >= 0 && diffHours <= 48) {
          hotfixesChecked += 1;
          const issues = await productApi.searchJiraIssuesAsApp(
            `project = "${row.project_id}" AND fixVersion = "${curr.name}"`,
            10,
          );
          for (const iss of issues) {
            await jobs.enqueue('cc-capture', {
              product: 'jira',
              issueId: iss.id,
              projectId: iss.projectId || row.project_id,
              signalKind: 'hotfix',
              origin: 'explicit',
              updated: curr.releaseDate,
            });
          }
        }
      }
    }

    await jobs.enqueue('cc-maintenance', { task: 'recompute_clue_stats' });
    const strategy = createStrategyService({
      db: deps.db,
      permissions: deps.permissions,
      productApi: deps.productApi,
    });
    await strategy.recoverAbandonedJobs();
    return { cleaned: true, hotfixesChecked };
  }

  async function ccMaintenanceConsumer(
    event?: Record<string, unknown>,
    context?: Record<string, unknown>,
  ): Promise<{
    updatedClues: number;
    recovered: {
      recoveredJobs: number;
      recoveredRuleChecks: number;
      recoveredExposureChecks: number;
      recoveredReplays: number;
    };
  }> {
    await ensureMigrated(db, { installationScope: extractInstallationScope(context, event) });
    const rows = await db.queryRows<{ clue: string; doc_count: number }>(
      'SELECT LOWER(clue) AS clue, COUNT(DISTINCT source_ref) AS doc_count FROM code_clues GROUP BY LOWER(clue)',
    );
    const now = nowUtcSql();
    for (const row of rows) {
      await db.execute(
        `INSERT INTO clue_stats (clue, doc_count, updated_at)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE doc_count = VALUES(doc_count), updated_at = VALUES(updated_at)`,
        [row.clue, Number(row.doc_count), now],
      );
    }
    const strategy = createStrategyService({
      db: deps.db,
      permissions: deps.permissions,
      productApi: deps.productApi,
    });
    const recovered = await strategy.recoverAbandonedJobs();
    return { updatedClues: rows.length, recovered };
  }

  return {
    onLifecycle,
    onJiraComment,
    onJiraIssue,
    onConfluenceComment,
    ccCaptureConsumer,
    ccDailyScheduled,
    ccMaintenanceConsumer,
  };
}
