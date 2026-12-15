import { createViewerAccess, requireViewer, requireDevelopment } from './services/viewerAccess';
import Resolver from '@forge/resolver';
import { signRealtimeToken } from '@forge/realtime';
import {
  ApproveCallbackInputSchema,
  ConfirmCloseCallInputSchema,
  CounterexampleSearchInputSchema,
  DismissSuggestionInputSchema,
  GetCellInputSchema,
  GetDefenseMapInputSchema,
  GetExcludePersonInputSchema,
  GetIssueCloseCallsInputSchema,
  InferAreaInputSchema,
  LoadDemoInputSchema,
  PreviewClassificationInputSchema,
  ReassessFixInputSchema,
  RecordOwnerConfirmationInputSchema,
  RecordTeamVerificationInputSchema,
  RemoveDemoInputSchema,
  ReportCloseCallInputSchema,
  ResetDemoInputSchema,
  RespondToCallbackInputSchema,
  ReviewDecisionDriftInputSchema,
  StartExposureCheckInputSchema,
  UpdateSettingsInputSchema,
} from '@close-call/contracts';
import { findCounterexample } from '@close-call/core';
import { forgeDb } from './platform/db';
import { ensureMigrated, extractInstallationScope } from './platform/migrations';
import { createGeminiLlmRunner } from './platform/llm';
import { createForgePermissionGate } from './platform/permissions';
import { createForgeJobManager } from './platform/jobs';
import { createForgeProductApiClient } from './platform/jiraClient';
import { createCaptureService } from './services/captureService';
import { createMapService } from './services/mapService';
import { createCallbackService } from './services/callbackService';
import { createActionService } from './services/actionService';
import { createBridgeService } from './services/bridgeService';
import { createDemoService } from './services/demoService';
import { createBackfillService } from './services/backfillService';
import { createStrategyService } from './services/strategyService';
import { createTriggerHandlers } from './triggers/capture';

function buildServices() {
  const db = forgeDb;
  const llm = createGeminiLlmRunner(db);
  const permissions = createForgePermissionGate();
  const jobs = createForgeJobManager(db);
  const productApi = createForgeProductApiClient();

  const mapService = createMapService({ db, permissions });
  const callbackService = createCallbackService({ db, llm, permissions, jobs, productApi });
  const actions = createActionService({ db, permissions, llm, jobs, productApi });
  const bridge = createBridgeService({ db, llm, permissions, productApi });
  const demo = createDemoService({ db, jobs });
  const backfill = createBackfillService({ db, llm, jobs, permissions, productApi });
  const strategy = createStrategyService({ db, permissions, productApi });

  const capture = createCaptureService({
    db,
    llm,
    permissions,
    productApi,
    onAfterConfirm: async (params) => {
      // Draft guardrails for any AI review holes
      for (const holeId of params.aiReviewHoleIds) {
        const hole = await mapService.evidence.getHoleDetail(holeId);
        await actions.guardrailService.draftGuardrailForHole({
          holeId,
          areaId: params.areaId,
          areaName: hole?.areaName ?? 'Shared area',
          paths: [],
          consequence: params.consequence,
          faultVectorName: hole?.faultVectorName ?? 'Reliability',
        });
      }
      return callbackService.draftCallbackForCloseCall({
        viewerAccountId: params.actorAccountId,
        closeCallId: params.closeCallId,
        sourceProjectId: params.projectId,
        sourceIssueId: params.issueId,
        areaId: params.areaId,
        faultVectorId: params.faultVectorId,
        lesson: params.consequence,
        proposedFix: params.proposedFix,
      });
    },
    computeAdvisories: mapService.computeAdvisories,
    getForeshadowingForIssue: async ({ issueId, projectId, viewerAccountId }) => {
      const fs = await callbackService.getForeshadowing({
        issueId,
        projectId,
        viewerAccountId,
      });
      return fs.items.length > 0 || fs.restrictedCount > 0 ? fs : null;
    },
  });

  const triggers = createTriggerHandlers({ db, jobs, llm, permissions, productApi });

  return {
    db,
    llm,
    permissions,
    jobs,
    productApi,
    capture,
    mapService,
    callbackService,
    actions,
    bridge,
    demo,
    backfill,
    strategy,
    triggers,
  };
}

type ResolverFn = (
  viewerAccountId: string,
  payload: Record<string, unknown>,
  context: Record<string, unknown>,
) => Promise<unknown>;

