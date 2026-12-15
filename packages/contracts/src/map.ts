import { z } from 'zod';
import {
  ArtifactKindSchema,
  ChallengeStatusSchema,
  ChallengeVersionKeySchema,
  EscapeKindSchema,
  EvidenceLabelSchema,
  EvidenceProvenanceSchema,
  IsoDateTimeSchema,
  LayerKindSchema,
  PathStepSchema,
  ProtectionStatusSchema,
  SafeguardKindSchema,
  UlidSchema,
} from './common.js';

export const MapSliceSchema = z.object({
  layerId: UlidSchema,
  keyName: z.string(),
  name: z.string(),
  ordinal: z.number().int(),
  kind: LayerKindSchema,
  isUsersSlice: z.boolean(),
  stoppedCount: z.number().int().min(0),
});
export type MapSlice = z.infer<typeof MapSliceSchema>;

export const MapLaneSchema = z.object({
  faultVectorId: UlidSchema,
  keyName: z.string(),
  name: z.string(),
  ordinal: z.number().int(),
  totalCount: z.number().int().min(0),
  escapeCount: z.number().int().min(0),
  summaryText: z.string(),
});
export type MapLane = z.infer<typeof MapLaneSchema>;

export const MapCellSchema = z.object({
  layerId: UlidSchema,
  faultVectorId: UlidSchema,
  passed: z.number().int().min(0),
  stopped: z.number().int().min(0),
  reached: z.number().int().min(0),
  holeShare: z.number().min(0).max(1).nullable(),
  sized: z.boolean(), // false when reached < map.minCellCount ("too few to size")
  patchedCount: z.number().int().min(0),
  demonstratedCount: z.number().int().min(0),
  observedCount: z.number().int().min(0),
  openHoleCount: z.number().int().min(0),
  protectionStatus: ProtectionStatusSchema,
  closeCallIds: z.array(UlidSchema),
});
export type MapCell = z.infer<typeof MapCellSchema>;

export const MapBeamSchema = z.object({
  fromLayerId: UlidSchema,
  toLayerId: UlidSchema,
  faultVectorId: UlidSchema,
  count: z.number().int().min(0),
  closeCallIds: z.array(UlidSchema),
});
export type MapBeam = z.infer<typeof MapBeamSchema>;

export const CatchConcentrationSchema = z.object({
  topCatcherDisplay: z.string(), // Team-only name or "one person"
  topCatcherCount: z.number().int().min(0),
  totalAttributedSaves: z.number().int().min(0),
  share: z.number().min(0).max(1),
  flagged: z.boolean(),
  reviewSharePercent: z.number().min(0).max(100).nullable(),
  caveat: z.string(),
});
export type CatchConcentration = z.infer<typeof CatchConcentrationSchema>;

export const ProtectionLostCardSchema = z.object({
  safeguardId: UlidSchema,
  holeId: UlidSchema,
  areaName: z.string(),
  faultVectorName: z.string(),
  headline: z.string(), // "<Area> · <fault vector> protection lost in the normal build"
  reason: z.string(),
  lastPassAt: IsoDateTimeSchema.nullable(),
  firstMissAt: IsoDateTimeSchema.nullable(),
  repairArtifactRef: z.string().nullable(),
  selectionDiff: z.object({
    expected: z.array(z.string()),
    selected: z.array(z.string()),
    missing: z.array(z.string()),
  }),
  isDemo: z.boolean(),
});
export type ProtectionLostCard = z.infer<typeof ProtectionLostCardSchema>;

export const MapTotalsSchema = z.object({
  recordedCloseCalls: z.number().int().min(0),
  escapes: z.number().int().min(0),
  savesByKind: z.object({
    automated: z.number().int().min(0),
    ai: z.number().int().min(0),
    human: z.number().int().min(0),
    operational: z.number().int().min(0),
  }),
  catchConcentration: CatchConcentrationSchema.nullable(),
  aiBlindSpots: z.number().int().min(0),
  agentAuthoredCount: z.number().int().min(0),
  openHoles: z.number().int().min(0),
  holesByLabel: z.object({
    patched: z.number().int().min(0),
    demonstrated: z.number().int().min(0),
    observed: z.number().int().min(0),
  }),
  incidentsWithForeshadowing: z.number().int().min(0),
});
export type MapTotals = z.infer<typeof MapTotalsSchema>;

