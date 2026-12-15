import { z } from 'zod';
import {
  CloseCallOriginSchema,
  CloseCallStatusSchema,
  ImpactClassSchema,
  IsoDateTimeSchema,
  PathStepSchema,
  ProtectionStatusSchema,
  UlidSchema,
} from './common.js';

export const LlmClassificationOutputSchema = z.object({
  isCloseCall: z.boolean(),
  confidence: z.number().min(0).max(1),
  consequence: z.string().min(1).max(280),
  impactClass: ImpactClassSchema,
  faultVectorKey: z.string().min(1).max(64),
  caughtByLayerKey: z.string().min(1).max(64),
  shouldHaveLayerKeys: z.array(z.string().min(1).max(64)).max(10),
  catcherHint: z.enum(['replied_to', 'mentioned', 'reviewer', 'build', 'unknown']).catch('unknown'),
  reason: z.string().min(1).max(600),
});
export type LlmClassificationOutput = z.infer<typeof LlmClassificationOutputSchema>;

export const CloseCallSummarySchema = z.object({
  id: UlidSchema,
  projectId: z.string(),
  issueId: z.string().nullable(),
  areaId: UlidSchema.nullable(),
  areaName: z.string().nullable(),
  faultVectorId: UlidSchema.nullable(),
  faultVectorKey: z.string().nullable(),
  faultVectorName: z.string().nullable(),
  consequence: z.string().max(280),
  impactClass: ImpactClassSchema,
  saveLayerId: UlidSchema.nullable(),
  saveLayerName: z.string().nullable(),
  path: z.array(PathStepSchema),
  status: CloseCallStatusSchema,
  origin: CloseCallOriginSchema,
  agentAuthored: z.boolean(),
  aiReviewPassed: z.boolean().nullable(),
  confidence: z.number().nullable(),
  catcherDisplay: z.string(), // Team-only name, "one person", or "Confidential"
  catcherHidden: z.boolean(),
  confidential: z.boolean(),
  occurredAt: IsoDateTimeSchema,
  confirmedAt: IsoDateTimeSchema.nullable(),
  protectionStatus: ProtectionStatusSchema,
  openHoleCount: z.number().int().min(0),
  isDemo: z.boolean(),
  rulesOnlyNotice: z.boolean().optional(),
  needsCatcherInput: z.boolean().optional(),
});
export type CloseCallSummary = z.infer<typeof CloseCallSummarySchema>;

export const AdvisorySchema = z.object({
  areaName: z.string(),
  faultVectorName: z.string(),
  protectionLost: z.boolean(),
  message: z.string().max(400),
  openHoleIds: z.array(UlidSchema),
  openHoleArtifactRefs: z.array(z.string()),
  matchedBy: z.array(z.string()),
});
export type Advisory = z.infer<typeof AdvisorySchema>;

export const ForeshadowingItemSchema = z.object({
  closeCallId: UlidSchema,
  consequence: z.string().max(280),
  areaName: z.string().nullable(),
  faultVectorName: z.string().nullable(),
  occurredAt: IsoDateTimeSchema,
  isDemo: z.boolean(),
});
export type ForeshadowingItem = z.infer<typeof ForeshadowingItemSchema>;

export const ForeshadowingResponseSchema = z.object({
  incidentRef: z.string(),
  method: z.enum(['graph', 'fallback']),
  fallbackNotice: z.string().nullable(),
  items: z.array(ForeshadowingItemSchema),
  restrictedCount: z.number().int().min(0),
});
export type ForeshadowingResponse = z.infer<typeof ForeshadowingResponseSchema>;

export const SuggestionCardSchema = z.object({
  id: UlidSchema,
  projectId: z.string(),
  issueId: z.string().nullable(),
  consequence: z.string().max(280),
  impactClass: ImpactClassSchema,
  areaId: UlidSchema.nullable(),
  areaName: z.string().nullable(),
  areaAlternatives: z.array(z.object({ id: UlidSchema.nullable(), name: z.string() })),
  areaReason: z.string().nullable(),
  faultVectorId: UlidSchema.nullable(),
  faultVectorKey: z.string().nullable(),
  caughtByLayerId: UlidSchema.nullable(),
  shouldHaveLayerIds: z.array(UlidSchema),
  catcherAccountId: z.string().nullable(),
  catcherDisplay: z.string(),
  origin: CloseCallOriginSchema,
  confidence: z.number().nullable(),
  rulesOnlyNotice: z.boolean(),
  needsCatcherInput: z.boolean(),
  visibleOnlyToYou: z.literal(true),
  canCreateJiraComponent: z.boolean(),
  isDemo: z.boolean(),
  occurredAt: IsoDateTimeSchema,
});
export type SuggestionCard = z.infer<typeof SuggestionCardSchema>;