function createResolverMap(): Record<string, ResolverFn> {
  return {
    // Issue panel & context
    getIssueCloseCalls: async (viewer, payload) => {
      const { capture } = buildServices();
      return capture.getIssueCloseCalls(viewer, GetIssueCloseCallsInputSchema.parse(payload));
    },
    getSuggestion: async (viewer, payload) => {
      const { capture } = buildServices();
      return capture.getSuggestion(viewer, String(payload['closeCallId'] ?? ''));
    },
    confirmCloseCall: async (viewer, payload) => {
      const { capture } = buildServices();
      return capture.confirmCloseCall(viewer, ConfirmCloseCallInputSchema.parse(payload));
    },
    dismissSuggestion: async (viewer, payload) => {
      const { capture } = buildServices();
      return capture.dismissSuggestion(viewer, DismissSuggestionInputSchema.parse(payload));
    },
    reportCloseCall: async (viewer, payload) => {
      const { capture } = buildServices();
      return capture.reportCloseCall(viewer, ReportCloseCallInputSchema.parse(payload));
    },
    inferArea: async (_viewer, payload) => {
      const { capture } = buildServices();
      const input = InferAreaInputSchema.parse(payload);
      return capture.inferArea(input.projectId, input.text);
    },
    createJiraComponentForArea: async (viewer, payload) => {
      const { capture } = buildServices();
      return capture.createJiraComponentForArea(viewer, String(payload['areaId'] ?? ''));
    },
    getForeshadowing: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.getForeshadowing({
        viewerAccountId: viewer,
        issueId: String(payload['issueId'] ?? ''),
        projectId: String(payload['projectId'] ?? ''),
      });
    },

    // Project page (Defense Map, Holes, Challenges, Callbacks)
    getDefenseMap: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getDefenseMap(viewer, GetDefenseMapInputSchema.parse(payload));
    },
    getCell: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getCell(viewer, GetCellInputSchema.parse(payload));
    },
    getExcludePersonView: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getExcludePersonView(viewer, GetExcludePersonInputSchema.parse(payload));
    },
    getHole: async (_viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.evidence.getHoleDetail(String(payload['holeId'] ?? ''));
    },
    recordOwnerConfirmation: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.evidence.recordOwnerConfirmation(
        viewer,
        RecordOwnerConfirmationInputSchema.parse(payload),
      );
    },
    getChallenge: async (_viewer, payload) => {
      const { actions } = buildServices();
      return actions.drillService.getChallenge(
        String(payload['challengeId'] ?? payload['holeId'] ?? ''),
      );
    },
    proposeChallenge: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.drillService.proposeChallenge(viewer, payload as never);
    },
    approveChallenge: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.drillService.approveChallenge(viewer, String(payload['challengeId'] ?? ''));
    },
    retireChallenge: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.drillService.retireChallenge(viewer, String(payload['challengeId'] ?? ''));
    },
    confirmDrill: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.drillService.confirmDrill(viewer, String(payload['drillId'] ?? ''));
    },
    getProtectionStatus: async (viewer, payload) => {
      const { mapService, db, permissions } = buildServices();
      return createViewerAccess(db, permissions, viewer).filterHoles(
        await mapService.evidence.getProtectionStatusList({
          projectId: payload['projectId'] ? String(payload['projectId']) : undefined,
          areaId: payload['areaId'] ? String(payload['areaId']) : undefined,
        }),
      );
    },
    getCallbackInbox: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.getCallbackInbox(viewer, String(payload['projectId'] ?? ''));
    },
    getCallback: async (viewer, payload) => {
      const { callbackService } = buildServices();
      const inbox = await callbackService.getCallbackInbox(
        viewer,
        String(payload['projectId'] ?? ''),
      );
      return inbox.callbacks.find((c) => c.id === payload['callbackId']) ?? null;
    },
    startExposureCheck: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.startExposureCheck(
        viewer,
        StartExposureCheckInputSchema.parse(payload),
      );
    },
    getExposureCheck: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.getExposureCheck(
        viewer,
        String(payload['checkId'] ?? payload['recipientId'] ?? ''),
      );
    },
    confirmExposureCheck: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.confirmExposureCheck(viewer, String(payload['checkId'] ?? ''));
    },
    reassessFix: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.reassessFix(viewer, ReassessFixInputSchema.parse(payload));
    },
    respondToCallback: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.respondToCallback(viewer, RespondToCallbackInputSchema.parse(payload));
    },
    proposeContrastPair: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.proposeContrastPair({
        actorAccountId: viewer,
        recipientId: String(payload['recipientId'] ?? ''),
      });
    },
    approveContrastPair: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.approveContrastPair(viewer, {
        pairId: String(payload['pairId'] ?? ''),
        rationaleShared: String(payload['rationaleShared'] ?? ''),
      });
    },
    acceptContrastPair: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.acceptContrastPair(viewer, String(payload['pairId'] ?? ''));
    },
    disputeContrastPair: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.disputeContrastPair(viewer, String(payload['pairId'] ?? ''));
    },
    getPendingContrastPairs: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.getPendingContrastPairs(viewer, String(payload['projectId'] ?? ''));
    },
    getCallbackDrafts: async (viewer, payload) => {
      const { callbackService, db, permissions } = buildServices();
      const drafts = await callbackService.getCallbackDrafts(String(payload['projectId'] ?? ''));
      const visible = await createViewerAccess(db, permissions, viewer).visibleIds(
        drafts.map((d) => d.sourceCloseCallId),
      );
      return drafts.filter((d) => visible.has(d.sourceCloseCallId));
    },
    approveCallback: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.approveCallback(viewer, ApproveCallbackInputSchema.parse(payload));
    },
    withdrawCallback: async (viewer, payload) => {
      const { callbackService } = buildServices();
      return callbackService.withdrawCallback(viewer, String(payload['callbackId'] ?? ''));
    },

    // Global page (Settings, Guardrails, Rule Checks, Backfill, Try Box, Bridge, Cross-team, Demo)
    getAdminAccess: async () => ({
      isAdmin: (await createForgePermissionGate().isSiteAdmin?.()) === true,
    }),
    getSettings: async (_viewer, payload) => {
      const { mapService } = buildServices();
      const settings = await mapService.getSettings(String(payload['scopeKey'] ?? 'site'));
      if (!settings.scopeKey.startsWith('project:')) return settings;
      // The panel only needs choices, not account mappings or installation configuration.
      return {
        scopeKey: settings.scopeKey,
        layers: settings.layers,
        areas: settings.areas,
        faultVectors: settings.faultVectors,
      };
    },
    updateSettings: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.updateSettings(viewer, UpdateSettingsInputSchema.parse(payload));
    },
    getGuardrails: async (viewer, payload) => {
      const { actions, db, permissions } = buildServices();
      return createViewerAccess(db, permissions, viewer).filterHoles(
        await actions.guardrailService.getGuardrails({
          areaId: payload['areaId'] ? String(payload['areaId']) : undefined,
          status: payload['status'] as 'draft' | 'approved' | 'retired' | undefined,
        }),
      );
    },
    editGuardrail: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.guardrailService.editGuardrail(viewer, {
        guardrailId: String(payload['guardrailId'] ?? ''),
        text: String(payload['text'] ?? ''),
        paths: Array.isArray(payload['paths']) ? payload['paths'].map(String) : undefined,
      });
    },
    approveGuardrail: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.guardrailService.approveGuardrail(viewer, {
        guardrailId: String(payload['guardrailId'] ?? ''),
        expectedTextHash: String(payload['expectedTextHash'] ?? ''),
      });
    },
    retireGuardrail: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.guardrailService.retireGuardrail(viewer, String(payload['guardrailId'] ?? ''));
    },
    saveRuleCheckCases: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.guardrailService.saveRuleCheckCases(viewer, payload as never);
    },
    startRuleCheck: async (viewer, payload) => {
      const { actions } = buildServices();
      return actions.guardrailService.startRuleCheck(
        viewer,
        String(payload['guardrailId'] ?? ''),
        payload['cases'],
      );
    },
    getRuleCheck: async (_viewer, payload) => {
      const { actions } = buildServices();
      return actions.guardrailService.getRuleCheck(
        String(payload['ruleCheckId'] ?? payload['guardrailId'] ?? ''),
      );
    },
    startBackfill: async (viewer, payload) => {
      const { backfill } = buildServices();
      return backfill.startBackfill(viewer, {
        projectKeys: Array.isArray(payload['projectKeys'])
          ? payload['projectKeys'].map(String)
          : [],
        windowDays: typeof payload['windowDays'] === 'number' ? payload['windowDays'] : 90,
      });
    },
    getJob: async (_viewer, payload) => {
      const { backfill } = buildServices();
      return backfill.getJob(String(payload['jobId'] ?? ''));
    },
    previewClassification: async (_viewer, payload) => {
      const { capture } = buildServices();
      const input = PreviewClassificationInputSchema.parse(payload);
      return capture.previewClassification(input.text);
    },
    getBridgeConfig: async () => {
      const { bridge } = buildServices();
      return bridge.getBridgeConfig();
    },
    rotateBridgeSecret: async (viewer) => {
      const { bridge } = buildServices();
      return bridge.rotateBridgeSecret(viewer);
    },
    getCrossTeamView: async () => {
      const { backfill } = buildServices();
      return backfill.getCrossTeamView();
    },
    getLlmUsage: async () => {
      const { backfill } = buildServices();
      return backfill.getLlmUsageSummary();
    },
    getGraphHealth: async () => {
      const { callbackService } = buildServices();
      return callbackService.graph.getGraphHealth();
    },

    // Dashboard & Confluence
    getGadgetSummary: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getGadgetSummary(viewer, String(payload['projectId'] ?? ''));
    },
    getPageCloseCalls: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getPageCloseCalls(viewer, String(payload['pageId'] ?? ''));
    },
    getMacroMap: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getMacroMap(viewer, {
        mode: payload['mode'] === 'design_checklist' ? 'design_checklist' : 'map_summary',
        projectId: payload['projectId'] ? String(payload['projectId']) : undefined,
        areaId: payload['areaId'] ? String(payload['areaId']) : undefined,
      });
    },

    // Demo workspace, sample exercise & recorded runs
    loadDemo: async (viewer, payload) => {
      const { demo } = buildServices();
      return demo.loadDemo(viewer, LoadDemoInputSchema.parse(payload ?? {}), false);
    },
    getDemoStatus: async () => {
      const { demo } = buildServices();
      return demo.getDemoStatus();
    },
    resetDemo: async (viewer, payload) => {
      const { demo } = buildServices();
      return demo.resetDemo(viewer, ResetDemoInputSchema.parse(payload));
    },
    removeDemo: async (viewer, payload) => {
      const { demo } = buildServices();
      return demo.removeDemo(viewer, RemoveDemoInputSchema.parse(payload));
    },
    runSampleExercise: async (_viewer, payload) => {
      const { demo } = buildServices();
      return demo.runSampleExercise(payload);
    },
    runCounterexampleSearch: async (_viewer, payload) => {
      return findCounterexample(CounterexampleSearchInputSchema.parse(payload ?? {}));
    },
    getRecordedRuns: async (_viewer, payload) => {
      const { demo } = buildServices();
      return demo.getRecordedRuns(String(payload['holeId'] ?? ''));
    },
    investigateProtectionLoss: async (_viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.evidence.investigateProtectionLoss(String(payload['holeId'] ?? ''));
    },
    createRepairWorkItem: async (viewer, payload) => {
      const { mapService, productApi } = buildServices();
      return mapService.evidence.createRepairWorkItem(
        viewer,
        String(payload['holeId'] ?? ''),
        productApi,
      );
    },
    getPatternTimeline: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getPatternTimeline(viewer, {
        projectId: String(payload['projectId'] ?? ''),
        faultVectorId: payload['faultVectorId'] ? String(payload['faultVectorId']) : null,
        windowDays: typeof payload['windowDays'] === 'number' ? payload['windowDays'] : undefined,
      });
    },
    getPrivacyInspection: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getPrivacyInspection(viewer, String(payload['projectId'] ?? ''));
    },
    getProtectionEffectiveness: async (viewer, payload) => {
      const { mapService } = buildServices();
      return mapService.getProtectionEffectiveness(viewer, {
        projectId: String(payload['projectId'] ?? ''),
        areaId: payload['areaId'] ? String(payload['areaId']) : null,
        windowDays: typeof payload['windowDays'] === 'number' ? payload['windowDays'] : undefined,
        excludeDemo: Boolean(payload['excludeDemo']),
      });
    },
    getDependencyIntelligence: async (viewer, payload) => {
      const { strategy } = buildServices();
      return strategy.getDependencyIntelligence(viewer, String(payload['projectId'] ?? ''));
    },
    getCrossTeamVerificationMatrix: async (viewer, payload) => {
      const { strategy } = buildServices();
      return strategy.getCrossTeamVerificationMatrix(
        viewer,
        String(payload['projectId'] ?? ''),
        payload['challengeId'] ? String(payload['challengeId']) : undefined,
      );
    },
    recordTeamVerification: async (viewer, payload) => {
      const { strategy } = buildServices();
      return strategy.recordTeamVerification(
        viewer,
        RecordTeamVerificationInputSchema.parse(payload),
      );
    },
    getDecisionDriftEvents: async (viewer, payload) => {
      const { strategy } = buildServices();
      return strategy.getDecisionDriftEvents(viewer, String(payload['projectId'] ?? ''));
    },
    reviewDecisionDrift: async (viewer, payload) => {
      const { strategy } = buildServices();
      return strategy.reviewDecisionDrift(
        viewer,
        ReviewDecisionDriftInputSchema.parse(payload),
      );
    },
    getReadinessStatus: async () => {
      const { strategy } = buildServices();
      return strategy.getReadinessStatus();
    },
    getProjectRealtimeToken: async (viewer, payload) => {
      const projectId = String(payload['projectId'] ?? '');
      const channel = `cc-project-${projectId}`;
      let realtimeToken: string | null = null;
      try {
        const signed = await signRealtimeToken(channel, { projectId, viewer }, ['subscribe']);
        if (signed.token) realtimeToken = String(signed.token);
      } catch {
        // Realtime token signing may be unavailable in local test environments
      }
      return { channel, realtimeToken };
    },
  };
}

