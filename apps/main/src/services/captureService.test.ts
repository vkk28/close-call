import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConfirmCloseCallInputSchema,
  GetIssueCloseCallsResponseSchema,
} from '@close-call/contracts';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createCaptureService, storageText } from './captureService';
import { DEFAULT_FV_IDS, DEFAULT_LAYER_IDS } from '../platform/migrations';
import { saveScopedSettings } from '../platform/settingsStore';
import type { LlmRunner } from '../platform/llm';
import type { PermissionGate } from '../platform/permissions';
import type { ProductApiClient } from '../platform/jiraClient';

let handle: TestDbHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

function makeMockProductApi(): {
  api: ProductApiClient;
  createdWorkItems: Array<{
    summary: string;
    projectIdOrKey: string;
    linkToIssueId?: string | null;
  }>;
} {
  const createdWorkItems: Array<{
    summary: string;
    projectIdOrKey: string;
    linkToIssueId?: string | null;
  }> = [];

  const api: ProductApiClient = {
    getJiraIssueAsApp: async () => null,
    getJiraCommentAsApp: async () => null,
    getConfluenceCommentAsApp: async () => null,
    getUserDisplayName: async (id) => (id === 'acc_priya' ? 'Priya' : 'Alex'),
    createWorkItemAsUser: async (params) => {
      createdWorkItems.push(params);
      return { id: '20001', key: `BILL-${300 + createdWorkItems.length}` };
    },
    createJiraComponentAsUser: async (params) => ({ id: 'comp-1', name: params.name }),
    addJiraCommentAsUser: async () => 'c-1',
    addGenericNoticeCommentAsApp: async () => 'c-2',
    listProjectVersionsAsApp: async () => [],
    searchJiraIssuesAsApp: async () => [],
    searchJiraIssuesAsUser: async () => [],
    searchConfluencePagesAsUser: async () => [],
    createConfluenceDraftAsApp: async () => ({ id: 'pg-1' }),
  };

  return { api, createdWorkItems };
}