export const MapNoticeSchema = z.enum([
  'not_enough_data',
  'recorded_only',
  'graph_unavailable',
  'budget_exhausted',
]);
export type MapNotice = z.infer<typeof MapNoticeSchema>;

export const MapModelSchema = z.object({
  projectId: z.string(),
  areaId: UlidSchema.nullable(),
  areaName: z.string().nullable(),
  windowDays: z.number().int(),
  slices: z.array(MapSliceSchema),
  lanes: z.array(MapLaneSchema),
  cells: z.array(MapCellSchema),
  beams: z.array(MapBeamSchema),
  totals: MapTotalsSchema,
  protectionLostCards: z.array(ProtectionLostCardSchema),
  notices: z.array(MapNoticeSchema),
  restrictedCount: z.number().int().min(0),
  hasDemoData: z.boolean(),
  viewerInTeam: z.boolean(),
  catchersForExcludeView: z.array(
    z.object({
      accountKey: z.string(),
      displayName: z.string(),
      saveCount: z.number().int().min(0),
    }),
  ),
  traceableCloseCalls: z
    .array(
      z.object({
        id: UlidSchema,
        consequence: z.string(),
        faultVectorId: UlidSchema.nullable(),
        faultVectorName: z.string().nullable(),
        saveLayerId: UlidSchema.nullable(),
        saveLayerName: z.string().nullable(),
        path: z.array(PathStepSchema),
        occurredAt: IsoDateTimeSchema,
        isDemo: z.boolean(),
      }),
    )
    .optional(),
});
export type MapModel = z.infer<typeof MapModelSchema>;

export const GetDefenseMapInputSchema = z.object({
  projectId: z.string().min(1).max(32),
  areaId: UlidSchema.nullable().optional(),
  faultVectorId: UlidSchema.nullable().optional(),
  windowDays: z.number().int().min(7).max(365).optional(),
  includeMinor: z.boolean().optional(),
});
export type GetDefenseMapInput = z.infer<typeof GetDefenseMapInputSchema>;

export const EvidenceEntrySchema = z.object({
  id: UlidSchema,
  label: EvidenceLabelSchema,
  provenance: EvidenceProvenanceSchema,
  ref: z.string().nullable(),
  recordedAt: IsoDateTimeSchema,
});
export type EvidenceEntry = z.infer<typeof EvidenceEntrySchema>;

export const SafeguardSummarySchema = z.object({
  id: UlidSchema,
  holeId: UlidSchema,
  kind: SafeguardKindSchema,
  identifier: z.string(),
  repoRef: z.string().nullable(),
  status: ProtectionStatusSchema,
  reason: z.string().nullable(),
  lastPassAt: IsoDateTimeSchema.nullable(),
  firstMissAt: IsoDateTimeSchema.nullable(),
  lastCheckedAt: IsoDateTimeSchema.nullable(),
  selectionDiff: z
    .object({
      expected: z.array(z.string()),
      selected: z.array(z.string()),
      missing: z.array(z.string()),
    })
    .nullable()
    .optional(),
});
export type SafeguardSummary = z.infer<typeof SafeguardSummarySchema>;

export const ChallengeExampleSchema = z.object({
  label: z.string().min(1).max(160),
  sequence: z.array(z.string().min(1).max(64)).min(1).max(20),
  expected: z.array(z.string().min(1).max(64)).max(20),
});
export type ChallengeExample = z.infer<typeof ChallengeExampleSchema>;

export const ChallengeVersionSpecSchema = z.object({
  key: ChallengeVersionKeySchema,
  expect: z.enum(['fail', 'pass']),
  intendedTests: z.array(z.string().min(1).max(512)),
});
export type ChallengeVersionSpec = z.infer<typeof ChallengeVersionSpecSchema>;