const resolverMap = createResolverMap();
const resolver = new Resolver();

async function ensureSchemaReady(
  context?: Record<string, unknown>,
  eventOrPayload?: Record<string, unknown>,
  force = false,
): Promise<string[]> {
  try {
    return await ensureMigrated(forgeDb, {
      force,
      installationScope: extractInstallationScope(context, eventOrPayload),
    });
  } catch (err) {
    const code = err instanceof Error ? err.name : 'Error';
    console.warn(`[close-call] schema initialization incomplete (${code}); safe to retry`);
    throw new Error(
      'Close Call is still finishing first-time setup for this site. Please wait a few seconds and try again.',
    );
  }
}

async function invokeChecked(
  name: string,
  payload: Record<string, unknown>,
  context: Record<string, unknown>,
) {
  const viewer = requireViewer(context);
  if (!Object.hasOwn(resolverMap, name)) throw new Error('Unknown resolver.');
  await ensureSchemaReady(context, payload);
  const access = createViewerAccess(forgeDb, createForgePermissionGate(), viewer);
  await access.authorize(name, payload);
  return resolverMap[name]!(viewer, payload, context);
}

for (const name of Object.keys(resolverMap)) {
  resolver.define(name, async ({ payload, context }) =>
    invokeChecked(name, payload ?? {}, context as Record<string, unknown>),
  );
}