describe('M1 capture, reporting, trust, permissions, and zero-source-text guarantee', () => {
  it('captures judge live test comment, keeps suggestion private to catcher, confirms with holes & work item, and never stores source text', async () => {
    handle = await createTestDb();
    const { db } = handle;
    const { api, createdWorkItems } = makeMockProductApi();

    // Seed payment-client area (work item has NO component set)
    await db.execute(
      `INSERT INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
       VALUES ('01AREA_PAYMENTCLIENT000001', 'BILL', 'payment-client', NULL, '["src/payment-client/"]', 'acc_admin', '2026-12-01 00:00:00.000')`,
    );

    const mockLlm: LlmRunner = {
      async callJson() {
        return {
          ok: true,
          budgetExhausted: false,
          model: 'claude-haiku-4-5-20251001',
          inputTokens: 100,
          outputTokens: 60,
          data: {
            isCloseCall: true,
            confidence: 0.94,
            consequence: 'Orders refunded twice during payment retry',
            impactClass: 'money',
            faultVectorKey: 'retry_idempotency',
            caughtByLayerKey: 'human_review',
            shouldHaveLayerKeys: ['tests', 'ai_review'],
            catcherHint: 'replied_to',
            reason: 'Reviewer spotted duplicate refund risk before merge',
          } as never,
        };
      },
    };

    const permissions: PermissionGate = {
      visibleTo: async (_viewer, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => true,
    };

    const service = createCaptureService({ db, llm: mockLlm, permissions, productApi: api });
    const rawSecretComment =
      'good catch, this would have refunded every order twice in src/payment-client/refund.ts';

    const captured = await service.processCapturedSignal({
      product: 'jira',
      projectId: 'BILL',
      issueId: '10101',
      sourceRef: 'jira:comment:10101:555',
      signalKind: 'thanks',
      origin: 'explicit',
      rawText: rawSecretComment,
      actorAccountId: 'acc_author',
      earlierCommenterIds: ['acc_priya'],
      occurredAt: '2026-12-10T12:00:00.000Z',
      issueSummary: 'Renewal refund retries',
    });

    expect(captured.closeCallId).toBeTruthy();

    // Suggestion visible ONLY to inferred catcher (acc_priya), NOT to acc_other
    const otherView = await service.getIssueCloseCalls('acc_other', {
      issueId: '10101',
      projectId: 'BILL',
    });
    expect(otherView.suggestions).toHaveLength(0);

    const priyaView = await service.getIssueCloseCalls('acc_priya', {
      issueId: '10101',
      projectId: 'BILL',
    });
    expect(GetIssueCloseCallsResponseSchema.safeParse(priyaView).success).toBe(true);
    expect(priyaView.suggestions).toHaveLength(1);
    expect(priyaView.suggestions[0]?.areaName).toBe('payment-client');
    expect(priyaView.suggestions[0]?.faultVectorKey).toBe('retry_idempotency');

    // Confirm creates 2 holes (tests work item as user + ai_review guardrail pending)
    const confirmInput = ConfirmCloseCallInputSchema.parse({
      closeCallId: captured.closeCallId!,
      consequence: 'Orders refunded twice during payment retry',
      impactClass: 'money',
      areaId: priyaView.suggestions[0]!.areaId,
      faultVectorId: DEFAULT_FV_IDS['retry_idempotency']!,
      caughtByLayerId: DEFAULT_LAYER_IDS['human_review']!,
      shouldHaveLayerIds: [DEFAULT_LAYER_IDS['tests']!, DEFAULT_LAYER_IDS['ai_review']!],
      catcherHidden: false,
      confidential: false,
    });
    expect(handle.dumpAllRowsText()).not.toContain('Orders refunded twice during payment retry');
    expect(handle.dumpAllRowsText()).not.toContain(
      'Reviewer spotted duplicate refund risk before merge',
    );
    const originalGate = permissions.visibleTo;
    permissions.visibleTo = async () => ({});
    await expect(service.confirmCloseCall('acc_priya', confirmInput)).rejects.toThrow(/confirmed/);
    permissions.visibleTo = originalGate;
    const attempts = await Promise.allSettled([
      service.confirmCloseCall('acc_priya', confirmInput),
      service.confirmCloseCall('acc_priya', confirmInput),
    ]);
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    const confirmed = attempts.find((a) => a.status === 'fulfilled')!.value;
    await expect(
      service.dismissSuggestion('acc_priya', {
        closeCallId: confirmed.closeCallId,
        reason: 'duplicate',
      }),
    ).rejects.toThrow(/recipient/);
    expect(
      (await service.getIssueCloseCalls('acc_priya', { issueId: '10101', projectId: 'OTHER' }))
        .closeCalls,
    ).toEqual([]);
    expect(confirmed.createdHoleIds).toHaveLength(2);
    expect(confirmed.createdArtifactRefs).toEqual(['BILL-301']);
    expect(createdWorkItems).toHaveLength(1);
    expect(createdWorkItems[0]?.linkToIssueId).toBe('10101');

    // SECURITY CHECK: grep entire SQL dump — raw comment text must NEVER appear in SQL
    const dump = handle.dumpAllRowsText();
    expect(dump).not.toContain(rawSecretComment);
    expect(dump).not.toContain('would have refunded every order twice');
  });

  it('stores confidential report with NULL reporter/catcher and hides restricted comments as stub', async () => {
    handle = await createTestDb();
    const { db } = handle;
    const { api, createdWorkItems } = makeMockProductApi();

    const mockLlm: LlmRunner = {
      isEnabled: () => true,
      callJson: async () => ({ ok: false, budgetExhausted: true, reason: 'budget 0' }),
    };

    const restrictedPermissions: PermissionGate = {
      visibleTo: async (viewer, refs) =>
        Object.fromEntries(
          refs.map((r) => [r, viewer === 'acc_allowed' ? true : !r.includes('restricted')]),
        ),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => false,
    };

    const service = createCaptureService({
      db,
      llm: mockLlm,
      permissions: restrictedPermissions,
      productApi: api,
    });

    await db.execute(
      "INSERT INTO demo_records (batch_id, kind, record_ref, created_at) VALUES ('batch', 'jira_issue', '20202', '2026-12-10')",
    );
    // Set budget to 0 to test rules-only fallback
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 0 }, 'acc_admin');

    const rulesOnlyRes = await service.processCapturedSignal({
      product: 'jira',
      projectId: 'BILL',
      issueId: '20202',
      sourceRef: 'jira:comment:20202:restricted99',
      signalKind: 'thanks',
      origin: 'explicit',
      rawText: 'good catch, that would have broken billing auth permissions',
      actorAccountId: 'acc_author',
      earlierCommenterIds: ['acc_allowed'],
      occurredAt: '2026-12-10T14:00:00.000Z',
    });
    expect(rulesOnlyRes.rulesOnlyNotice).toBe(true);
    expect(rulesOnlyRes.closeCallId).toBeTruthy();

    expect(storageText('<b>Refund & capture</b>')).toBe('&lt;b&gt;Refund &amp; capture&lt;/b&gt;');
    await expect(
      service.reportCloseCall('acc_allowed', {
        issueId: '20202',
        projectId: 'BILL',
        consequence: 'password=private_marker',
        impactClass: 'security',
        caughtByLayerId: DEFAULT_LAYER_IDS['human_review']!,
        faultVectorId: DEFAULT_FV_IDS['auth_tenant']!,
        shouldHaveLayerIds: [],
        catcherHidden: false,
        confidential: true,
      }),
    ).rejects.toThrow(/credentials/);
    expect(handle.dumpAllRowsText()).not.toContain('private_marker');

    // Confirm confidentially
    await service.confirmCloseCall('acc_allowed', {
      closeCallId: rulesOnlyRes.closeCallId!,
      consequence: 'Auth check skipped on billing admin route',
      impactClass: 'security',
      faultVectorId: DEFAULT_FV_IDS['auth_tenant']!,
      caughtByLayerId: DEFAULT_LAYER_IDS['human_review']!,
      shouldHaveLayerIds: [DEFAULT_LAYER_IDS['tests']!],
      catcherHidden: false,
      confidential: true,
      note: 'verbatim-note-must-not-persist',
    });

    const reportRow = await db.queryOne<{
      reporter_account_id: string | null;
      catcher_account_id: string | null;
      confidential: number;
    }>(
      'SELECT reporter_account_id, catcher_account_id, confidential FROM reports WHERE close_call_id = ?',
      [rulesOnlyRes.closeCallId!],
    );
    expect(reportRow?.reporter_account_id).toBeNull();
    expect(reportRow?.catcher_account_id).toBeNull();
    expect(Boolean(reportRow?.confidential)).toBe(true);
    expect(
      await db.queryOne(
        `SELECT cc.is_demo AS demo, h.is_demo AS demoHole
      FROM close_calls cc JOIN holes h ON h.close_call_id = cc.id WHERE cc.id = ?`,
        [rulesOnlyRes.closeCallId!],
      ),
    ).toEqual({ demo: 1, demoHole: 1 });
    expect(createdWorkItems).toHaveLength(0);
    expect(handle.dumpAllRowsText()).not.toContain('verbatim-note-must-not-persist');
    expect(handle.dumpAllRowsText()).not.toContain('acc_allowed');
    expect(handle.dumpAllRowsText()).not.toContain('acc_author');

    // Outside-role viewer sees restricted stub count = 1 and 0 visible close calls
    const outsiderPanel = await service.getIssueCloseCalls('acc_outsider', {
      issueId: '20202',
      projectId: 'BILL',
    });
    expect(outsiderPanel.closeCalls).toHaveLength(0);
    expect(outsiderPanel.restrictedCount).toBe(1);
    expect(outsiderPanel.budgetExhausted).toBe(true);
  });

  it('stores typo catch as minor impact class', async () => {
    handle = await createTestDb();
    const { db } = handle;
    const { api } = makeMockProductApi();

    const mockLlm: LlmRunner = {
      callJson: async () => ({
        ok: true,
        budgetExhausted: false,
        model: 'claude-haiku-4-5-20251001',
        inputTokens: 50,
        outputTokens: 30,
        data: {
          isCloseCall: true,
          confidence: 0.7,
          consequence: 'Typo in README label',
          impactClass: 'minor',
          faultVectorKey: 'other',
          caughtByLayerKey: 'human_review',
          shouldHaveLayerKeys: [],
          catcherHint: 'replied_to',
          reason: 'Trivial spelling correction',
        } as never,
      }),
    };
    const permissions: PermissionGate = {
      visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
      isViewerInTeam: async () => true,
      canCreateJiraComponent: async () => false,
    };

    const service = createCaptureService({ db, llm: mockLlm, permissions, productApi: api });
    const res = await service.processCapturedSignal({
      product: 'jira',
      projectId: 'BILL',
      issueId: '30303',
      sourceRef: 'jira:comment:30303:11',
      signalKind: 'thanks',
      origin: 'explicit',
      rawText: 'good catch on the typo',
      actorAccountId: 'acc_a',
      earlierCommenterIds: ['acc_b'],
      occurredAt: '2026-12-10T15:00:00.000Z',
    });
    const row = await db.queryOne<{ impact_class: string }>(
      'SELECT impact_class FROM close_calls WHERE id = ?',
      [res.closeCallId!],
    );
    expect(row?.impact_class).toBe('minor');
  });

  it('P0-3: runs capture, manual reporting, preview, and internal JSM comments locally with zero provider calls when external AI is disabled, and supports enabled dev preview mock', async () => {
    const { createGeminiLlmRunner } = await import('../platform/llm');
    handle = await createTestDb();
    const { db } = handle;
    const { api } = makeMockProductApi();

    const fetchSpy = vi.fn();
    const disabledLlm = createGeminiLlmRunner(db, {
      enabled: false,
      apiKey: 'AIza-fake-key-must-not-be-used',
      fetchFn: fetchSpy,
    });
    const svc = createCaptureService({
      db,
      llm: disabledLlm,
      permissions: {
        visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
        isViewerInTeam: async () => true,
        canCreateJiraComponent: async () => false,
      },
      productApi: api,
    });

    // Rules-only capture, preview, and manual report succeed with ZERO provider calls and no false budget warning
    const capRes = await svc.processCapturedSignal({
      product: 'jira',
      projectId: 'BILL',
      issueId: '30303',
      sourceRef: 'jira:comment:30303:c1',
      signalKind: 'thanks',
      origin: 'explicit',
      rawText: 'good catch, that would have billed customers twice on retry',
      actorAccountId: 'acc_a',
      earlierCommenterIds: ['acc_b'],
      occurredAt: '2026-12-10T10:00:00.000Z',
    });
    expect(capRes.closeCallId).toBeTruthy();
    expect(capRes.rulesOnlyNotice).toBe(true);

    const prevDisabled = await svc.previewClassification(
      'good catch, that would have billed customers twice on retry',
    );
    expect(prevDisabled.wouldSuggest).toBe(true);
    expect(prevDisabled.rulesOnly).toBe(true);

    const panel = await svc.getIssueCloseCalls('acc_a', { issueId: '30303', projectId: 'BILL' });
    expect(panel.budgetExhausted).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Even when external AI IS explicitly enabled with cap > 0, internal JSM comments stay local (0 calls)
    await saveScopedSettings(db, 'site', { llmDailyCallsSmall: 5 }, 'acc_admin');
    const devFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    isCloseCall: true,
                    consequence: 'Synthetic duplicate charge prevented',
                    impactClass: 'money',
                    faultVectorKey: 'retry_idempotency',
                    caughtByLayerKey: 'human_review',
                    shouldHaveLayerKeys: ['tests'],
                    catcherHint: 'unknown',
                    confidence: 0.92,
                    reason: 'Synthetic preview classification',
                  }),
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 12 },
      }),
    }));
    const devLlm = createGeminiLlmRunner(db, {
      enabled: true,
      apiKey: 'AIza-dev-synthetic-key',
      fetchFn: devFetch,
      models: ['gemini-3.1-flash-lite'],
    });
    const devSvc = createCaptureService({
      db,
      llm: devLlm,
      permissions: {
        visibleTo: async (_v, refs) => Object.fromEntries(refs.map((r) => [r, true])),
        isViewerInTeam: async () => true,
        canCreateJiraComponent: async () => false,
      },
      productApi: api,
    });

    await devSvc.processCapturedSignal({
      product: 'jira',
      projectId: 'JSM',
      issueId: '40404',
      sourceRef: 'jira:comment:40404:internal1',
      signalKind: 'thanks',
      origin: 'explicit',
      rawText: 'good catch on internal customer escalation ticket',
      actorAccountId: 'acc_a',
      earlierCommenterIds: ['acc_b'],
      isInternalJsm: true,
      occurredAt: '2026-12-10T11:00:00.000Z',
    });
    expect(devFetch).not.toHaveBeenCalled();

    // Explicitly enabled dev preview uses mock cleanly
    const devPreview = await devSvc.previewClassification(
      'good catch, that would have caused a duplicate retry charge',
    );
    expect(devPreview.wouldSuggest).toBe(true);
    expect(devPreview.rulesOnly).toBe(false);
    expect(devPreview.classification?.faultVectorKey).toBe('retry_idempotency');
    expect(devFetch).toHaveBeenCalledTimes(1);
  });
});