export const ChallengeSummarySchema = z.object({
  id: UlidSchema,
  holeId: UlidSchema,
  revision: z.number().int().min(1),
  ownerAccountId: z.string(),
  status: ChallengeStatusSchema,
  examples: z.array(ChallengeExampleSchema),
  versions: z.array(ChallengeVersionSpecSchema),
  scope: z.object({
    repoRef: z.string(),
    paths: z.array(z.string()),
  }),
  isDemo: z.boolean(),
  updatedAt: IsoDateTimeSchema,
});
export type ChallengeSummary = z.infer<typeof ChallengeSummarySchema>;

export const ClaimStateSchema = z.enum([
  'proposed',
  'patched',
  'demonstrated',
  'observed',
  'stale',
  'lost',
  'inconclusive',
]);
export type ClaimState = z.infer<typeof ClaimStateSchema>;

export const EvidenceFreshnessSchema = z.enum(['fresh', 'stale', 'inconclusive', 'unverified']);
export type EvidenceFreshness = z.infer<typeof EvidenceFreshnessSchema>;

export const ProtectionClaimCardSchema = z.object({
  title: z.string(),
  currentState: ClaimStateSchema,
  historicalMilestones: z.array(
    z.object({
      label: z.enum(['patched', 'demonstrated', 'observed']),
      recordedAt: IsoDateTimeSchema,
      provenance: z.string(),
    }),
  ),
  behavioralRuleRevision: z.number().int().min(1).nullable(),
  verifiedRepository: z.string().nullable(),
  verificationScope: z.enum(['normal_build', 'direct_run', 'local_attested', 'recorded', 'unverified']),
  lastVerifiedAt: IsoDateTimeSchema.nullable(),
  originalDefect: z.enum(['rejected', 'survived', 'unchecked']),
  overcorrection: z.enum(['rejected', 'survived', 'unchecked']),
  legitimateBehavior: z.enum(['preserved', 'broken', 'unchecked']),
  evidenceCompleteness: z.enum(['complete', 'partial', 'unavailable']),
  freshness: EvidenceFreshnessSchema,
  freshnessReason: z.string(),
});
export type ProtectionClaimCard = z.infer<typeof ProtectionClaimCardSchema>;

export const HoleDetailSchema = z.object({
  id: UlidSchema,
  closeCallId: UlidSchema,
  consequence: z.string(),
  layerId: UlidSchema,
  layerName: z.string(),
  areaId: UlidSchema.nullable(),
  areaName: z.string().nullable(),
  faultVectorId: UlidSchema.nullable(),
  faultVectorName: z.string().nullable(),
  artifactKind: ArtifactKindSchema,
  artifactRef: z.string().nullable(),
  patchedAt: IsoDateTimeSchema.nullable(),
  demonstratedAt: IsoDateTimeSchema.nullable(),
  observedAt: IsoDateTimeSchema.nullable(),
  evidence: z.array(EvidenceEntrySchema),
  safeguards: z.array(SafeguardSummarySchema),
  challenge: ChallengeSummarySchema.nullable(),
  pendingDrills: z.array(
    z.object({
      id: UlidSchema,
      outcome: z.string().nullable(),
      provenance: z.string().nullable(),
      completedAt: IsoDateTimeSchema.nullable(),
      confirmedBy: z.string().nullable(),
    }),
  ),
  claimCard: ProtectionClaimCardSchema.optional(),
  isDemo: z.boolean(),
});
export type HoleDetail = z.infer<typeof HoleDetailSchema>;

export const CellCaseSchema = z.object({
  closeCallId: UlidSchema,
  issueId: z.string().nullable(),
  consequence: z.string(),
  occurredAt: IsoDateTimeSchema,
  path: z.array(PathStepSchema),
  holes: z.array(HoleDetailSchema),
  replayable: z.boolean(),
  notReplayableReason: z.string().nullable(),
  isDemo: z.boolean(),
});
export type CellCase = z.infer<typeof CellCaseSchema>;

