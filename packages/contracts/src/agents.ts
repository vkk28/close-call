import { z } from 'zod';
import {
  ChallengeVersionKeySchema,
  FireDrillOutcomeSchema,
  GuardrailStatusSchema,
  IsoDateTimeSchema,
  ProtectionStatusSchema,
  RuleCheckVerdictSchema,
  UlidSchema,
} from './common.js';
import { ChallengeExampleSchema, ChallengeVersionSpecSchema } from './map.js';

export const DrillVersionResultSchema = z.object({
  testsSelected: z.array(z.string().min(1).max(512)),
  outcome: z.enum(['pass', 'fail', 'error', 'timeout']),
  failedTests: z.array(z.string().min(1).max(512)),
  excerpt: z.string().max(2048).default(''),
});
export type DrillVersionResult = z.infer<typeof DrillVersionResultSchema>;

export const DrillResultsMapSchema = z.record(ChallengeVersionKeySchema, DrillVersionResultSchema);
export type DrillResultsMap = z.infer<typeof DrillResultsMapSchema>;

export const GuardrailItemSchema = z.object({
  id: UlidSchema,
  tag: z.string().regex(/^CC-R\d+$/),
  holeId: UlidSchema,
  areaId: UlidSchema.nullable(),
  areaName: z.string().nullable(),
  text: z.string().max(600),
  textHash: z.string().length(64),
  paths: z.array(z.string()),
  revision: z.number().int().min(1),
  status: GuardrailStatusSchema,
  approvedBy: z.string().nullable(),
  approvedAt: IsoDateTimeSchema.nullable(),
  renderedFormats: z
    .object({
      agentsMd: z.string(),
      claudeMd: z.string(),
      coderabbitYaml: z.string(),
      rovodevMd: z.string(),
    })
    .optional(),
  isDemo: z.boolean(),
});
export type GuardrailItem = z.infer<typeof GuardrailItemSchema>;

export const RuleCheckCategorySchema = z.enum([
  'duplicate_variant',
  'overcorrection',
  'valid_lookalike',
  'valid_retry',
  'unrelated_change',
  'ambiguous',
]);
export type RuleCheckCategory = z.infer<typeof RuleCheckCategorySchema>;

export const RuleCheckCaseSchema = z.object({
  id: z.string().min(1).max(64),
  category: RuleCheckCategorySchema,
  diffExcerpt: z.string().min(1).max(4000),
  expectedBehavior: z.enum(['flag', 'allow', 'ask']),
  expectedDefect: z.string().max(300).nullable().optional(),
  labeledBy: z.string().min(1).max(128),
});
export type RuleCheckCase = z.infer<typeof RuleCheckCaseSchema>;

export const RuleCheckCountsSchema = z.object({
  baseline: z.object({
    catches: z.number().int(),
    catchesTotal: z.number().int(),
    falseAlarms: z.number().int(),
    validTotal: z.number().int(),
    appropriateQuestions: z.number().int(),
    ambiguousTotal: z.number().int(),
    incomplete: z.number().int(),
  }),
  draft: z.object({
    catches: z.number().int(),
    catchesTotal: z.number().int(),
    newMisses: z.number().int(),
    falseAlarms: z.number().int(),
    validTotal: z.number().int(),
    appropriateQuestions: z.number().int(),
    ambiguousTotal: z.number().int(),
    incomplete: z.number().int(),
  }),
});
export type RuleCheckCounts = z.infer<typeof RuleCheckCountsSchema>;

export const RuleCheckResponseSchema = z.object({
  id: UlidSchema,
  guardrailId: UlidSchema,
  guardrailRevision: z.number().int().min(1),
  model: z.string(),
  promptVersion: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  verdict: RuleCheckVerdictSchema.nullable(),
  counts: RuleCheckCountsSchema.nullable(),
  label: z.literal('Reference reviewer on this case set'),
  createdAt: IsoDateTimeSchema,
  finishedAt: IsoDateTimeSchema.nullable(),
});
export type RuleCheckResponse = z.infer<typeof RuleCheckResponseSchema>;

