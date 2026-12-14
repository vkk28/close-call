import { describe, expect, it } from 'vitest';
import { signBridgeRequest, hasNoGraphData } from '@close-call/core';
import { createTestDb } from '../test-utils/sqliteTestDb';
import { createBridgeService } from './bridgeService';
import { createTriggerHandlers } from '../triggers/capture';
import { createCaptureService } from './captureService';
import { createMapService } from './mapService';
import { saveScopedSettings } from '../platform/settingsStore';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';
import type { JobManager } from '../platform/jobs';

function createMockLlm(): LlmRunner {
  return {
    async callJson() {
      return { ok: false, budgetExhausted: true, reason: 'Rules-only in unit test' };
    },
  };
}

function createAllowAllPermissions(): PermissionGate {
  return {
    async visibleTo(_viewer, refs) {
      return Object.fromEntries(refs.map((r) => [r, true]));
    },
    async isViewerInTeam() {
      return true;
    },
    async canCreateJiraComponent() {
      return true;
    },
  };
}

describe('M8 Extras: silent saves, design-review checklist macro, and Bitbucket PR card', () => {
  it('creates pending suggestions (never auto-confirmed) for all 4 silent-save paths', async () => {
    const { db, close } = await createTestDb();
    try {
      const secretsMap = new Map<string, string>();
      const secrets = {
        async getSecret(k: string) {
          return secretsMap.get(k);
        },
        async setSecret(k: string, v: string) {
          secretsMap.set(k, v);
        },
        async getWebTriggerUrl() {
          return 'https://demo.webtrigger.atlassian.app/public/cc-bridge';
        },
      };

      const enqueued: Array<{ queue: string; body: Record<string, unknown> }> = [];
      const jobs: JobManager = {
        async createJob() {
          return { jobId: 'job-1', channel: 'cc-job-job-1', realtimeToken: null };
        },
        async updateJob() {},
        async enqueue(queue, body) {
          enqueued.push({ queue, body });
        },
      };

      const productApi: ProductApiClient = {
        async getUserDisplayName(id) {
          return id;
        },
        async getJiraIssueAsApp() {
          return null;
        },
        async getJiraCommentAsApp() {
          return null;
        },
        async getConfluenceCommentAsApp(commentId) {
          return {
            id: commentId,
            pageId: '501',
            parentCommentId: null,
            authorAccountId: 'acc_designer',
            bodyText: 'Need idempotencyKey check on retry loop before settlement write.',
            resolutionStatus: 'resolved',
            updatedAt: '2026-12-14T10:00:00.000Z',
          };
        },
        async createWorkItemAsUser() {
          return { id: '2001', key: 'BILL-201' };
        },
        async createJiraComponentAsUser() {
          return null;
        },
        async addJiraCommentAsUser() {
          return null;
        },
        async addGenericNoticeCommentAsApp() {
          return null;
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
          return { id: '9001' };
        },
      };

      const bridge = createBridgeService({
        db,
        llm: createMockLlm(),
        permissions: createAllowAllPermissions(),
        productApi,
        secrets,
      });
      const triggers = createTriggerHandlers({
        db,
        jobs,
        llm: createMockLlm(),
        permissions: createAllowAllPermissions(),
        productApi,
      });

      const rot = await bridge.rotateBridgeSecret('acc_admin');
      const sendSigned = async (envelope: Record<string, unknown>) => {
        const bodyText = JSON.stringify(envelope);
        const headers = signBridgeRequest(bodyText, rot.secret);
        return bridge.handleWebTriggerRequest({
          body: bodyText,
          headers,
        });
      };

      // 1. Silent review-induced change (resolved inline comment + risky hunk <= 8KB)
      const revRes = await sendSigned({
        type: 'signal.pr_comment',
        sentAt: '2026-12-14T10:00:00.000Z',
        payload: {
          workspace: 'ws',
          repo: 'billing',
          prId: '42',
          commentId: 'c-10',
          parentId: null,
          author: 'acc_reviewer',
          createdAt: '2026-12-14T10:00:00.000Z',
          text: 'Check idempotency here',
          inlineFile: 'src/payment-client/retry.ts',
          inlineLine: 25,
          resolved: true,
          diffHunk: '+ const key = operation.idempotencyKey;\n+ await lockRow(orderId);\n',
          linkedIssueKey: 'BILL-55',
        },
      });
      expect(revRes.statusCode).toBe(200);
      const revJson = JSON.parse(revRes.body) as { silentSuggestionId?: string };
      expect(revJson.silentSuggestionId).toBeTruthy();

      // Style-only diff hunk should be ignored
      const styleRes = await sendSigned({
        type: 'signal.pr_comment',
        sentAt: '2026-12-14T10:01:00.000Z',
        payload: {
          workspace: 'ws',
          repo: 'billing',
          prId: '42',
          commentId: 'c-11',
          parentId: null,
          author: 'acc_reviewer',
          createdAt: '2026-12-14T10:01:00.000Z',
          text: 'format spacing',
          inlineFile: 'src/ui/button.ts',
          inlineLine: 4,
          resolved: true,
          diffHunk: '- const a=1;\n+ const a = 1;\n',
          linkedIssueKey: 'BILL-55',
        },
      });
      expect(JSON.parse(styleRes.body)).toMatchObject({ accepted: true, ignored: true });

      // 2. Silent CI save (FAILED -> SUCCESSFUL with risky diff)
      await sendSigned({
        type: 'signal.build_status',
        sentAt: '2026-12-14T10:02:00.000Z',
        payload: {
          repo: 'ws/billing',
          branch: 'feat/retry',
          commit: 'aaa111',
          state: 'FAILED',
          pipelineUuid: 'pipe-1',
          prId: '42',
        },
      });
      const ciPass = await sendSigned({
        type: 'signal.build_status',
        sentAt: '2026-12-14T10:05:00.000Z',
        payload: {
          repo: 'ws/billing',
          branch: 'feat/retry',
          commit: 'bbb222',
          state: 'SUCCESSFUL',
          pipelineUuid: 'pipe-2',
          prId: '42',
          diffHunk: '+ if (!tenantId) throw new Error("missing tenant");\n+ await refund(opKey);\n',
        },
      });
      expect(JSON.parse(ciPass.body)).toHaveProperty('silentCiSuggestionId');

      // 3. Silent Confluence design-review save (inline comment resolved read from REST)
      const confRes = await triggers.onConfluenceComment({
        comment: { id: 'cf-inline-1', location: 'inline' },
      });
      expect(confRes.enqueued).toBe(true);
      expect(enqueued[0]?.body['signalKind']).toBe('silent_design');
      expect(enqueued[0]?.body['origin']).toBe('silent');
      const capturedConf = await triggers.ccCaptureConsumer({ body: enqueued[0]!.body });
      expect(capturedConf.closeCallId).toBeTruthy();

      // 4. Silent staging fast-follow within 2 hours
      await sendSigned({
        type: 'signal.deployment',
        sentAt: '2026-12-14T10:00:00.000Z',
        payload: {
          repo: 'ws/billing',
          environmentType: 'staging',
          environmentName: 'staging-eu',
          commit: 'ccc111',
          state: 'COMPLETED',
          at: '2026-12-14T10:00:00.000Z',
        },
      });
      const stagingFollow = await sendSigned({
        type: 'signal.deployment',
        sentAt: '2026-12-14T10:45:00.000Z',
        payload: {
          repo: 'ws/billing',
          environmentType: 'staging',
          environmentName: 'staging-eu',
          commit: 'ddd222',
          state: 'COMPLETED',
          at: '2026-12-14T10:45:00.000Z',
        },
      });
      expect(JSON.parse(stagingFollow.body)).toHaveProperty('stagingSuggestionId');

      // Verify ALL silent saves are strictly status = 'suggested' and origin = 'silent' (NEVER auto-confirmed!)
      const rows = await db.queryRows<{ status: string; origin: string }>(
        "SELECT status, origin FROM close_calls WHERE origin = 'silent'",
      );
      expect(rows.length).toBe(4);
      for (const r of rows) {
        expect(r.status).toBe('suggested');
        expect(r.origin).toBe('silent');
      }
    } finally {
      close();
    }
  });

  it('maintains Confluence design-review checklist holes without automatic Observed credit and returns PR card without graph data', async () => {
    const { db, close } = await createTestDb();
    try {
      await saveScopedSettings(db, 'site', { monthlyConfluenceSpaceId: 'SPACE_DES' }, 'acc_admin');

      const createdDrafts: Array<{ spaceId: string; title: string; bodyHtml: string }> = [];
      const productApi: ProductApiClient = {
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
          return { id: '3001', key: 'BILL-301' };
        },
        async createJiraComponentAsUser() {
          return null;
        },
        async addJiraCommentAsUser() {
          return null;
        },
        async addGenericNoticeCommentAsApp() {
          return null;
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
        async createConfluenceDraftAsApp(params) {
          createdDrafts.push(params);
          return { id: `page-${createdDrafts.length}` };
        },
      };

      const perms = createAllowAllPermissions();
      const capture = createCaptureService({
        db,
        llm: createMockLlm(),
        permissions: perms,
        productApi,
      });
      const mapService = createMapService({ db, permissions: perms });

      const layers = await db.queryRows<{ id: string; key_name: string }>(
        "SELECT id, key_name FROM layers WHERE project_id = ''",
      );
      const fvs = await db.queryRows<{ id: string; key_name: string }>(
        "SELECT id, key_name FROM fault_vectors WHERE project_id = ''",
      );
      const designLayer = layers.find((l) => l.key_name === 'design_review')!;
      const humanLayer = layers.find((l) => l.key_name === 'human_review')!;
      const retryFv = fvs.find((f) => f.key_name === 'retry_idempotency')!;

      // First close call: caught in human review, should have been caught in design_review -> creates checklist hole + Confluence draft + Patched
      const sug1 = await capture.processCapturedSignal({
        product: 'jira',
        projectId: 'BILL',
        issueId: '101',
        sourceRef: 'jira:comment:101:1',
        signalKind: 'thanks',
        origin: 'explicit',
        rawText: 'good catch, retry loop in src/payment-client/retry.ts would double refund',
        actorAccountId: 'acc_dev',
        occurredAt: '2026-12-10T10:00:00.000Z',
      });

      const conf1 = await capture.confirmCloseCall('acc_dev', {
        closeCallId: sug1.closeCallId!,
        consequence: 'Double refund on payment-client retry',
        impactClass: 'money',
        areaId: null,
        newAreaName: 'payment-client',
        faultVectorId: retryFv.id,
        caughtByLayerId: humanLayer.id,
        shouldHaveLayerIds: [designLayer.id],
        catcherHidden: false,
        confidential: false,
      });
      expect(conf1.createdHoleIds.length).toBe(1);
      expect(createdDrafts.length).toBe(1);
      expect(createdDrafts[0]?.title).toContain('Design review checklist');

      // Macro returns the Patched checklist item
      const macroBefore = await mapService.getMacroMap('acc_dev', {
        mode: 'design_checklist',
        projectId: 'BILL',
      });
      expect(macroBefore.checklistItems.length).toBe(1);
      expect(macroBefore.checklistItems[0]?.patchedAt).toBeTruthy();
      expect(macroBefore.checklistItems[0]?.observedAt).toBeNull();

      // Second distinct close call caught at design_review in same area + faultVector does not prove the checklist caught it
      const areaRow = await db.queryOne<{ id: string }>(
        "SELECT id FROM areas WHERE project_id = 'BILL' AND name = 'payment-client'",
      );
      const sug2 = await capture.processCapturedSignal({
        product: 'confluence',
        projectId: 'BILL',
        issueId: '102',
        sourceRef: 'confluence:comment:555',
        pageId: '777',
        signalKind: 'silent_design',
        origin: 'silent',
        rawText: 'Caught missing operation idempotency key during design review of payment-client',
        actorAccountId: 'acc_reviewer',
        occurredAt: '2026-12-12T10:00:00.000Z',
      });
      await capture.confirmCloseCall('acc_reviewer', {
        closeCallId: sug2.closeCallId!,
        consequence: 'Missing operation key in new retry endpoint design',
        impactClass: 'money',
        areaId: areaRow!.id,
        faultVectorId: retryFv.id,
        caughtByLayerId: designLayer.id,
        shouldHaveLayerIds: [],
        catcherHidden: false,
        confidential: false,
      });

      const macroAfter = await mapService.getMacroMap('acc_dev', {
        mode: 'design_checklist',
        projectId: 'BILL',
      });
      expect(macroAfter.checklistItems[0]?.observedAt).toBeNull();
      expect((await mapService.getPageCloseCalls('acc_dev', '777')).closeCalls).toHaveLength(1);
      expect((await mapService.getPageCloseCalls('acc_dev', '55')).closeCalls).toHaveLength(0);
      const restricted = createMapService({
        db,
        permissions: {
          ...perms,
          visibleTo: async (_viewer, refs) =>
            Object.fromEntries(refs.map((r) => [r, !r.includes('comment:')])),
        },
      });
      expect(await restricted.getPageCloseCalls('acc_dev', '777')).toMatchObject({
        restrictedCount: 1,
        closeCalls: [],
      });
      expect(
        (await restricted.getMacroMap('acc_dev', { mode: 'design_checklist', projectId: 'BILL' }))
          .checklistItems,
      ).toEqual([]);

      // Verify lookup.pr_card over signed bridge returns advisory counts & ZERO Teamwork Graph data
      const secretsMap = new Map<string, string>();
      const bridge = createBridgeService({
        db,
        llm: createMockLlm(),
        permissions: perms,
        productApi,
        secrets: {
          async getSecret(k: string) {
            return secretsMap.get(k);
          },
          async setSecret(k: string, v: string) {
            secretsMap.set(k, v);
          },
          async getWebTriggerUrl() {
            return 'https://demo.webtrigger.atlassian.app/public/cc-bridge';
          },
        },
      });
      const rot = await bridge.rotateBridgeSecret('acc_admin');
      const bodyText = JSON.stringify({
        type: 'lookup.pr_card',
        sentAt: '2026-12-14T11:00:00.000Z',
        payload: {
          repo: 'ws/billing',
          changedFiles: ['src/payment-client/retry.ts'],
        },
      });
      const headers = signBridgeRequest(bodyText, rot.secret);
      const prResp = await bridge.handleWebTriggerRequest({ body: bodyText, headers });
      expect(prResp.statusCode).toBe(200);
      const prJson = JSON.parse(prResp.body) as Record<string, unknown>;
      expect(hasNoGraphData(prJson)).toBe(true);
      expect(prResp.body).not.toContain('acc_dev');
      expect(prResp.body).not.toContain('acc_reviewer');
    } finally {
      close();
    }
  });
});