export const GetCellInputSchema = z.object({
  projectId: z.string().min(1).max(32),
  layerId: UlidSchema,
  faultVectorId: UlidSchema,
  areaId: UlidSchema.nullable().optional(),
  windowDays: z.number().int().min(7).max(365).optional(),
});
export type GetCellInput = z.infer<typeof GetCellInputSchema>;

export const GetCellResponseSchema = z.object({
  layerName: z.string(),
  faultVectorName: z.string(),
  passed: z.number().int(),
  stopped: z.number().int(),
  protectionStatus: ProtectionStatusSchema,
  cases: z.array(CellCaseSchema),
  escapes: z.array(
    z.object({
      id: UlidSchema,
      issueId: z.string().nullable(),
      kind: EscapeKindSchema,
      occurredAt: IsoDateTimeSchema,
      isDemo: z.boolean(),
    }),
  ),
  restrictedCount: z.number().int().min(0),
});
export type GetCellResponse = z.infer<typeof GetCellResponseSchema>;

export const GetExcludePersonInputSchema = z.object({
  projectId: z.string().min(1).max(32),
  catcherKey: z.string().min(1).max(128),
  windowDays: z.number().int().min(7).max(365).optional(),
});
export type GetExcludePersonInput = z.infer<typeof GetExcludePersonInputSchema>;

export const GetExcludePersonResponseSchema = z.object({
  catcherDisplay: z.string(),
  totalSavesByCatcher: z.number().int().min(0),
  byFaultVector: z.array(
    z.object({
      faultVectorId: UlidSchema,
      faultVectorName: z.string(),
      savesByCatcher: z.number().int().min(0),
      noOtherRecordedDefenseAfter: z.number().int().min(0),
      closeCallIds: z.array(UlidSchema),
    }),
  ),
  disclaimer: z.string(),
});
export type GetExcludePersonResponse = z.infer<typeof GetExcludePersonResponseSchema>;

export const RecordOwnerConfirmationInputSchema = z.object({
  holeId: UlidSchema,
  label: z.enum(['patched', 'observed']),
  safeguardKind: SafeguardKindSchema.optional(),
  safeguardIdentifier: z.string().min(1).max(512).optional(),
  repoRef: z.string().max(255).nullable().optional(),
  ref: z.string().max(255).nullable().optional(),
});
export type RecordOwnerConfirmationInput = z.infer<typeof RecordOwnerConfirmationInputSchema>;

export const GadgetSummarySchema = z.object({
  projectId: z.string(),
  windowDays: z.number().int(),
  recordedCloseCalls: z.number().int().min(0),
  escapes: z.number().int().min(0),
  openHoles: z.number().int().min(0),
  protectionLostCount: z.number().int().min(0),
  protectionLostAlerts: z.array(ProtectionLostCardSchema),
  notEnoughData: z.boolean(),
  hasDemoData: z.boolean(),
});
export type GadgetSummary = z.infer<typeof GadgetSummarySchema>;

export const PageCloseCallsResponseSchema = z.object({
  pageId: z.string(),
  closeCalls: z.array(
    z.object({
      id: UlidSchema,
      consequence: z.string(),
      faultVectorName: z.string().nullable(),
      saveLayerName: z.string().nullable(),
      occurredAt: IsoDateTimeSchema,
      protectionStatus: ProtectionStatusSchema.optional(),
      isDemo: z.boolean(),
    }),
  ),
  restrictedCount: z.number().int().min(0),
});
export type PageCloseCallsResponse = z.infer<typeof PageCloseCallsResponseSchema>;

export const MacroMapResponseSchema = z.object({
  mode: z.enum(['map_summary', 'design_checklist']),
  projectId: z.string().nullable(),
  areaName: z.string().nullable(),
  summary: GadgetSummarySchema.nullable(),
  checklistItems: z.array(
    z.object({
      holeId: UlidSchema,
      text: z.string(),
      faultVectorName: z.string().nullable(),
      patchedAt: IsoDateTimeSchema.nullable(),
      observedAt: IsoDateTimeSchema.nullable(),
      isDemo: z.boolean(),
    }),
  ),
});
export type MacroMapResponse = z.infer<typeof MacroMapResponseSchema>;
