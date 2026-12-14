import { z } from 'zod';
import { AccountRoleSchema, AccountStateSchema, LayerKindSchema, UlidSchema } from './common.js';

export const DEFAULT_SETTINGS = {
  'llm.dailyCalls.small': 500,
  'llm.dailyCalls.large': 50,
  'detection.minConfidence': 0.6,
  'map.windowDays': 90,
  'map.minCellCount': 3,
  'map.minMapCount': 5,
  'map.concentrationThreshold': 0.5,
  'crossTeam.minGroupSize': 5,
  'team.definition': 'browse',
  'callbacks.requireLeadApproval': true,
  'callbacks.deliverAsWorkItem': false,
  'replay.dailyCapPerRepo': 10,
  'graph.sharedRepoQueryKey': '',
  'monthly.confluenceSpaceId': '',
} as const;

export const LayerConfigSchema = z.object({
  id: UlidSchema,
  projectId: z.string(),
  keyName: z.string().min(1).max(32),
  name: z.string().min(1).max(64),
  ordinal: z.number().int().min(1),
  kind: LayerKindSchema,
  active: z.boolean(),
});
export type LayerConfig = z.infer<typeof LayerConfigSchema>;

export const FaultVectorConfigSchema = z.object({
  id: UlidSchema,
  projectId: z.string(),
  keyName: z.string().min(1).max(32),
  name: z.string().min(1).max(64),
  ordinal: z.number().int().min(1),
  active: z.boolean(),
});
export type FaultVectorConfig = z.infer<typeof FaultVectorConfigSchema>;

export const AreaConfigSchema = z.object({
  id: UlidSchema,
  projectId: z.string().min(1).max(32),
  name: z.string().min(1).max(80),
  jiraComponentId: z.string().max(32).nullable(),
  paths: z.array(z.string().max(255)),
});
export type AreaConfig = z.infer<typeof AreaConfigSchema>;

export const AccountMappingSchema = z.object({
  accountId: z.string().min(1).max(128),
  projectId: z.string(),
  role: AccountRoleSchema,
  state: AccountStateSchema,
  confirmedBy: z.string().nullable(),
  confirmedAt: z.string().nullable(),
});
export type AccountMapping = z.infer<typeof AccountMappingSchema>;

export const SettingsValuesSchema = z.object({
  llmDailyCallsSmall: z.number().int().min(0).max(100000).default(500),
  llmDailyCallsLarge: z.number().int().min(0).max(10000).default(50),
  detectionMinConfidence: z.number().min(0).max(1).default(0.6),
  mapWindowDays: z.number().int().min(7).max(365).default(90),
  mapMinCellCount: z.number().int().min(1).max(50).default(3),
  mapMinMapCount: z.number().int().min(1).max(100).default(5),
  mapConcentrationThreshold: z.number().min(0.1).max(1).default(0.5),
  crossTeamMinGroupSize: z.number().int().min(5).max(100).default(5),
  teamDefinition: z.string().min(1).max(128).default('browse'),
  callbacksRequireLeadApproval: z.boolean().default(true),
  callbacksDeliverAsWorkItem: z.boolean().default(false),
  replayDailyCapPerRepo: z.number().int().min(0).max(100).default(10),
  graphSharedRepoQueryKey: z.string().max(128).default(''),
  monthlyConfluenceSpaceId: z.string().max(64).default(''),
  areaSubscriptions: z.array(z.string().max(80)).default([]),
});
export type SettingsValues = z.infer<typeof SettingsValuesSchema>;

export const GetSettingsResponseSchema = z.object({
  scopeKey: z.string(),
  values: SettingsValuesSchema,
  layers: z.array(LayerConfigSchema),
  faultVectors: z.array(FaultVectorConfigSchema),
  areas: z.array(AreaConfigSchema),
  accounts: z.array(AccountMappingSchema),
  llmBudgetExhausted: z.boolean(),
});
export type GetSettingsResponse = z.infer<typeof GetSettingsResponseSchema>;

// Zod 4 applies defaults even to omitted fields of .partial(). Strip them on
// writes so changing a budget cannot silently reset team access or approvals.
const settingsFields = SettingsValuesSchema.shape;
const SettingsPatchSchema = z
  .object(
    Object.fromEntries(
      Object.entries(settingsFields).map(([name, schema]) => [name, schema.unwrap()]),
    ) as {
      [K in keyof typeof settingsFields]: ReturnType<(typeof settingsFields)[K]['unwrap']>;
    },
  )
  .partial();

export const UpdateSettingsInputSchema = z.object({
  scopeKey: z.string().min(1).max(64).default('site'),
  values: SettingsPatchSchema.optional(),
  layers: z.array(LayerConfigSchema).optional(),
  faultVectors: z.array(FaultVectorConfigSchema).optional(),
  areas: z
    .array(
      z.object({
        id: UlidSchema.optional(),
        projectId: z.string().min(1).max(32),
        name: z.string().min(1).max(80),
        jiraComponentId: z.string().max(32).nullable().optional(),
        paths: z.array(z.string().max(255)).default([]),
      }),
    )
    .optional(),
  accountDecision: z
    .object({
      accountId: z.string().min(1).max(128),
      projectId: z.string().default(''),
      role: AccountRoleSchema,
      state: AccountStateSchema,
    })
    .optional(),
});
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsInputSchema>;
