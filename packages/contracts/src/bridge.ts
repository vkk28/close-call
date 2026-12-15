import { z } from 'zod';

export const BridgeMessageTypeSchema = z.enum([
  'signal.pr_comment',
  'signal.reviewer_status',
  'signal.revert',
  'signal.build_status',
  'signal.deployment',
  'lookup.safeguards',
  'report.test_report',
  'lookup.relevance',
  'lookup.pending_replays',
  'report.replay_started',
  'report.replay_result',
  'lookup.pr_card',
  'lookup.guardrail_files',
  'report.guardrail_files',
]);
export type BridgeMessageType = z.infer<typeof BridgeMessageTypeSchema>;

export const BridgeSignalPrCommentSchema = z.object({
  workspace: z.string().min(1).max(128),
  repo: z.string().min(1).max(128),
  prId: z.string().min(1).max(64),
  commentId: z.string().min(1).max(64),
  parentId: z.string().max(64).nullable().optional(),
  author: z.string().min(1).max(128),
  createdAt: z.string(),
  text: z.string().max(16000), // Used for classification only; never stored
  inlineFile: z.string().max(255).nullable().optional(),
  inlineLine: z.number().int().nullable().optional(),
  resolved: z.boolean().optional(),
  diffHunk: z.string().max(8192).nullable().optional(), // Silent-save hunk <= 8 KB, never stored
  linkedIssueKey: z.string().max(32).nullable().optional(),
});

export const BridgeSignalReviewerStatusSchema = z.object({
  workspace: z.string().min(1).max(128),
  repo: z.string().min(1).max(128),
  prId: z.string().min(1).max(64),
  reviewer: z.string().min(1).max(128),
  status: z.enum(['approved', 'changes_requested', 'unapproved']),
  at: z.string(),
});

export const BridgeSignalRevertSchema = z.object({
  workspace: z.string().min(1).max(128),
  repo: z.string().min(1).max(128),
  prId: z.string().min(1).max(64),
  revertedCommit: z.string().min(4).max(64),
  at: z.string(),
  linkedIssueKey: z.string().max(32).nullable().optional(),
});

export const BridgeSignalBuildStatusSchema = z.object({
  repo: z.string().min(1).max(255),
  branch: z.string().min(1).max(255),
  commit: z.string().min(4).max(64),
  state: z.enum(['INPROGRESS', 'SUCCESSFUL', 'FAILED', 'STOPPED']),
  pipelineUuid: z.string().max(64).nullable().optional(),
  isConfiguredMainBranch: z.boolean().optional(),
  isReplayPipeline: z.boolean().optional(),
  prId: z.string().max(64).nullable().optional(),
  diffHunk: z.string().max(8192).nullable().optional(),
});

export const BridgeSignalDeploymentSchema = z.object({
  repo: z.string().min(1).max(255),
  environmentType: z.string().min(1).max(64),
  environmentName: z.string().min(1).max(128),
  commit: z.string().min(4).max(64),
  state: z.enum(['STARTED', 'COMPLETED', 'FAILED', 'STOPPED']),
  at: z.string(),
});

export const BridgeLookupSafeguardsSchema = z.object({
  repo: z.string().min(1).max(255),
});

export const BridgeReportTestReportSchema = z.object({
  repo: z.string().min(1).max(255),
  branch: z.string().min(1).max(255),
  commit: z.string().min(4).max(64),
  pipelineUuid: z.string().min(1).max(64),
  totalCases: z.number().int().min(0),
  cases: z.array(
    z.object({
      id: z.string().min(1).max(512),
      status: z.enum(['passed', 'failed', 'skipped', 'error']),
    }),
  ),
  buildState: z.enum(['SUCCESSFUL', 'FAILED', 'STOPPED']).optional(),
  ordinaryBuildPassed: z.boolean().optional(),
  unwatchedFailureCount: z.number().int().min(0).optional(),
  passedCases: z.number().int().min(0).optional(),
  skippedCases: z.number().int().min(0).optional(),
  isConfiguredMainBranch: z.boolean().optional(),
  isPullRequest: z.boolean().optional(),
  prId: z.string().max(64).nullable().optional(),
});

