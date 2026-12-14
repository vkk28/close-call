import { requireDevelopment } from './viewerAccess';
import { describe, expect, it } from 'vitest';
import {
  containsNoBlameFields,
  hasNoGraphData,
  runBuiltInSampleExercise,
  signBridgeRequest,
} from '@close-call/core';
import { createTestDb } from '../test-utils/sqliteTestDb';
import { createCaptureService } from './captureService';
import { createMapService } from './mapService';
import { createActionService } from './actionService';
import { createBridgeService } from './bridgeService';
import { createDemoService } from './demoService';
import { createBackfillService } from './backfillService';
import { createTeamworkGraphClient } from '../platform/graph';
import { saveScopedSettings } from '../platform/settingsStore';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';
import type { JobManager } from '../platform/jobs';

function makeProductApi(): ProductApiClient {
  return {
    async getUserDisplayName(id) {
      return id;
    },
    async getJiraIssueAsApp() {
      return null;
    },
    async getJiraCommentAsApp() {
      return null;
    },
    async getConfluenceCommentAsApp() {
      return null;
    },
    async createWorkItemAsUser() {
      return { id: '5001', key: 'BILL-501' };
    },
    async createJiraComponentAsUser() {
      return null;
    },
    async addJiraCommentAsUser() {
      return 'c-500';
    },
    async addGenericNoticeCommentAsApp() {
      return 'c-notice';
    },
    async listProjectVersionsAsApp() {
      return [];
    },
    async searchJiraIssuesAsApp() {
      return [];
    },
    async searchJiraIssuesAsUser() {
      return [];
    },
    async searchConfluencePagesAsUser() {
      return [];
    },
    async createConfluenceDraftAsApp() {
      return { id: 'cf-99' };
    },
  };
}

function makeJobs(): JobManager {
  return {
    async createJob() {
      return { jobId: 'job-sec', channel: 'cc-job-job-sec', realtimeToken: null };
    },
    async updateJob() {},
    async enqueue() {},
  };
}