resolver.define('devInvoke', async ({ payload, context }) => {
  const ctx = context as Record<string, unknown>;
  requireDevelopment(ctx);
  const viewer = requireViewer(ctx);
  await createViewerAccess(forgeDb, createForgePermissionGate(), viewer).authorize('devInvoke', {});
  return invokeChecked(String(payload?.resolver ?? ''), payload?.payload ?? {}, ctx);
});

export const resolverHandler = resolver.getDefinitions();

// Product triggers
export const onJiraComment = async (
  event: Record<string, unknown>,
  context?: Record<string, unknown>,
) => buildServices().triggers.onJiraComment(event, context);

export const onJiraIssue = async (
  event: Record<string, unknown>,
  context?: Record<string, unknown>,
) => buildServices().triggers.onJiraIssue(event, context);

export const onConfluenceComment = async (
  event: Record<string, unknown>,
  context?: Record<string, unknown>,
) => buildServices().triggers.onConfluenceComment(event, context);

export const onConfluencePage = async (
  event: Record<string, unknown>,
  context?: Record<string, unknown>,
) => {
  if (event['selfGenerated'] === true) return { ok: true };
  await ensureSchemaReady(context, event);
  const content = (event['content'] ?? {}) as Record<string, unknown>;
  const pageId = String(content['id'] ?? event['pageId'] ?? '');
  if (!pageId) return { ok: true };
  const versionObj = (content['version'] ?? {}) as Record<string, unknown>;
  const pageVersion =
    typeof versionObj['number'] === 'number' ? Number(versionObj['number']) : null;
  const services = buildServices();
  const marked = await services.callbackService.onConfluencePageUpdated(pageId);
  const drift = await services.strategy.recordDecisionDriftOnPageUpdate({
    pageId,
    pageVersion,
  });
  return { ...marked, ...drift };
};

