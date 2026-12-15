import crypto from 'node:crypto';
import { webTrigger } from '@forge/api';
import { kvs } from '@forge/kvs';
import { publishGlobal, signRealtimeToken } from '@forge/realtime';
import { ulid } from 'ulid';
import {
  BridgeEnvelopeSchema,
  type BridgeEnvelope,
} from '@close-call/contracts';
import {
  evaluateSilentDiffCandidate,
  hasNoGraphData,
  interpretReplayResults,
  runStage1Rules,
  verifyBridgeRequest,
} from '@close-call/core';
import {
  nowUtcSql,
  parseJsonCol,
  type DbClient,
} from '../platform/db';
import { recordAudit } from '../platform/audit';
import { getScopedSettings } from '../platform/settingsStore';
import { createEvidenceService } from './evidenceService';
import { createCaptureService } from './captureService';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';

export const BRIDGE_SECRET_KVS_KEY = 'bridge.secret';
export const GUARDRAIL_WATCHED_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.coderabbit.yaml',
  '.rovodev/.review-agent.md',
];

const CI_CONFIG_PATTERNS = [
  /bitbucket-pipelines\.ya?ml$/i,
  /pytest\.ini$/i,
  /pyproject\.toml$/i,
  /setup\.cfg$/i,
  /jest\.config\./i,
  /vitest\.config\./i,
  /package\.json$/i,
];

export interface SecretStore {
  getSecret(key: string): Promise<string | undefined>;
  setSecret(key: string, value: string): Promise<void>;
  getWebTriggerUrl(moduleKey: string): Promise<string | null>;
}

export const forgeSecretStore: SecretStore = {
  async getSecret(key) {
    return kvs.getSecret<string>(key);
  },
  async setSecret(key, value) {
    await kvs.setSecret(key, value);
  },
  async getWebTriggerUrl(moduleKey) {
    try {
      return await webTrigger.getUrl(moduleKey);
    } catch {
      return null;
    }
  },
};

export interface BridgeServiceDeps {
  db: DbClient;
  llm: LlmRunner;
  permissions: PermissionGate;
  productApi: ProductApiClient;
  secrets?: SecretStore;
}

