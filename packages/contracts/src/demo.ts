import { z } from 'zod';
import { DemoBatchStatusSchema, IsoDateTimeSchema, ReplayResultSchema, UlidSchema } from './common.js';

export const LoadDemoInputSchema = z.object({
  mode: z.enum(['create_new', 'use_existing']).default('create_new'),
  existingProjects: z
    .object({
      billing: z.string().min(1).max(32),
      checkout: z.string().min(1).max(32),
      refunds: z.string().min(1).max(32),
      analytics: z.string().min(1).max(32),
    })
    .optional(),
  existingConfluenceSpaceId: z.string().max(64).optional(),
});
export type LoadDemoInput = z.infer<typeof LoadDemoInputSchema>;

export const DemoStatusResponseSchema = z.object({
  activeBatch: z
    .object({
      id: UlidSchema,
      status: DemoBatchStatusSchema,
      definitionVersion: z.string(),
      progress: z.object({
        step: z.string(),
        completedSteps: z.number().int(),
        totalSteps: z.number().int(),
      }),
      links: z.object({
        billingProjectKey: z.string().nullable(),
        checkoutProjectKey: z.string().nullable(),
        refundsProjectKey: z.string().nullable(),
        analyticsProjectKey: z.string().nullable(),
        liveIssueKey: z.string().nullable(),
        confluenceSpaceKey: z.string().nullable(),
      }),
      createdAt: IsoDateTimeSchema,
      updatedAt: IsoDateTimeSchema,
    })
    .nullable(),
});
export type DemoStatusResponse = z.infer<typeof DemoStatusResponseSchema>;

export const ResetDemoInputSchema = z.object({
  batchId: UlidSchema,
  deleteAddedComments: z.boolean().default(false),
  confirmedDeleteComments: z.boolean().default(false),
});
export type ResetDemoInput = z.infer<typeof ResetDemoInputSchema>;

export const RemoveDemoInputSchema = z.object({
  batchId: UlidSchema,
  confirmBatchName: z.string().min(1),
});
export type RemoveDemoInput = z.infer<typeof RemoveDemoInputSchema>;

// Sample exercise accepts ONLY operation tokens (single uppercase letters A-Z), NEVER program text.
export const OperationTokenSchema = z.string().regex(/^[A-Z]$/, 'Only single operation tokens A-Z are allowed');

export const SampleExerciseInputSchema = z.object({
  sequence: z.array(OperationTokenSchema).min(1).max(12),
});
export type SampleExerciseInput = z.infer<typeof SampleExerciseInputSchema>;

export const SampleExerciseVersionOutputSchema = z.object({
  key: z.enum(['attempt', 'order', 'operation']),
  label: z.string(),
  effects: z.array(OperationTokenSchema),
  totalDollars: z.number().int().min(0),
  expectedEffects: z.array(OperationTokenSchema),
  pass: z.boolean(),
  note: z.string(),
});
export type SampleExerciseVersionOutput = z.infer<typeof SampleExerciseVersionOutputSchema>;

export const SampleExerciseResultSchema = z.object({
  label: z.literal('Sample exercise: built-in model, not your code'),
  sequence: z.array(OperationTokenSchema),
  orderDollars: z.literal(60),
  unitDollars: z.literal(30),
  maxEffectsCap: z.literal(2),
  expectedEffects: z.array(OperationTokenSchema),
  versions: z.array(SampleExerciseVersionOutputSchema).length(3),
  sameTotalDifferentLedger: z.boolean(),
});
export type SampleExerciseResult = z.infer<typeof SampleExerciseResultSchema>;

export const RecordedRunSchema = z.object({
  id: z.string(),
  stage: z.enum(['before', 'moved', 'direct', 'weakened', 'restored']),
  label: z.literal('Recorded run'),
  recordedAt: IsoDateTimeSchema,
  repoRef: z.string(),
  commitSha: z.string(),
  path: z.enum(['normal', 'direct']),
  testsSelected: z.array(z.string()),
  perVersion: z.object({
    original: z.object({ outcome: z.enum(['pass', 'fail']), failedTests: z.array(z.string()) }),
    overcorrection: z.object({ outcome: z.enum(['pass', 'fail']), failedTests: z.array(z.string()) }),
    corrected: z.object({ outcome: z.enum(['pass', 'fail']), failedTests: z.array(z.string()) }),
  }),
  result: ReplayResultSchema,
  reason: z.string(),
  isDemo: z.literal(true),
});
export type RecordedRun = z.infer<typeof RecordedRunSchema>;

export const RecordedRunsResponseSchema = z.object({
  holeId: UlidSchema,
  runs: z.array(RecordedRunSchema),
});
export type RecordedRunsResponse = z.infer<typeof RecordedRunsResponseSchema>;