export const onLifecycle = async (
  event?: Record<string, unknown>,
  context?: Record<string, unknown>,
) => buildServices().triggers.onLifecycle(event, context);

// Async consumers
export const ccCaptureConsumer = async (
  event: { body?: Record<string, unknown> },
  context?: Record<string, unknown>,
) => buildServices().triggers.ccCaptureConsumer(event, context);

export const ccExposureConsumer = async (
  event: { body?: Record<string, unknown> },
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context, event as Record<string, unknown>);
  return buildServices().callbackService.runExposureCheckConsumer(event.body as never);
};

export const ccBackfillConsumer = async (
  event: { body?: Record<string, unknown> },
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context, event as Record<string, unknown>);
  return buildServices().backfill.runBackfillBatch(String(event.body?.['jobId'] ?? ''));
};

export const ccRuleCheckConsumer = async (
  event: { body?: Record<string, unknown> },
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context, event as Record<string, unknown>);
  return buildServices().actions.guardrailService.runRuleCheckConsumer(event.body as never);
};

export const ccTraceConsumer = async (
  event: { body?: Record<string, unknown> },
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context, event as Record<string, unknown>);
  const b = event.body ?? {};
  return buildServices().callbackService.runForeshadowingFallback({
    incidentRef: String(b['incidentRef'] ?? ''),
    issueId: String(b['issueId'] ?? ''),
    projectId: String(b['projectId'] ?? ''),
  });
};