export function createBridgeService(deps: BridgeServiceDeps) {
  const { db, llm, permissions, productApi } = deps;
  const secrets = deps.secrets ?? forgeSecretStore;
  const evidence = createEvidenceService(db);
  const capture = createCaptureService({ db, llm, permissions, productApi });

  async function publishSafeguardRealtimeUpdate(params: {
    holeId: string;
    safeguardId: string;
    status: string;
  }): Promise<void> {
    try {
      const row = await db.queryOne<{ project_id: string }>(
        'SELECT cc.project_id FROM holes h JOIN close_calls cc ON cc.id = h.close_call_id WHERE h.id = ?',
        [params.holeId],
      );
      if (!row?.project_id) return;
      const channel = `cc-project-${row.project_id}`;
      const signed = await signRealtimeToken(channel, { projectId: row.project_id }, ['publish']);
      await publishGlobal(
        channel,
        {
          kind: 'safeguard_status',
          projectId: row.project_id,
          holeId: params.holeId,
          safeguardId: params.safeguardId,
          status: params.status,
          updatedAt: new Date().toISOString(),
        },
        signed.token ? { token: String(signed.token) } : undefined,
      );
    } catch {
      // Non-fatal in local tests or when Realtime is unavailable; clients still refresh authoritatively.
    }
  }

  async function getBridgeConfig(): Promise<{
    webTriggerUrl: string | null;
    secretConfigured: boolean;
  }> {
    const url = await secrets.getWebTriggerUrl('cc-bridge');
    const sec = await secrets.getSecret(BRIDGE_SECRET_KVS_KEY);
    return {
      webTriggerUrl: url,
      secretConfigured: Boolean(sec),
    };
  }

  /**
   * Rotates bridge secret in Forge secret storage; returns the plaintext secret ONCE.
   */
  async function rotateBridgeSecret(actorAccountId: string): Promise<{
    webTriggerUrl: string | null;
    secret: string;
    note: string;
  }> {
    const newSecret = crypto.randomBytes(32).toString('base64url');
    await secrets.setSecret(BRIDGE_SECRET_KVS_KEY, newSecret);
    await db.execute(
      `INSERT INTO settings (scope_key, key_name, value, updated_by, updated_at)
       VALUES ('site', 'bridge.secretRef', '"kvs:secret:bridge.secret"', ?, ?)
       ON DUPLICATE KEY UPDATE updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
      [actorAccountId, nowUtcSql()],
    );
    await recordAudit(db, {
      actorAccountId,
      action: 'bridge.rotate_secret',
      entity: 'bridge',
      entityId: 'cc-bridge',
    });
    const url = await secrets.getWebTriggerUrl('cc-bridge');
    return {
      webTriggerUrl: url,
      secret: newSecret,
      note: 'Copy this secret now. It is stored in Forge secret storage and will not be shown again.',
    };
  }

  async function handleVerifiedMessage(msg: BridgeEnvelope): Promise<Record<string, unknown>> {
    const now = nowUtcSql();

    switch (msg.type) {
      case 'signal.pr_comment': {
        const p = msg.payload;
        const stage1 = runStage1Rules(p.text);
        const repoRef = `${p.workspace}/${p.repo}`;
        const sourceRef = `bitbucket:pr-comment:${repoRef}/${p.prId}/${p.commentId}`;

        // Explicit thanks / prefix
        if (stage1.candidate) {
          const res = await capture.processCapturedSignal({
            product: 'bitbucket',
            projectId: p.linkedIssueKey?.split('-')[0] ?? p.repo,
            issueId: p.linkedIssueKey ?? null,
            prRef: `${repoRef}/${p.prId}`,
            sourceRef,
            signalKind: stage1.kind ?? 'thanks',
            origin: 'explicit',
            rawText: p.text,
            actorAccountId: p.author,
            occurredAt: p.createdAt,
          });
          return { accepted: true, closeCallId: res.closeCallId };
        }

        // M8 Silent review-induced change: resolved inline comment + risky diff hunk <= 8 KB
        if (p.resolved && p.diffHunk) {
          const silentEval = evaluateSilentDiffCandidate(p.diffHunk);
          if (silentEval.candidate) {
            const res = await capture.processCapturedSignal({
              product: 'bitbucket',
              projectId: p.linkedIssueKey?.split('-')[0] ?? p.repo,
              issueId: p.linkedIssueKey ?? null,
              prRef: `${repoRef}/${p.prId}`,
              sourceRef: `${sourceRef}:silent`,
              signalKind: 'silent_review',
              origin: 'silent',
              rawText: `${p.text}\nFile: ${p.inlineFile ?? ''}\nTokens: ${silentEval.riskyTokens.join(', ')}`,
              actorAccountId: p.author,
              occurredAt: p.createdAt,
            });
            return { accepted: true, silentSuggestionId: res.closeCallId };
          }
        }

        return { accepted: true, ignored: true };
      }

      case 'signal.reviewer_status': {
        const p = msg.payload;
        if (p.status === 'changes_requested') {
          const repoRef = `${p.workspace}/${p.repo}`;
          await db.execute(
            `INSERT IGNORE INTO signals
             (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
             VALUES (?, NULL, 'silent_review', 'bitbucket', ?, ?, ?, ?, ?, ?)`,
            [
              ulid(),
              `bitbucket:reviewer:${repoRef}/${p.prId}/${p.reviewer}`,
              crypto.createHash('sha256').update(`${p.prId}:${p.reviewer}:${p.at}`).digest('hex'),
              p.reviewer,
              nowUtcSql(new Date(p.at)),
              JSON.stringify({ prRef: `${repoRef}/${p.prId}`, status: p.status }),
              now,
            ],
          );
        }
        return { accepted: true };
      }

      case 'signal.revert': {
        const p = msg.payload;
        const repoRef = `${p.workspace}/${p.repo}`;
        const res = await capture.processCapturedSignal({
          product: 'bitbucket',
          projectId: p.linkedIssueKey?.split('-')[0] ?? p.repo,
          issueId: p.linkedIssueKey ?? null,
          prRef: `${repoRef}/${p.prId}`,
          sourceRef: `bitbucket:revert:${repoRef}/${p.prId}`,
          signalKind: 'revert',
          origin: 'explicit',
          rawText: `Revert pull request ${p.prId} reverting commit ${p.revertedCommit}`,
          actorAccountId: null,
          revertedCommit: p.revertedCommit,
          occurredAt: p.at,
        });
        return { accepted: true, closeCallId: res.closeCallId };
      }

      case 'signal.build_status': {
        const p = msg.payload;
        // M8 Silent CI save: red CI run followed by a risky fix commit on a PR
        if (p.prId && p.state === 'SUCCESSFUL' && p.diffHunk) {
          const priorFail = await db.queryOne<{ id: string }>(
            `SELECT id FROM signals
             WHERE kind = 'silent_ci' AND product = 'bitbucket' AND source_ref LIKE ?
             ORDER BY occurred_at DESC LIMIT 1`,
            [`bitbucket:build:${p.repo}:${p.prId}:FAILED%`],
          );
          if (priorFail) {
            const silentEval = evaluateSilentDiffCandidate(p.diffHunk);
            if (silentEval.candidate) {
              const res = await capture.processCapturedSignal({
                product: 'bitbucket',
                projectId: p.repo.split('/').pop() ?? p.repo,
                issueId: null,
                prRef: `${p.repo}/${p.prId}`,
                sourceRef: `bitbucket:build-fix:${p.repo}:${p.commit}`,
                signalKind: 'silent_ci',
                origin: 'silent',
                rawText: `CI build recovered after failure touching risky code: ${silentEval.riskyTokens.join(', ')}`,
                actorAccountId: null,
                recentFailedBuild: true,
                occurredAt: new Date().toISOString(),
              });
              return { accepted: true, silentCiSuggestionId: res.closeCallId };
            }
          }
        }
        if (p.prId && p.state === 'FAILED') {
          await db.execute(
            `INSERT IGNORE INTO signals
             (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
             VALUES (?, NULL, 'silent_ci', 'bitbucket', ?, ?, NULL, ?, '{}', ?)`,
            [
              ulid(),
              `bitbucket:build:${p.repo}:${p.prId}:FAILED:${p.commit}`,
              crypto.createHash('sha256').update(`${p.repo}:${p.commit}:FAILED`).digest('hex'),
              now,
              now,
            ],
          );
        }
        if (!p.prId && (p.state === 'SUCCESSFUL' || p.state === 'FAILED' || p.state === 'STOPPED')) {
          const pipeKey = p.pipelineUuid?.trim() || '';
          const srcRef = pipeKey
            ? `bitbucket:build-status:${p.repo}:${p.commit}:${pipeKey}`
            : `bitbucket:build-status:${p.repo}:${p.commit}`;
          await db.execute(
            `INSERT IGNORE INTO signals
             (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
             VALUES (?, NULL, 'build_status', 'bitbucket', ?, ?, NULL, ?, ?, ?)`,
            [
              ulid(),
              srcRef.slice(0, 255),
              crypto
                .createHash('sha256')
                .update(`${p.repo}:${p.branch}:${p.commit}:${pipeKey}:${p.state}`)
                .digest('hex'),
              now,
              JSON.stringify({
                repo: p.repo,
                branch: p.branch,
                commit: p.commit,
                pipelineUuid: pipeKey || null,
                state: p.state,
                isConfiguredMainBranch: p.isConfiguredMainBranch ?? null,
                isReplayPipeline: p.isReplayPipeline ?? null,
              }),
              now,
            ],
          );
        }
        return { accepted: true };
      }

      case 'signal.deployment': {
        const p = msg.payload;
        // M8 Optional staging fast-follow: another deploy to staging within 2 hours of a prior staging deploy
        const isStaging = /stag|canary|preprod/i.test(p.environmentType) || /stag|canary/i.test(p.environmentName);
        if (isStaging && p.state === 'COMPLETED') {
          const twoHoursAgo = nowUtcSql(new Date(Date.parse(p.at) - 2 * 60 * 60 * 1000));
          const prior = await db.queryOne<{ id: string; details: unknown }>(
            `SELECT id, details FROM signals
             WHERE kind = 'silent_staging' AND product = 'bitbucket' AND source_ref LIKE ? AND occurred_at >= ?
             ORDER BY occurred_at DESC LIMIT 1`,
            [`bitbucket:deploy:${p.repo}:${p.environmentName}:%`, twoHoursAgo],
          );
          await db.execute(
            `INSERT IGNORE INTO signals
             (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
             VALUES (?, NULL, 'silent_staging', 'bitbucket', ?, ?, NULL, ?, ?, ?)`,
            [
              ulid(),
              `bitbucket:deploy:${p.repo}:${p.environmentName}:${p.commit}`,
              crypto.createHash('sha256').update(`${p.repo}:${p.commit}:${p.at}`).digest('hex'),
              nowUtcSql(new Date(p.at)),
              JSON.stringify({ commit: p.commit, env: p.environmentName }),
              now,
            ],
          );
          if (prior) {
            const priorDetails = parseJsonCol<{ commit?: string }>(prior.details, {});
            if (priorDetails.commit && priorDetails.commit !== p.commit) {
              const res = await capture.processCapturedSignal({
                product: 'bitbucket',
                projectId: p.repo.split('/').pop() ?? p.repo,
                issueId: null,
                sourceRef: `bitbucket:staging-fast-follow:${p.repo}:${p.commit}`,
                signalKind: 'silent_staging',
                origin: 'silent',
                rawText: `Staging fast-follow deployment within 2 hours on ${p.environmentName} (replaced ${priorDetails.commit} with ${p.commit})`,
                actorAccountId: null,
                occurredAt: p.at,
              });
              return { accepted: true, stagingSuggestionId: res.closeCallId };
            }
          }
        }
        return { accepted: true };
      }

      case 'lookup.safeguards': {
        const rows = await db.queryRows<{ id: string; identifier: string }>(
          "SELECT id, identifier FROM safeguards WHERE repo_ref = ? AND kind = 'test'",
          [msg.payload.repo],
        );
        return {
          repo: msg.payload.repo,
          tests: rows.map((r) => ({ safeguardId: r.id, identifier: r.identifier })),
        };
      }

      case 'report.test_report': {
        const p = msg.payload;
        const watched = await db.queryRows<{ id: string; hole_id: string; identifier: string }>(
          "SELECT id, hole_id, identifier FROM safeguards WHERE repo_ref = ? AND kind = 'test'",
          [p.repo],
        );

        const caseById = new Map(p.cases.map((c) => [c.id, c.status]));
        if (p.cases.length > p.totalCases || caseById.size !== p.cases.length) {
          return { accepted: false, error: 'Inconsistent or ambiguous test report.' };
        }
        const present: string[] = [];
        const missing: string[] = [];
        const failed: string[] = [];

        for (const sg of watched) {
          const st = caseById.get(sg.identifier);
          if (!st) {
            missing.push(sg.identifier);
          } else {
            present.push(sg.identifier);
            if (st === 'failed' || st === 'error') {
              failed.push(sg.identifier);
            }
          }
        }

        // PR test failure -> Observed evidence traced to the EXACT safeguard test ID (section 3.6)
        if (p.isPullRequest) {
          for (const sg of watched) {
            if (caseById.get(sg.identifier) === 'failed') {
              await evidence.recordEvidence({
                holeId: sg.hole_id,
                safeguardId: sg.id,
                safeguardKind: 'test',
                label: 'observed',
                provenance: 'test_failure',
                ref: `bitbucket:pr:${p.repo}/${p.prId ?? p.commit}:${sg.identifier}`,
                recordedBy: null,
                humanConfirmed: true,
              });
            }
          }
          return { accepted: true, observedFailures: failed.length };
        }

        // Main-branch report -> deduplicate repeat pipeline delivery, record check & run state machine
        const alreadyChecked = await db.queryOne<{ id: string }>(
          'SELECT id FROM test_report_checks WHERE repo_ref = ? AND pipeline_uuid = ? LIMIT 1',
          [p.repo, p.pipelineUuid],
        );
        if (alreadyChecked) {
          return { accepted: true, duplicate: true, updates: [] };
        }

        const prevCheck = await db.queryOne<{ total_cases: number }>(
          'SELECT total_cases FROM test_report_checks WHERE repo_ref = ? ORDER BY checked_at DESC LIMIT 1',
          [p.repo],
        );
        const previousTotalCases = prevCheck ? Number(prevCheck.total_cases) : null;

        await db.execute(
          `INSERT INTO test_report_checks
           (id, repo_ref, branch, commit_sha, pipeline_uuid, total_cases, present, missing, failed, checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ulid(),
            p.repo,
            p.branch,
            p.commit,
            p.pipelineUuid,
            p.totalCases,
            JSON.stringify(present),
            JSON.stringify(missing),
            JSON.stringify(failed),
            now,
          ],
        );

        // Compute explicit ordinary-build status strictly from verified non-replay pipeline state
        // and complete test counts. Prevent STOPPED pipelines from falling through to passed, and
        // count skipped cases separately so a skipped test is never presented as a confirmed pass.
        const reportedFailedCount = p.cases.filter(
          (c) => c.status === 'failed' || c.status === 'error',
        ).length;
        const reportedSkippedCount = p.cases.filter((c) => c.status === 'skipped').length;
        const reportedPassedCount = p.cases.filter((c) => c.status === 'passed').length;
        const anyCaseFailed = reportedFailedCount > 0;
        const hasUnwatchedFailure = (p.unwatchedFailureCount ?? 0) > 0;
        const isCompleteReport = p.totalCases > 0 && p.cases.length === p.totalCases;

        const skippedCases =
          typeof p.skippedCases === 'number'
            ? Math.max(p.skippedCases, reportedSkippedCount)
            : isCompleteReport
              ? reportedSkippedCount
              : reportedSkippedCount > 0
                ? reportedSkippedCount
                : null;
        const passedCases =
          typeof p.passedCases === 'number'
            ? p.passedCases
            : isCompleteReport
              ? reportedPassedCount
              : null;

        const isReplayPipe = Boolean(
          await db.queryOne<{ id: string }>(
            'SELECT id FROM replays WHERE repo_ref = ? AND pipeline_uuid = ? LIMIT 1',
            [p.repo, p.pipelineUuid],
          ),
        );
        const isConfiguredMainBranch =
          typeof p.isConfiguredMainBranch === 'boolean'
            ? p.isConfiguredMainBranch
            : p.branch === 'main' || p.branch === 'master';

        let matchingSigState: 'SUCCESSFUL' | 'FAILED' | 'STOPPED' | null = null;
        if (!isReplayPipe) {
          const matchingBuildSig = await db.queryOne<{ details: unknown }>(
            `SELECT details FROM signals
             WHERE kind = 'build_status' AND product = 'bitbucket' AND source_ref = ?
             ORDER BY occurred_at DESC, id DESC LIMIT 1`,
            [`bitbucket:build-status:${p.repo}:${p.commit}:${p.pipelineUuid}`.slice(0, 255)],
          );
          const sigDetails = parseJsonCol<{
            state?: string;
            branch?: string;
            isReplayPipeline?: boolean | null;
          }>(matchingBuildSig?.details, {});
          if (
            sigDetails.isReplayPipeline !== true &&
            (!sigDetails.branch || sigDetails.branch === p.branch) &&
            (sigDetails.state === 'SUCCESSFUL' ||
              sigDetails.state === 'FAILED' ||
              sigDetails.state === 'STOPPED')
          ) {
            matchingSigState = sigDetails.state;
          }
        }

        const resolvedBuildState: 'SUCCESSFUL' | 'FAILED' | 'STOPPED' | null =
          p.buildState ?? matchingSigState ?? null;

        let ordinaryBuildPassed: boolean | null = null;
        if (resolvedBuildState === 'STOPPED') {
          // Stopped/cancelled pipelines never fall through to passed even if one case passed.
          ordinaryBuildPassed = null;
        } else if (
          anyCaseFailed ||
          hasUnwatchedFailure ||
          resolvedBuildState === 'FAILED' ||
          p.ordinaryBuildPassed === false
        ) {
          ordinaryBuildPassed = false;
        } else if (resolvedBuildState === 'SUCCESSFUL' || p.ordinaryBuildPassed === true) {
          ordinaryBuildPassed = true;
        } else if (
          isCompleteReport &&
          passedCases !== null &&
          passedCases === p.totalCases &&
          (skippedCases ?? 0) === 0
        ) {
          ordinaryBuildPassed = true;
        }

        if (!isReplayPipe && isConfiguredMainBranch) {
          await db.execute(
            `INSERT IGNORE INTO signals
             (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
             VALUES (?, NULL, 'ordinary_build', 'bitbucket', ?, ?, NULL, ?, ?, ?)`,
            [
              ulid(),
              `bitbucket:ordinary-build:${p.repo}:${p.commit}:${p.pipelineUuid}`.slice(0, 255),
              crypto
                .createHash('sha256')
                .update(
                  `${p.repo}:${p.branch}:${p.commit}:${p.pipelineUuid}:${String(resolvedBuildState)}:${String(ordinaryBuildPassed)}:${String(passedCases)}:${String(skippedCases)}`,
                )
                .digest('hex'),
              now,
              JSON.stringify({
                repo: p.repo,
                branch: p.branch,
                commit: p.commit,
                pipelineUuid: p.pipelineUuid,
                isConfiguredMainBranch: true,
                buildState: resolvedBuildState,
                ordinaryBuildPassed,
                totalCases: p.totalCases,
                passedCases,
                skippedCases,
                completeReport: isCompleteReport,
              }),
              now,
            ],
          );
        }

        const checkedAtIso = new Date().toISOString();
        const updates: Array<{ safeguardId: string; status: string }> = [];

        for (const sg of watched) {
          const ch = await db.queryOne<{ id: string }>(
            "SELECT id FROM challenges WHERE hole_id = ? AND status = 'active' LIMIT 1",
            [sg.hole_id],
          );
          const statusOfTest = caseById.get(sg.identifier);
          const trans = await evidence.applySafeguardTransition({
            safeguardId: sg.id,
            event: {
              type: 'test_report',
              checkedAt: checkedAtIso,
              totalCases: p.totalCases,
              previousTotalCases,
              present: statusOfTest !== undefined,
              passed: statusOfTest === 'passed',
              hasActiveChallenge: Boolean(ch),
            },
            selectionDiff: {
              expected: watched.map((w) => w.identifier),
              selected: present,
              missing,
            },
            actorAccountId: null,
            evidenceRef: `bitbucket:pipeline:${p.pipelineUuid}:${p.commit}`,
          });
          updates.push({ safeguardId: sg.id, status: trans.status });
          await publishSafeguardRealtimeUpdate({
            holeId: sg.hole_id,
            safeguardId: sg.id,
            status: trans.status,
          });
        }

        return { accepted: true, updates };
      }

      case 'lookup.pending_replays': {
        const rows = await db.queryRows<{
          id: string;
          challenge_id: string;
          commit_sha: string | null;
          pipeline_uuid: string | null;
          created_at: unknown;
        }>(
          `SELECT id, challenge_id, commit_sha, pipeline_uuid, created_at
           FROM replays
           WHERE repo_ref = ? AND result = 'queued' AND provenance = 'ci_confirmed'
           ORDER BY created_at DESC LIMIT 20`,
          [msg.payload.repo],
        );
        return {
          repo: msg.payload.repo,
          pendingReplays: rows.map((r) => ({
            runId: r.id,
            challengeId: r.challenge_id,
            commitSha: r.commit_sha,
            pipelineUuid: r.pipeline_uuid,
          })),
        };
      }

      case 'report.replay_started': {
        const p = msg.payload;
        const upd = await db.execute(
          `UPDATE replays
           SET pipeline_uuid = ?
           WHERE id = ? AND repo_ref = ? AND commit_sha = ? AND result = 'queued'`,
          [p.pipelineUuid, p.runId, p.repo, p.commit],
        );
        return { accepted: upd.affectedRows === 1, runId: p.runId, pipelineUuid: p.pipelineUuid };
      }

      case 'lookup.relevance': {
        const p = msg.payload;
        const settings = await getScopedSettings(db, 'site');
        const oneDayAgo = nowUtcSql(new Date(Date.now() - 24 * 60 * 60 * 1000));
        const todayRunsRow = await db.queryOne<{ cnt: number }>(
          'SELECT COUNT(*) AS cnt FROM replays WHERE repo_ref = ? AND created_at >= ?',
          [p.repo, oneDayAgo],
        );
        const usedToday = Number(todayRunsRow?.cnt ?? 0);
        if (usedToday >= settings.replayDailyCapPerRepo) {
          return {
            repo: p.repo,
            challengesToReplay: [],
            capped: true,
          };
        }

        const ciConfigChanged = p.changedPaths.some((fp) =>
          CI_CONFIG_PATTERNS.some((re) => re.test(fp)),
        );

        const challenges = await db.queryRows<Record<string, unknown>>(
          "SELECT * FROM challenges WHERE status = 'active'",
        );

        const toReplay: Array<{ challengeId: string; runId: string }> = [];
        for (const ch of challenges) {
          if (usedToday + toReplay.length >= settings.replayDailyCapPerRepo) break;
          const scope = parseJsonCol<{ repoRef?: string; paths?: string[] }>(ch['scope'], {});
          if (scope.repoRef !== p.repo) continue;

          const chId = String(ch['id']);
          const holeId = String(ch['hole_id']);
          const sgs = await db.queryRows<{ id: string; status: string }>(
            `SELECT sg.id, ss.status FROM safeguards sg
             LEFT JOIN safeguard_status ss ON ss.safeguard_id = sg.id
             WHERE sg.hole_id = ?`,
            [holeId],
          );
          const needsRecheck = sgs.some((s) => s.status === 'needs_recheck');
          const scopeHit = (scope.paths ?? []).some((sp) => {
            const prefix = sp.toLowerCase().replace(/\*+$/, '');
            return p.changedPaths.some((cp) => cp.toLowerCase().includes(prefix));
          });
          const testFileChanged = p.changedPaths.some((cp) => /test|spec|check/i.test(cp));

          if (ciConfigChanged || scopeHit || testFileChanged || needsRecheck) {
            const runId = ulid();
            await db.execute(
              `INSERT INTO replays
               (id, challenge_id, challenge_revision, path, repo_ref, commit_sha, pipeline_uuid,
                per_version, provenance, result, reason, created_at, finished_at)
               VALUES (?, ?, ?, 'normal', ?, ?, NULL, NULL, 'ci_confirmed', 'queued', NULL, ?, NULL)`,
              [runId, chId, Number(ch['revision']), p.repo, p.commit, now],
            );
            toReplay.push({ challengeId: chId, runId });
          }
        }

        return { repo: p.repo, challengesToReplay: toReplay, capped: false };
      }

      case 'report.replay_result': {
        const p = msg.payload;
        const replay = await db.queryOne<{
          id: string;
          challenge_id: string;
          challenge_revision: number;
          repo_ref: string;
          commit_sha: string;
          result: string;
          provenance: string;
          created_at: string;
        }>('SELECT * FROM replays WHERE id = ?', [p.runId]);
        if (!replay) {
          return { accepted: false, error: 'Unknown replay runId' };
        }

        const ch = await db.queryOne<Record<string, unknown>>(
          'SELECT * FROM challenges WHERE id = ?',
          [replay.challenge_id],
        );
        if (!ch) return { accepted: false, error: 'Challenge not found' };
        if (replay.result !== 'queued' || replay.provenance !== 'ci_confirmed' ||
            replay.repo_ref !== p.repo || replay.commit_sha !== p.commit ||
            ch['status'] !== 'active' || Number(ch['revision']) !== Number(replay.challenge_revision)) {
          return { accepted: false, error: 'Replay does not match an active queued run.' };
        }

        const holeId = String(ch['hole_id']);
        const versionSpecs = parseJsonCol(ch['versions'], []);
        const sgs = await db.queryRows<{ id: string; identifier: string }>(
          "SELECT id, identifier FROM safeguards WHERE hole_id = ? AND kind = 'test' AND repo_ref = ?",
          [holeId, p.repo],
        );

        const interp = interpretReplayResults({
          versionSpecs,
          expectedSafeguardTests: sgs.map((s) => s.identifier),
          steps: p.steps,
        });

        const finished = await db.execute(
          `UPDATE replays
           SET pipeline_uuid = ?, per_version = ?, result = ?, reason = ?, finished_at = ?
           WHERE id = ? AND result = 'queued'`,
          [
            p.pipelineUuid,
            JSON.stringify(p.steps),
            interp.result,
            interp.reason,
            now,
            replay.id,
          ],
        );
        if (!finished.affectedRows) return { accepted: false, error: 'Replay was already completed.' };

        // Out-of-order guard: an older replay arriving late (e.g. an older passing build)
        // must never overwrite a newer completed replay's safeguard status (such as protection_lost).
        const newerCompleted = await db.queryOne<{ id: string }>(
          `SELECT id FROM replays
           WHERE challenge_id = ? AND challenge_revision = ? AND repo_ref = ? AND path = 'normal'
             AND result IN ('pass', 'miss', 'inconclusive')
             AND (created_at > ? OR (created_at = ? AND id > ?))
           LIMIT 1`,
          [
            replay.challenge_id,
            Number(replay.challenge_revision),
            replay.repo_ref,
            replay.created_at,
            replay.created_at,
            replay.id,
          ],
        );
        if (newerCompleted) {
          await recordAudit(db, {
            actorAccountId: null,
            action: 'replay.stale_order_ignored',
            entity: 'replay',
            entityId: replay.id,
            details: {
              challengeId: replay.challenge_id,
              newerReplayId: newerCompleted.id,
              result: interp.result,
            },
          });
          return {
            accepted: true,
            result: interp.result,
            reason: interp.reason,
            staleOrder: true,
          };
        }

        const checkedAtIso = new Date().toISOString();
        for (const sg of sgs) {
          // A passing replay proves only the safeguards actually selected by the normal build.
          if (interp.normalOutcome === 'pass' && !interp.selectionDiff.selected.includes(sg.identifier)) continue;
          const trans = await evidence.applySafeguardTransition({
            safeguardId: sg.id,
            event: {
              type: 'replay',
              checkedAt: checkedAtIso,
              normalOutcome: interp.normalOutcome,
              directOutcome: interp.directOutcome,
              missReason: interp.normalOutcome === 'miss' ? interp.reason : null,
              inconclusiveReason: interp.result === 'inconclusive' ? interp.reason : null,
            },
            selectionDiff: interp.selectionDiff,
            actorAccountId: null,
            evidenceRef: `bitbucket:replay:${p.pipelineUuid}:${replay.id}`,
          });
          await publishSafeguardRealtimeUpdate({
            holeId,
            safeguardId: sg.id,
            status: trans.status,
          });
        }

        return {
          accepted: true,
          result: interp.result,
          reason: interp.reason,
        };
      }

      case 'lookup.pr_card': {
        // The web trigger has no Jira viewer. Only aggregate repository-linked
        // counts can cross this boundary, never issue details or safeguard IDs.
        const { repo, changedFiles } = msg.payload;
        const eligible = `FROM safeguards sg
          JOIN holes h ON h.id = sg.hole_id
          JOIN close_calls cc ON cc.id = h.close_call_id
          LEFT JOIN safeguard_status ss ON ss.safeguard_id = sg.id
          WHERE sg.repo_ref = ? AND cc.status = 'confirmed' AND cc.is_demo = FALSE
            AND cc.visible_to IS NULL AND NOT EXISTS (
              SELECT 1 FROM reports r WHERE r.close_call_id = cc.id AND r.confidential = TRUE
            )`;
        const counts = await db.queryOne<{ calls: number; holes: number; lost: number }>(
          `SELECT COUNT(DISTINCT cc.id) AS calls,
              COUNT(DISTINCT CASE WHEN h.patched_at IS NULL THEN h.id END) AS holes,
              COUNT(DISTINCT CASE WHEN ss.status = 'protection_lost' THEN sg.id END) AS lost
           ${eligible}`,
          [repo],
        );
        const challenges = await db.queryRows<{ scope: unknown }>(
          `SELECT scope FROM challenges WHERE status = 'active' AND hole_id IN
            (SELECT h.id ${eligible})`, [repo],
        );
        const matchingChallengeCount = challenges.filter((row) => {
          const scope = parseJsonCol<{ repoRef?: string; paths?: string[] }>(row.scope, {});
          return scope.repoRef === repo && scope.paths?.some((pattern) => {
            const prefix = pattern.replace(/\*+$/, '');
            return changedFiles.some((file) => file === prefix ||
              ((prefix.endsWith('/') || pattern.endsWith('*')) && file.startsWith(prefix)));
          });
        }).length;
        return {
          closeCallCount: Number(counts?.calls ?? 0),
          openHoleCount: Number(counts?.holes ?? 0),
          protectionLostCount: Number(counts?.lost ?? 0),
          matchingChallengeCount,
        };
      }

      case 'lookup.guardrail_files': {
        return {
          repo: msg.payload.repo,
          files: GUARDRAIL_WATCHED_FILES,
        };
      }

      case 'report.guardrail_files': {
        const p = msg.payload;
        const foundTags = new Set(GUARDRAIL_WATCHED_FILES.flatMap((file) => p.tagsByFile[file] ?? []));
        const approved = await db.queryRows<{ id: string; tag: string; hole_id: string }>(
          "SELECT id, tag, hole_id FROM guardrails WHERE status = 'approved'",
        );
        const checkedAtIso = new Date().toISOString();

        for (const gr of approved) {
          const bound = await db.queryOne<{ id: string; repo_ref: string | null }>(
            "SELECT id, repo_ref FROM safeguards WHERE hole_id = ? AND kind = 'rule' AND identifier = ?",
            [gr.hole_id, gr.tag],
          );
          if (!foundTags.has(gr.tag) && bound?.repo_ref !== p.repo) continue;
          if (bound?.repo_ref && bound.repo_ref !== p.repo) continue;
          const sgId = bound?.id ?? await evidence.registerSafeguard({
            holeId: gr.hole_id,
            kind: 'rule',
            identifier: gr.tag,
            repoRef: p.repo,
          });
          if (foundTags.has(gr.tag)) {
            if (bound && !bound.repo_ref) {
              const claimed = await db.execute(
                'UPDATE safeguards SET repo_ref = ? WHERE id = ? AND repo_ref IS NULL',
                [p.repo, sgId],
              );
              if (!claimed.affectedRows) continue;
            }
            await evidence.recordEvidence({
              holeId: gr.hole_id,
              safeguardId: sgId,
              safeguardKind: 'rule',
              label: 'patched',
              provenance: 'repo_file',
              ref: `bitbucket:commit:${p.repo}:${p.commit}:${gr.tag}`,
              recordedBy: null,
              humanConfirmed: true,
            });
            await db.execute(
              `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, last_checked_at, details)
               VALUES (?, 'protected', 'Approved guardrail tag present in repository review instructions', ?, ?, '{}')
               ON DUPLICATE KEY UPDATE status = 'protected', reason = VALUES(reason), last_pass_at = VALUES(last_pass_at), last_checked_at = VALUES(last_checked_at)`,
              [sgId, now, now],
            );
          } else {
            // If previously recorded in this repo and now missing -> needs_recheck
            const prev = await db.queryOne<{ id: string }>(
              "SELECT id FROM evidence WHERE safeguard_id = ? AND provenance = 'repo_file' LIMIT 1",
              [sgId],
            );
            if (prev) {
              await evidence.applySafeguardTransition({
                safeguardId: sgId,
                event: {
                  type: 'dependency_changed',
                  checkedAt: checkedAtIso,
                  reason: `Guardrail tag ${gr.tag} disappeared from repository instruction files`,
                },
                actorAccountId: null,
              });
            }
          }
        }

        return { accepted: true, foundCount: foundTags.size };
      }
    }
  }

  /**
   * Forge webtrigger entrypoint (`cc-bridge`).
   * Enforces HMAC, timestamp window, nonce store, 256 KB cap, Zod schema, and zero graph data in response.
   */
  async function handleWebTriggerRequest(req: {
    body?: string;
    headers?: Record<string, string | string[] | undefined>;
  }): Promise<{
    statusCode: number;
    headers: Record<string, string[]>;
    body: string;
  }> {
    const jsonHeaders = { 'content-type': ['application/json'] };
    const secret = await secrets.getSecret(BRIDGE_SECRET_KVS_KEY);
    if (!secret) {
      return {
        statusCode: 503,
        headers: jsonHeaders,
        body: JSON.stringify({ error: 'Bridge secret is not configured.' }),
      };
    }

    const bodyText = typeof req.body === 'string' ? req.body : '';
    const verified = await verifyBridgeRequest({
      bodyText,
      headers: req.headers ?? {},
      secret,
      hasSeenNonce: async (nonce) => {
        // Called only after authentication. A unique insert also handles concurrent deliveries.
        const claim = await db.execute(
          'INSERT IGNORE INTO bridge_nonces (nonce, seen_at) VALUES (?, ?)',
          [nonce, nowUtcSql()],
        );
        return claim.affectedRows !== 1;
      },
    });

    if (!verified.ok || !verified.nonce) {
      await recordAudit(db, {
        actorAccountId: null,
        action: 'bridge.rejected',
        entity: 'bridge',
        entityId: 'cc-bridge',
        details: { reason: verified.error ?? 'unauthorized' },
      });
      return {
        statusCode: 401,
        headers: jsonHeaders,
        body: JSON.stringify({ error: verified.error ?? 'Unauthorized bridge request.' }),
      };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyText);
    } catch {
      return {
        statusCode: 400,
        headers: jsonHeaders,
        body: JSON.stringify({ error: 'Invalid JSON body.' }),
      };
    }

    const parsed = BridgeEnvelopeSchema.safeParse(rawJson);
    if (!parsed.success) {
      return {
        statusCode: 400,
        headers: jsonHeaders,
        body: JSON.stringify({ error: 'Bridge message failed schema validation.' }),
      };
    }

    const responseObj = await handleVerifiedMessage(parsed.data);
    if (!hasNoGraphData(responseObj)) {
      return {
        statusCode: 500,
        headers: jsonHeaders,
        body: JSON.stringify({ error: 'Internal guard blocked non-ledger response.' }),
      };
    }

    return {
      statusCode: 200,
      headers: jsonHeaders,
      body: JSON.stringify(responseObj),
    };
  }

  return {
    getBridgeConfig,
    rotateBridgeSecret,
    handleWebTriggerRequest,
  };
}