describe('M9 Security Checklist (section 10) & System Acceptance Suite (section 9.3)', () => {
  it('enforces zero source text/diffs/secrets in SQL, zero blame fields, devInvoke env gate, and sample exercise safety', async () => {
    const { db, dumpAllRowsText, close } = await createTestDb();
    try {
      const secretCommentToken = 'RAW_SECRET_COMMENT_XYZ_999';
      const secretDiffToken = 'RAW_SECRET_DIFF_LINE_888';

      const llm: LlmRunner = {
        async callJson() {
          return { ok: false, budgetExhausted: true, reason: 'budget_exhausted' };
        },
      };
      const perms: PermissionGate = {
        resolveIssue: async () => ({ id: '10', projectKey: 'BILL', projectId: '1' }),
        async visibleTo(_viewer, refs) {
          return Object.fromEntries(refs.map((r) => [r, true]));
        },
        async isViewerInTeam() {
          return true;
        },
        async canCreateJiraComponent() {
          return false;
        },
      };
      const productApi = makeProductApi();
      const jobs = makeJobs();
      const capture = createCaptureService({ db, llm, permissions: perms, productApi });
      const mapSvc = createMapService({ db, permissions: perms });
      const graph = createTeamworkGraphClient(db, {
        async execute() {
          return { status: 200, body: { errors: [{ message: 'scope_missing' }] } };
        },
      });
      const actions = createActionService({
        db,
        permissions: perms,
        llm,
        jobs,
        productApi,
      });

      // 1. Typo vs real retry warning (section 9.3 #1)
      await capture.processCapturedSignal({
        product: 'jira',
        projectId: 'BILL',
        issueId: '10',
        sourceRef: 'jira:comment:10:1',
        signalKind: 'thanks',
        origin: 'explicit',
        rawText: `good catch on the typo ${secretCommentToken}`,
        actorAccountId: 'acc_a',
        occurredAt: '2026-12-14T10:00:00.000Z',
      });
      const retrySig = await capture.processCapturedSignal({
        product: 'jira',
        projectId: 'BILL',
        issueId: '10',
        sourceRef: 'jira:comment:10:2',
        signalKind: 'thanks',
        origin: 'explicit',
        rawText: `good catch, this would have refunded every order twice ${secretCommentToken}`,
        actorAccountId: 'acc_a',
        occurredAt: '2026-12-14T10:01:00.000Z',
      });
      expect(retrySig.rulesOnlyNotice).toBe(true); // Budget exhausted -> rules-only notice (9.3 #12)

      // 2. Pre-flight diff audit runs strictly in memory (never stores diff) (section 10 #1)
      const preflight = await actions.preflightAuditDiff('acc_a', {
        files: JSON.stringify(['src/payment-client/retry.ts']),
        diffExcerpt: `+ const x = "${secretDiffToken}";\n+ await retryCapture(opKey);\n`,
      });
      expect(JSON.stringify(preflight).length).toBeLessThan(100 * 1024);

      // 3. Agent report_close_call creates pending suggestion ONLY (section 10 #10)
      const agentReport = await actions.reportCloseCall('acc_a', {
        issueKey: 'BILL-10',
        consequence: 'Agent-spotted missing lock on capture',
      });
      const agentRow = await db.queryOne<{ status: string; origin: string }>(
        'SELECT status, origin FROM close_calls WHERE id = ?',
        [agentReport.suggestionId],
      );
      expect(agentRow).toEqual({ status: 'suggested', origin: 'agent' });

      // 4. Scan entire SQL dump: ZERO raw comment text & ZERO raw diff lines stored (section 10 #1)
      const dump = dumpAllRowsText();
      expect(dump).not.toContain(secretCommentToken);
      expect(dump).not.toContain(secretDiffToken);

      // 5. Zero blame fields in defense map & issue panel responses (section 10 #4)
      const mapModel = await mapSvc.getDefenseMap('acc_a', { projectId: 'BILL', windowDays: 90 });
      expect(containsNoBlameFields(mapModel)).toBe(true);
      expect(JSON.stringify(mapModel).length).toBeLessThan(100 * 1024);

      // 6. Teamwork Graph missing scope -> fallback, never "0 affected teams" (section 9.3 #11)
      const teamsProbe = await graph.findOwningTeams('acc_a', 'ari:cloud:jira::space/BILL');
      expect(teamsProbe.ok).toBe(false);
      expect(teamsProbe.fallbackNotice).toBe("Couldn't check the Teamwork Graph; used Jira data.");

      // 7. Demo workspace isolation, typed removal confirmation, & exclusion from cross-team view (section 9.3 #14-16, section 10 #14-15)
      const demoSvc = createDemoService({
        db,
        jobs,
        provisioner: {
          createJiraProjectAsUser: async ({ key }) => ({ id: key, key }),
          createJiraIssueAsUser: async ({ projectKey, summary }) => ({
            id: projectKey + summary,
            key: projectKey + '-1',
          }),
          addJiraCommentAsUser: async () => null,
          createConfluenceSpaceAsUser: async () => null,
          createConfluencePageAsUser: async () => null,
          deleteConfluenceSpaceAsUser: async () => undefined,
          deleteJiraProjectAsUser: async () => undefined,
        },
      });
      const backfillSvc = createBackfillService({ db, llm, jobs, permissions: perms, productApi });
      const loadRes = await demoSvc.loadDemo('acc_admin', { mode: 'create_new' });
      expect(loadRes.activeBatch?.status).toBe('ready');

      const crossTeam = await backfillSvc.getCrossTeamView();
      expect(crossTeam.totalRecordedCloseCalls).toBeNull(); // Below the privacy threshold.

      // Wrong confirmation text must be rejected
      await expect(
        demoSvc.removeDemo('acc_admin', {
          batchId: loadRes.activeBatch!.id,
          confirmBatchName: 'wrong confirmation',
        }),
      ).rejects.toThrow();

      // Correct typed confirmation removes demo batch cleanly while preserving non-demo rows
      await demoSvc.removeDemo('acc_admin', {
        batchId: loadRes.activeBatch!.id,
        confirmBatchName: 'Close Call demo',
      });
      const remainingNonDemo = await db.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM close_calls WHERE is_demo = 0',
      );
      expect(Number(remainingNonDemo?.cnt ?? 0)).toBeGreaterThanOrEqual(2);

      // 8. Sample exercise: A,A,B -> A,A,A changes expected from [A,B] to [A] and rejects program text (section 9.3 #17, section 10 #16)
      const aab = runBuiltInSampleExercise({ sequence: ['A', 'A', 'B'] });
      expect(aab.expectedEffects).toEqual(['A', 'B']);
      expect(aab.sameTotalDifferentLedger).toBe(true);
      const aaa = runBuiltInSampleExercise({ sequence: ['A', 'A', 'A'] });
      expect(aaa.expectedEffects).toEqual(['A']);
      expect(() => runBuiltInSampleExercise({ sequence: ['process.exit(1)'] })).toThrow();

      // 9. Bridge rejects unsigned, replayed, and old messages AND audits each rejection (section 9.3 #13, section 10 #5-6)
      const secretMap = new Map<string, string>();
      const bridge = createBridgeService({
        db,
        llm,
        permissions: perms,
        productApi,
        secrets: {
          async getSecret(k) {
            return secretMap.get(k);
          },
          async setSecret(k, v) {
            secretMap.set(k, v);
          },
          async getWebTriggerUrl() {
            return 'https://demo.webtrigger.atlassian.app/public/cc-bridge';
          },
        },
      });
      const rot = await bridge.rotateBridgeSecret('acc_admin');
      const unsigned = await bridge.handleWebTriggerRequest({ body: '{}', headers: {} });
      expect(unsigned.statusCode).toBe(401);

      const oldBody = JSON.stringify({
        type: 'lookup.safeguards',
        sentAt: '2026-12-14T00:00:00.000Z',
        payload: { repo: 'ws/billing' },
      });
      const oldHeaders = signBridgeRequest(
        oldBody,
        rot.secret,
        Math.floor(Date.now() / 1000) - 600,
      );
      const oldRes = await bridge.handleWebTriggerRequest({ body: oldBody, headers: oldHeaders });
      expect(oldRes.statusCode).toBe(401);

      const freshHeaders = signBridgeRequest(oldBody, rot.secret);
      const firstOk = await bridge.handleWebTriggerRequest({
        body: oldBody,
        headers: freshHeaders,
      });
      expect(firstOk.statusCode).toBe(200);
      expect(hasNoGraphData(JSON.parse(firstOk.body))).toBe(true);

      const replayBlocked = await bridge.handleWebTriggerRequest({
        body: oldBody,
        headers: freshHeaders,
      });
      expect(replayBlocked.statusCode).toBe(401);

      const auditedRejects = await db.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM audit_log WHERE action = 'bridge.rejected'",
      );
      expect(Number(auditedRejects?.cnt ?? 0)).toBe(3);

      // 10. Budget setting persisted & audited (section 10)
      await saveScopedSettings(
        db,
        'site',
        { llmDailyCallsSmall: 500, llmDailyCallsLarge: 50 },
        'acc_admin',
      );
      const settingsCheck = await mapSvc.getSettings('site');
      expect(settingsCheck.values.llmDailyCallsSmall).toBe(500);

      // 11. Developer console environment guard (section 10 #11): never runs outside DEVELOPMENT
      expect(() => requireDevelopment({ environmentType: 'PRODUCTION' })).toThrow();
      expect(() => requireDevelopment({ environmentType: 'STAGING' })).toThrow();
      expect(() => requireDevelopment({})).toThrow();
      expect(() => requireDevelopment({ environmentType: 'DEVELOPMENT' })).not.toThrow();
    } finally {
      close();
    }
  });
});