export const ccMaintenanceConsumer = async (
  event?: Record<string, unknown>,
  context?: Record<string, unknown>,
) => buildServices().triggers.ccMaintenanceConsumer(event, context);

export const ccDemoConsumer = async (
  event: { body?: Record<string, unknown> },
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context, event as Record<string, unknown>);
  const b = (event.body ?? {}) as Parameters<
    ReturnType<typeof createDemoService>['executeDemoLoad']
  >[0];
  await buildServices().demo.executeDemoLoad(b);
  return { ok: true };
};

// Scheduled triggers
export const ccDailyScheduled = async (
  event?: Record<string, unknown>,
  context?: Record<string, unknown>,
) => buildServices().triggers.ccDailyScheduled(event, context);

export const ccMonthlyScheduled = async (
  event?: Record<string, unknown>,
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context, event);
  return buildServices().callbackService.runMonthlyCallbackDraft(false);
};

// Signed web trigger bridge
export const ccBridgeWebTrigger = async (
  req: {
    body?: string;
    headers?: Record<string, string | string[] | undefined>;
  },
  context?: Record<string, unknown>,
) => {
  await ensureSchemaReady(context);
  return buildServices().bridge.handleWebTriggerRequest(req);
};

// Rovo & MCP Actions (all 13 actions: 11 base + investigate_change_risk & query_org_memory)
export const actionGetCloseCalls = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.getCloseCalls(requireViewer(ctx, payload), payload);
};
export const actionGetDefenseMap = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.getDefenseMap(requireViewer(ctx, payload), payload);
};
export const actionGetProtectionStatus = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.getProtectionStatus(requireViewer(ctx, payload), payload);
};
export const actionReportCloseCall = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.reportCloseCall(requireViewer(ctx, payload), payload);
};
export const actionPreflightAuditDiff = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.preflightAuditDiff(requireViewer(ctx, payload), payload);
};
export const actionStartFireDrill = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.startFireDrill(requireViewer(ctx, payload), payload);
};
export const actionCompleteFireDrill = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.completeFireDrill(requireViewer(ctx, payload), payload);
};
export const actionGetAgentGuardrails = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.getAgentGuardrails(requireViewer(ctx, payload), payload);
};
export const actionGetExposureCheck = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.getExposureCheck(
    requireViewer(ctx, payload),
    payload as { callbackId?: string },
  );
};
export const actionListCallbacks = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.listCallbacks(
    requireViewer(ctx, payload),
    payload as { projectKey?: string },
  );
};
export const actionExplainHole = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.explainHole(
    requireViewer(ctx, payload),
    payload as { holeId?: string },
  );
};
export const actionInvestigateChangeRisk = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.investigateChangeRisk(requireViewer(ctx, payload), payload);
};
export const actionQueryOrgMemory = async (
  payload: Record<string, unknown>,
  ctx?: Record<string, unknown>,
) => {
  await ensureSchemaReady(ctx, payload);
  return buildServices().actions.queryOrgMemory(requireViewer(ctx, payload), payload);
};