export const BridgeLookupRelevanceSchema = z.object({
  repo: z.string().min(1).max(255),
  commit: z.string().min(4).max(64),
  changedPaths: z.array(z.string().max(255)).max(500),
});

export const BridgeLookupPendingReplaysSchema = z.object({
  repo: z.string().min(1).max(255),
});

export const BridgeReportReplayStartedSchema = z.object({
  runId: z.string().min(1).max(26),
  repo: z.string().min(1).max(255),
  commit: z.string().min(4).max(64),
  pipelineUuid: z.string().min(1).max(64),
});

export const BridgeReportReplayResultSchema = z.object({
  runId: z.string().min(1).max(26),
  repo: z.string().min(1).max(255),
  commit: z.string().min(4).max(64),
  pipelineUuid: z.string().min(1).max(64),
  steps: z.array(
    z.object({
      versionKey: z.enum(['original', 'overcorrection', 'corrected']),
      path: z.enum(['normal', 'direct']),
      patchDidNotApply: z.boolean(),
      errorOrTimeout: z.boolean().optional(),
      testsSelected: z.array(z.string().max(512)),
      failedTests: z.array(z.string().max(512)),
    }),
  ),
});

export const BridgeLookupPrCardSchema = z.object({
  repo: z.string().min(1).max(255),
  changedFiles: z.array(z.string().max(255)).max(200),
});

export const BridgePrCardResponseSchema = z.object({
  closeCallCount: z.number().int().min(0),
  openHoleCount: z.number().int().min(0),
  protectionLostCount: z.number().int().min(0),
  matchingChallengeCount: z.number().int().min(0),
});

export const BridgeLookupGuardrailFilesSchema = z.object({
  repo: z.string().min(1).max(255),
});

export const BridgeReportGuardrailFilesSchema = z.object({
  repo: z.string().min(1).max(255),
  commit: z.string().min(4).max(64),
  tagsByFile: z.record(z.string(), z.array(z.string().regex(/^CC-R\d+$/))),
});

export const BridgeEnvelopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('signal.pr_comment'), sentAt: z.string(), payload: BridgeSignalPrCommentSchema }),
  z.object({ type: z.literal('signal.reviewer_status'), sentAt: z.string(), payload: BridgeSignalReviewerStatusSchema }),
  z.object({ type: z.literal('signal.revert'), sentAt: z.string(), payload: BridgeSignalRevertSchema }),
  z.object({ type: z.literal('signal.build_status'), sentAt: z.string(), payload: BridgeSignalBuildStatusSchema }),
  z.object({ type: z.literal('signal.deployment'), sentAt: z.string(), payload: BridgeSignalDeploymentSchema }),
  z.object({ type: z.literal('lookup.safeguards'), sentAt: z.string(), payload: BridgeLookupSafeguardsSchema }),
  z.object({ type: z.literal('report.test_report'), sentAt: z.string(), payload: BridgeReportTestReportSchema }),
  z.object({ type: z.literal('lookup.relevance'), sentAt: z.string(), payload: BridgeLookupRelevanceSchema }),
  z.object({ type: z.literal('lookup.pending_replays'), sentAt: z.string(), payload: BridgeLookupPendingReplaysSchema }),
  z.object({ type: z.literal('report.replay_started'), sentAt: z.string(), payload: BridgeReportReplayStartedSchema }),
  z.object({ type: z.literal('report.replay_result'), sentAt: z.string(), payload: BridgeReportReplayResultSchema }),
  z.object({ type: z.literal('lookup.pr_card'), sentAt: z.string(), payload: BridgeLookupPrCardSchema }),
  z.object({ type: z.literal('lookup.guardrail_files'), sentAt: z.string(), payload: BridgeLookupGuardrailFilesSchema }),
  z.object({ type: z.literal('report.guardrail_files'), sentAt: z.string(), payload: BridgeReportGuardrailFilesSchema }),
]);
export type BridgeEnvelope = z.infer<typeof BridgeEnvelopeSchema>;