export const GetIssueCloseCallsInputSchema = z.object({
  issueId: z.string().min(1).max(32),
  issueKey: z.string().min(1).max(32).optional(),
  projectId: z.string().min(1).max(32),
});
export type GetIssueCloseCallsInput = z.infer<typeof GetIssueCloseCallsInputSchema>;

export const GetIssueCloseCallsResponseSchema = z.object({
  issueId: z.string(),
  projectId: z.string(),
  closeCalls: z.array(CloseCallSummarySchema),
  suggestions: z.array(SuggestionCardSchema),
  advisories: z.array(AdvisorySchema),
  foreshadowing: ForeshadowingResponseSchema.nullable(),
  restrictedCount: z.number().int().min(0),
  budgetExhausted: z.boolean(),
  notices: z.array(z.string()),
});
export type GetIssueCloseCallsResponse = z.infer<typeof GetIssueCloseCallsResponseSchema>;

export const ConfirmCloseCallInputSchema = z.object({
  closeCallId: UlidSchema,
  consequence: z.string().min(1).max(280),
  impactClass: ImpactClassSchema,
  areaId: UlidSchema.nullable().optional(),
  newAreaName: z.string().min(1).max(80).optional(),
  createJiraComponent: z.boolean().optional(),
  faultVectorId: UlidSchema,
  caughtByLayerId: UlidSchema,
  shouldHaveLayerIds: z.array(UlidSchema),
  notApplicableLayerIds: z.array(UlidSchema).optional(),
  catcherAccountId: z.string().max(128).nullable().optional(),
  catcherHidden: z.boolean().default(false),
  confidential: z.boolean().default(false),
  note: z.string().max(1000).nullable().optional(),
  proposedFix: z.string().max(600).nullable().optional(),
});
export type ConfirmCloseCallInput = z.infer<typeof ConfirmCloseCallInputSchema>;

export const ConfirmCloseCallResponseSchema = z.object({
  closeCallId: UlidSchema,
  status: z.literal('confirmed'),
  createdHoleIds: z.array(UlidSchema),
  createdArtifactRefs: z.array(z.string()),
  draftedCallbackId: UlidSchema.nullable(),
  graphFallbackNotice: z.string().nullable(),
  createdComponentName: z.string().nullable().optional(),
  unsentDrafts: z.array(z.string()).optional(),
  partialFailures: z.array(z.string()).optional(),
});
export type ConfirmCloseCallResponse = z.infer<typeof ConfirmCloseCallResponseSchema>;

export const DismissSuggestionInputSchema = z.object({
  closeCallId: UlidSchema,
  reason: z.enum(['not_a_close_call', 'trivial', 'duplicate']),
});
export type DismissSuggestionInput = z.infer<typeof DismissSuggestionInputSchema>;

export const ReportCloseCallInputSchema = z.object({
  projectId: z.string().min(1).max(32),
  issueId: z.string().min(1).max(32).nullable().optional(),
  consequence: z.string().min(1).max(280),
  impactClass: ImpactClassSchema,
  areaId: UlidSchema.nullable().optional(),
  newAreaName: z.string().min(1).max(80).optional(),
  faultVectorId: UlidSchema,
  caughtByLayerId: UlidSchema,
  shouldHaveLayerIds: z.array(UlidSchema),
  notApplicableLayerIds: z.array(UlidSchema).optional(),
  catcherHidden: z.boolean().default(false),
  confidential: z.boolean().default(false),
  note: z.string().max(1000).nullable().optional(),
  proposedFix: z.string().max(600).nullable().optional(),
});
export type ReportCloseCallInput = z.infer<typeof ReportCloseCallInputSchema>;

export const InferAreaInputSchema = z.object({
  projectId: z.string().min(1).max(32),
  text: z.string().min(1).max(8000),
});
export type InferAreaInput = z.infer<typeof InferAreaInputSchema>;

export const InferAreaOutputSchema = z.object({
  best: z.object({ id: UlidSchema.nullable(), name: z.string(), score: z.number() }).nullable(),
  alternatives: z.array(
    z.object({ id: UlidSchema.nullable(), name: z.string(), score: z.number() }),
  ),
  reason: z.string(),
  extractedClues: z.array(z.object({ clue: z.string(), kind: z.string() })),
});
export type InferAreaOutput = z.infer<typeof InferAreaOutputSchema>;

export const PreviewClassificationInputSchema = z.object({
  text: z.string().min(1).max(8000),
});
export type PreviewClassificationInput = z.infer<typeof PreviewClassificationInputSchema>;

export const PreviewClassificationOutputSchema = z.object({
  candidate: z.boolean(),
  stage1Kind: z.string().nullable(),
  signals: z.array(z.string()),
  trivialHint: z.boolean(),
  classification: LlmClassificationOutputSchema.nullable(),
  rulesOnly: z.boolean(),
  wouldSuggest: z.boolean(),
  extractedClues: z.array(z.object({ clue: z.string(), kind: z.string() })),
});
export type PreviewClassificationOutput = z.infer<typeof PreviewClassificationOutputSchema>;