// Action / MCP schemas (section 6.4)
export const ActionGetCloseCallsInputSchema = z.object({
  area: z.string().max(80).optional(),
  repo: z.string().max(255).optional(),
  file: z.string().max(255).optional(),
  limit: z.number().int().min(1).max(20).default(10),
});

export const ActionGetDefenseMapInputSchema = z.object({
  projectKey: z.string().min(1).max(32),
  area: z.string().max(80).optional(),
  windowDays: z.number().int().min(7).max(365).optional(),
});

export const ActionGetProtectionStatusInputSchema = z.object({
  projectKey: z.string().max(32).optional(),
  area: z.string().max(80).optional(),
});

export const ActionReportCloseCallInputSchema = z.object({
  issueKey: z
    .string()
    .max(32)
    .regex(/^[A-Z][A-Z0-9_]*-[1-9]\d*$/i),
  consequence: z.string().min(1).max(280),
  faultVector: z.string().max(32).optional(),
  caughtBy: z.string().max(32).optional(),
});

export const ActionPreflightAuditDiffInputSchema = z.object({
  files: z.string().min(2).max(16384), // JSON list of strings
  diffExcerpt: z
    .string()
    .max(24576)
    .refine((s) => new TextEncoder().encode(s).length <= 24576, 'Diff exceeds 24 KB.'),
  repo: z.string().max(255).optional(),
});

export const ActionStartFireDrillInputSchema = z
  .object({
    holeId: UlidSchema.optional(),
    challengeId: UlidSchema.optional(),
    repo: z.string().min(1).max(255),
    baseRevision: z.string().min(4).max(64),
  })
  .refine((v) => Boolean(v.holeId || v.challengeId), {
    message: 'Provide either holeId or challengeId',
  });

export const ActionStartFireDrillOutputSchema = z.object({
  drillId: UlidSchema,
  challengeId: UlidSchema,
  challengeRevision: z.number().int(),
  examples: z.array(ChallengeExampleSchema),
  versions: z.array(ChallengeVersionSpecSchema),
  scope: z.object({ repoRef: z.string(), paths: z.array(z.string()) }),
  token: z.string().min(20),
  expiresAt: IsoDateTimeSchema,
});

export const ActionCompleteFireDrillInputSchema = z.object({
  token: z.string().min(10).max(256),
  path: z.enum(['local', 'direct']),
  commit: z.string().min(4).max(64),
  results: z.string().min(2).max(32768), // JSON matching DrillResultsMapSchema
});

export const ActionCompleteFireDrillOutputSchema = z.object({
  drillId: UlidSchema,
  outcome: FireDrillOutcomeSchema,
  provenance: z.literal('attested'),
  statusNote: z.literal('attested, pending confirmation'),
  reason: z.string().nullable(),
  idempotentReplay: z.boolean(),
});

export const ActionGetAgentGuardrailsInputSchema = z.object({
  repo: z.string().max(255).optional(),
  area: z.string().max(80).optional(),
  file: z.string().max(255).optional(),
});

export const ActionGetAgentGuardrailsOutputSchema = z.object({
  label: z.literal('team-approved review rules'),
  rules: z.array(
    z.object({
      tag: z.string(),
      text: z.string(),
      paths: z.array(z.string()),
      revision: z.number().int(),
      isDemo: z.boolean().optional(),
    }),
  ),
  emptyLedgerNotice: z.string().nullable(),
});

export const ActionGetProtectionStatusOutputSchema = z.object({
  safeguards: z.array(
    z.object({
      isDemo: z.boolean().optional(),
      safeguardId: UlidSchema,
      holeId: UlidSchema,
      identifier: z.string(),
      areaName: z.string().nullable(),
      status: ProtectionStatusSchema,
      reason: z.string().nullable(),
      lastCheckedAt: IsoDateTimeSchema.nullable(),
    }),
  ),
  emptyLedgerNotice: z.string().nullable(),
});
