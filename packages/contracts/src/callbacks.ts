import { z } from 'zod';
import {
  CallbackResponseSchema,
  CallbackStatusSchema,
  ContrastPairStatusSchema,
  EvidenceLabelSchema,
  EvidenceProvenanceSchema,
  ExposureAppliesVerdictSchema,
  ExposureFitVerdictSchema,
  IsoDateTimeSchema,
  JobStatusSchema,
  ProtectionStatusSchema,
  UlidSchema,
} from './common.js';
import { ChallengeExampleSchema } from './map.js';

export const CitationSchema = z.object({
  sourceRef: z.string().min(1).max(255),
  title: z.string().max(255).optional(),
  quote: z.string().min(1).max(600),
  version: z.number().int().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const ExposureQuestionAnswerSchema = z.object({
  verdict: z.string(),
  explanation: z.string().max(1000),
  citations: z.array(CitationSchema),
  openQuestion: z.string().max(400).nullable().optional(),
  hiddenDueToPermissions: z.boolean().optional(),
});
export type ExposureQuestionAnswer = z.infer<typeof ExposureQuestionAnswerSchema>;

export const ExposureProtectionAnswerSchema = z.object({
  summary: z.string(),
  safeguards: z.array(
    z.object({
      safeguardId: UlidSchema,
      holeId: UlidSchema,
      identifier: z.string(),
      labels: z.array(EvidenceLabelSchema),
      provenances: z.array(EvidenceProvenanceSchema),
      status: ProtectionStatusSchema,
    }),
  ),
});
export type ExposureProtectionAnswer = z.infer<typeof ExposureProtectionAnswerSchema>;

export const ExposureCheckResponseSchema = z.object({
  id: UlidSchema,
  recipientId: UlidSchema,
  status: JobStatusSchema,
  title: z.literal('From cited docs and records'),
  isDraft: z.boolean(),
  needsRecheck: z.boolean(),
  applies: ExposureQuestionAnswerSchema.extend({
    verdict: ExposureAppliesVerdictSchema,
  }).nullable(),
  fit: ExposureQuestionAnswerSchema.extend({
    verdict: ExposureFitVerdictSchema,
  }).nullable(),
  protection: ExposureProtectionAnswerSchema.nullable(),
  sourcesChecked: z.array(
    z.object({
      sourceRef: z.string(),
      title: z.string(),
      version: z.number().int().nullable(),
      updatedAt: z.string().nullable(),
    }),
  ),
  gaps: z.array(z.string()),
  checkedAt: IsoDateTimeSchema.nullable(),
  confirmedBy: z.string().nullable(),
  confirmedAt: IsoDateTimeSchema.nullable(),
});
export type ExposureCheckResponse = z.infer<typeof ExposureCheckResponseSchema>;

export const ContrastPairSchema = z.object({
  id: UlidSchema,
  recipientId: UlidSchema,
  callbackId: UlidSchema,
  examples: z.array(ChallengeExampleSchema).length(2),
  rationaleShared: z.string().max(1000).nullable(),
  receiverEvidence: z.array(CitationSchema).nullable(), // NULL outside receiving team
  status: ContrastPairStatusSchema,
  targetIssueId: z.string(),
  receiverApprovedBy: z.string().nullable(),
  sourceAcceptedBy: z.string().nullable(),
  isTemplate: z.boolean().optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type ContrastPair = z.infer<typeof ContrastPairSchema>;

export const CallbackItemSchema = z.object({
  id: UlidSchema,
  recipientId: UlidSchema.nullable(),
  sourceCloseCallId: UlidSchema,
  sourceProjectId: z.string(),
  targetProjectId: z.string().nullable(),
  lesson: z.string().max(600),
  proposedFix: z.string().max(600).nullable(),
  faultVectorName: z.string().nullable(),
  areaName: z.string().nullable(),
  status: CallbackStatusSchema,
  matchInfo: z
    .object({
      method: z.enum(['graph', 'clues', 'subscription']),
      reasons: z.array(z.string()),
      computedBy: z.string().nullable(),
    })
    .nullable(),
  deliveredAt: IsoDateTimeSchema.nullable(),
  response: CallbackResponseSchema.nullable(),
  responseText: z.string().max(1000).nullable(),
  sharedBackAt: IsoDateTimeSchema.nullable(),
  sharedResponses: z.array(z.object({
    response: CallbackResponseSchema,
    text: z.string().max(1000),
    sharedAt: IsoDateTimeSchema,
  })).optional(),
  exposureCheck: ExposureCheckResponseSchema.nullable(),
  contrastPair: ContrastPairSchema.nullable(),
  isDemo: z.boolean(),
});
export type CallbackItem = z.infer<typeof CallbackItemSchema>;

export const CallbackInboxResponseSchema = z.object({
  projectId: z.string(),
  callbacks: z.array(CallbackItemSchema),
  graphFallbackNotice: z.string().nullable(),
});
export type CallbackInboxResponse = z.infer<typeof CallbackInboxResponseSchema>;

export const StartExposureCheckInputSchema = z.object({
  recipientId: UlidSchema,
  overrideProposedFix: z.string().max(600).nullable().optional(),
});
export type StartExposureCheckInput = z.infer<typeof StartExposureCheckInputSchema>;

export const StartExposureCheckResponseSchema = z.object({
  checkId: UlidSchema,
  jobId: UlidSchema,
  channel: z.string(),
  realtimeToken: z.string().nullable(),
});
export type StartExposureCheckResponse = z.infer<typeof StartExposureCheckResponseSchema>;

export const ReassessFixInputSchema = z.object({
  recipientId: UlidSchema,
  proposedFix: z.string().min(1).max(600),
});
export type ReassessFixInput = z.infer<typeof ReassessFixInputSchema>;

export const RespondToCallbackInputSchema = z.object({
  recipientId: UlidSchema,
  response: CallbackResponseSchema,
  responseText: z.string().min(1).max(1000),
  shareBack: z.boolean().default(true),
});
export type RespondToCallbackInput = z.infer<typeof RespondToCallbackInputSchema>;

export const ApproveCallbackInputSchema = z.object({
  callbackId: UlidSchema,
  lesson: z.string().min(1).max(600),
  proposedFix: z.string().max(600).nullable().optional(),
});
export type ApproveCallbackInput = z.infer<typeof ApproveCallbackInputSchema>;

export const ApproveContrastPairInputSchema = z.object({
  pairId: UlidSchema,
  rationaleShared: z.string().min(1).max(1000),
  examples: z.array(ChallengeExampleSchema).length(2).optional(),
  shareAdaptNote: z.boolean().default(false),
});
export type ApproveContrastPairInput = z.infer<typeof ApproveContrastPairInputSchema>;
