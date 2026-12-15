import { z } from 'zod';
import {
  EvidenceProvenanceSchema,
  IsoDateTimeSchema,
  ProtectionStatusSchema,
  UlidSchema,
} from './common.js';
import { ChallengeExampleSchema } from './map.js';

// ── #3 & #14: Interactive Counterexample Discovery & Multi-Domain Playground ──

export const PlaygroundDomainSchema = z.enum(['payments', 'inventory', 'scheduling']);
export type PlaygroundDomain = z.infer<typeof PlaygroundDomainSchema>;

export const PlaygroundVariantSchema = z.enum(['original', 'overcorrection', 'corrected']);
export type PlaygroundVariant = z.infer<typeof PlaygroundVariantSchema>;

export const CounterexampleSearchInputSchema = z.object({
  domain: PlaygroundDomainSchema.default('payments'),
  variant: PlaygroundVariantSchema.default('original'),
  selectedAssertions: z.array(z.string().min(1).max(64)).max(12),
  maxLength: z.number().int().min(2).max(6).default(6),
});
export type CounterexampleSearchInput = z.infer<typeof CounterexampleSearchInputSchema>;

export const CounterexampleAssertionCheckSchema = z.object({
  id: z.string(),
  label: z.string(),
  selected: z.boolean(),
  passed: z.boolean(),
  detail: z.string(),
});
export type CounterexampleAssertionCheck = z.infer<typeof CounterexampleAssertionCheckSchema>;

export const CounterexampleSearchResultSchema = z.object({
  domain: PlaygroundDomainSchema,
  domainTitle: z.string(),
  variant: PlaygroundVariantSchema,
  variantLabel: z.string(),
  modelLabel: z.literal('Built-in model (not your code)'),
  realRepoPath: z.string(),
  crossTeamException: z.string(),
  found: z.boolean(),
  fooledSelectedAssertions: z.boolean(),
  counterexampleSequence: z.array(z.string()).nullable(),
  expectedSummary: z.string().nullable(),
  actualSummary: z.string().nullable(),
  expectedLedger: z.array(z.string()).nullable(),
  actualLedger: z.array(z.string()).nullable(),
  assertionChecks: z.array(CounterexampleAssertionCheckSchema),
  explanation: z.string(),
  searchedSequences: z.number().int().min(0),
  maxSequenceLength: z.number().int().min(1),
  unseenValidationPassed: z.number().int().min(0),
  unseenValidationTotal: z.number().int().min(0),
  boundsStatement: z.string(),
});
export type CounterexampleSearchResult = z.infer<typeof CounterexampleSearchResultSchema>;

// #12 ProtectionClaimCard schemas live in map.ts to avoid circular imports.

// ── #6: Protection Loss Investigation ──

export const LossMechanismSchema = z.enum([
  'discovery_gap',
  'assertion_weakened',
  'control_broken',
  'none',
]);
export type LossMechanism = z.infer<typeof LossMechanismSchema>;

export const RevisionReplayPointSchema = z.object({
  id: z.string(),
  commitSha: z.string(),
  recordedAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema.optional(),
  challengeRevision: z.number().int().min(1).optional(),
  repoRef: z.string().nullable().optional(),
  normalBuildPassed: z.boolean().nullable(),
  ordinaryBuildState: z.enum(['SUCCESSFUL', 'FAILED', 'STOPPED']).nullable().optional(),
  ordinaryTotalCases: z.number().int().min(0).nullable().optional(),
  ordinaryPassedCases: z.number().int().min(0).nullable().optional(),
  ordinarySkippedCases: z.number().int().min(0).nullable().optional(),
  challengeResult: z.enum(['pass', 'miss', 'inconclusive', 'unevaluated']),
  path: z.enum(['normal', 'direct', 'local']),
  testsSelected: z.array(z.string()),
  expectedTests: z.array(z.string()),
  originalOutcome: z.enum(['pass', 'fail', 'unchecked']),
  overcorrectionOutcome: z.enum(['pass', 'fail', 'unchecked']),
  correctedOutcome: z.enum(['pass', 'fail', 'unchecked']),
  explanation: z.string(),
  provenance: z.string(),
});
export type RevisionReplayPoint = z.infer<typeof RevisionReplayPointSchema>;

export const ProtectionTransitionIntervalSchema = z.object({
  kind: z.enum(['lost', 'restored']),
  fromCommit: z.string().nullable(),
  toCommit: z.string(),
  exactTransition: z.boolean(),
  unevaluatedGapCount: z.number().int().min(0),
  mechanism: LossMechanismSchema,
  summary: z.string(),
});
export type ProtectionTransitionInterval = z.infer<typeof ProtectionTransitionIntervalSchema>;

export const ProtectionLossInvestigationSchema = z.object({
  holeId: UlidSchema,
  areaName: z.string().nullable(),
  faultVectorName: z.string().nullable(),
  challengeRevision: z.number().int().min(1).nullable().optional(),
  headline: z.string(),
  narrative: z.string(),
  mechanism: LossMechanismSchema,
  revisions: z.array(RevisionReplayPointSchema),
  priorRevisionRevisions: z.array(RevisionReplayPointSchema).optional(),
  transitions: z.array(ProtectionTransitionIntervalSchema),
  hasMultipleTransitions: z.boolean(),
  repairArtifactRef: z.string().nullable(),
  isDemo: z.boolean(),
});
export type ProtectionLossInvestigation = z.infer<typeof ProtectionLossInvestigationSchema>;

// ── #2: Cross-Team Executable Safety Knowledge Matrix ──

export const VerificationOutcomeSchema = z.enum(['passed', 'failed', 'unverified', 'inconclusive']);
export type VerificationOutcome = z.infer<typeof VerificationOutcomeSchema>;

export const TeamVerificationCellSchema = z.object({
  projectId: z.string(),
  teamLabel: z.string(),
  outcome: VerificationOutcomeSchema,
  provenance: z.enum(['ci_confirmed', 'attested', 'recorded', 'unverified']),
  challengeRevision: z.number().int().min(1),
  verifiedAt: IsoDateTimeSchema.nullable(),
  sharedApproved: z.boolean(),
  viewerCanInspectDetails: z.boolean(),
  commitSha: z.string().nullable(),
});
export type TeamVerificationCell = z.infer<typeof TeamVerificationCellSchema>;

export const CrossTeamVerificationMatrixSchema = z.object({
  challengeId: UlidSchema,
  challengeRevision: z.number().int().min(1),
  areaName: z.string().nullable(),
  teams: z.array(z.object({ projectId: z.string(), teamLabel: z.string() })),
  rows: z.array(
    z.object({
      exampleIndex: z.number().int().min(0),
      exampleLabel: z.string(),
      sequence: z.array(z.string()),
      expected: z.array(z.string()),
      cells: z.array(TeamVerificationCellSchema),
    }),
  ),
  isDemo: z.boolean(),
});
export type CrossTeamVerificationMatrix = z.infer<typeof CrossTeamVerificationMatrixSchema>;

export const RecordTeamVerificationInputSchema = z.object({
  challengeId: UlidSchema,
  projectId: z.string().min(1).max(32),
  exampleIndex: z.number().int().min(0).max(20),
  outcome: VerificationOutcomeSchema,
  provenance: z.enum(['ci_confirmed', 'attested', 'recorded']).default('attested'),
  repoRef: z.string().max(255).nullable().optional(),
  commitSha: z.string().max(64).nullable().optional(),
  sharedApproved: z.boolean().default(false),
});
export type RecordTeamVerificationInput = z.infer<typeof RecordTeamVerificationInputSchema>;

// ── #9: Confluence Decision Drift Detection ──

export const DecisionDriftClassificationSchema = z.enum([
  'substantive',
  'editorial',
  'pending_review',
]);
export type DecisionDriftClassification = z.infer<typeof DecisionDriftClassificationSchema>;

export const DecisionDriftEventSchema = z.object({
  id: UlidSchema,
  sourceRef: z.string(),
  pageTitle: z.string().nullable(),
  pageVersion: z.number().int().nullable(),
  challengeId: UlidSchema.nullable(),
  holeId: UlidSchema.nullable(),
  projectId: z.string(),
  classification: DecisionDriftClassificationSchema,
  proposedSummary: z.string().max(500),
  proposedExamples: z.array(ChallengeExampleSchema).nullable(),
  status: z.enum(['pending_review', 'editorial_dismissed', 'revision_approved']),
  reviewedBy: z.string().nullable(),
  reviewedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
});
export type DecisionDriftEvent = z.infer<typeof DecisionDriftEventSchema>;

export const ReviewDecisionDriftInputSchema = z.object({
  driftId: UlidSchema,
  action: z.enum(['confirm_editorial', 'approve_revision']),
  revisedExamples: z.array(ChallengeExampleSchema).min(1).max(6).optional(),
});
export type ReviewDecisionDriftInput = z.infer<typeof ReviewDecisionDriftInputSchema>;

// ── #4: Live Organizational Dependency Intelligence ──

export const DependencyDirectnessSchema = z.enum([
  'direct_graph',
  'area_clue_fallback',
  'subscription',
]);
export type DependencyDirectness = z.infer<typeof DependencyDirectnessSchema>;

export const DependencyNodeSchema = z.object({
  id: z.string(),
  kind: z.enum(['near_miss', 'area', 'service', 'open_work', 'policy', 'revised_rule']),
  label: z.string(),
  status: ProtectionStatusSchema.nullable(),
  projectId: z.string().nullable(),
  recordRef: z.string().nullable(),
  isDemo: z.boolean(),
});
export type DependencyNode = z.infer<typeof DependencyNodeSchema>;

export const DependencyEdgeSchema = z.object({
  fromId: z.string(),
  toId: z.string(),
  directness: DependencyDirectnessSchema,
  whyItMatters: z.string(),
  supportingRecordRef: z.string().nullable(),
  affectedSafeguardStatus: ProtectionStatusSchema.nullable(),
  recommendedNextAction: z.string(),
});
export type DependencyEdge = z.infer<typeof DependencyEdgeSchema>;

export const OpenWorkAtRiskSchema = z.object({
  issueKey: z.string(),
  summary: z.string(),
  projectId: z.string(),
  areaName: z.string(),
  safeguardStatus: ProtectionStatusSchema,
  directness: DependencyDirectnessSchema,
  whyItMatters: z.string(),
  recommendedNextAction: z.string(),
});
export type OpenWorkAtRisk = z.infer<typeof OpenWorkAtRiskSchema>;

export const DependencyIntelligenceResponseSchema = z.object({
  projectId: z.string(),
  graphAvailable: z.boolean(),
  graphFallbackNotice: z.string().nullable(),
  nodes: z.array(DependencyNodeSchema),
  edges: z.array(DependencyEdgeSchema),
  openWorkAtRisk: z.array(OpenWorkAtRiskSchema),
  restrictedCount: z.number().int().min(0),
  hasDemoData: z.boolean(),
});
export type DependencyIntelligenceResponse = z.infer<typeof DependencyIntelligenceResponseSchema>;

// ── #11: Live Incident Reconstruction Timeline ──

export const TimelineEventKindSchema = z.enum([
  'near_miss_confirmed',
  'safeguard_introduced',
  'challenge_demonstrated',
  'config_changed',
  'protection_lost',
  'exception_identified',
  'challenge_revised',
  'independent_catch',
]);
export type TimelineEventKind = z.infer<typeof TimelineEventKindSchema>;

export const PatternTimelineEventSchema = z.object({
  id: z.string(),
  occurredAt: IsoDateTimeSchema,
  kind: TimelineEventKindSchema,
  title: z.string(),
  description: z.string(),
  faultVectorName: z.string().nullable(),
  defenseLayerName: z.string().nullable(),
  safeguardStatusAtPoint: ProtectionStatusSchema,
  isCurrent: z.boolean(),
  isDemo: z.boolean(),
});
export type PatternTimelineEvent = z.infer<typeof PatternTimelineEventSchema>;

export const PatternTimelineResponseSchema = z.object({
  projectId: z.string(),
  faultVectorName: z.string().nullable(),
  events: z.array(PatternTimelineEventSchema),
  currentStatus: ProtectionStatusSchema,
  historicalMilestones: z.array(
    z.object({
      label: z.string(),
      occurredAt: IsoDateTimeSchema,
    }),
  ),
  hasDemoData: z.boolean(),
});
export type PatternTimelineResponse = z.infer<typeof PatternTimelineResponseSchema>;

// ── #13: Privacy & Explainability Inspection ("What Close Call knows") ──

export const PrivacyHandlingRowSchema = z.object({
  information: z.string(),
  handling: z.string(),
  verified: z.boolean(),
});
export type PrivacyHandlingRow = z.infer<typeof PrivacyHandlingRowSchema>;

export const PrivacyInspectionResponseSchema = z.object({
  viewerInTeam: z.boolean(),
  accessibleSourcesCount: z.number().int().min(0),
  restrictedSourcesCount: z.number().int().min(0),
  deidentifiedLessonsCount: z.number().int().min(0),
  rows: z.array(PrivacyHandlingRowSchema),
  viewerAccessSummary: z.string(),
});
export type PrivacyInspectionResponse = z.infer<typeof PrivacyInspectionResponseSchema>;

// ── #16: Live Integration Readiness ──

export const ReadinessStatusValueSchema = z.enum([
  'verified',
  'configured',
  'ready',
  'available',
  'fallback_active',
  'setup_required',
  'unknown',
  'optional',
]);
export type ReadinessStatusValue = z.infer<typeof ReadinessStatusValueSchema>;

export const ReadinessCapabilitySchema = z.object({
  key: z.string(),
  label: z.string(),
  status: ReadinessStatusValueSchema,
  explanation: z.string(),
  recoveryAction: z.string().nullable(),
  owner: z.string().optional(),
  docsPath: z.string().nullable().optional(),
});
export type ReadinessCapability = z.infer<typeof ReadinessCapabilitySchema>;

export const ReadinessResponseSchema = z.object({
  capabilities: z.array(ReadinessCapabilitySchema),
  hasDemoData: z.boolean(),
  hasRealRecords: z.boolean(),
});
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;

// ── #7 & #8: Rovo Investigation & IDE MCP Memory Actions ──

export const ActionInvestigateChangeRiskInputSchema = z.object({
  projectKey: z.string().max(32).optional(),
  area: z.string().max(80).optional(),
  query: z.string().min(1).max(600),
  proposedChange: z.string().max(600).optional(),
});
export type ActionInvestigateChangeRiskInput = z.infer<
  typeof ActionInvestigateChangeRiskInputSchema
>;

export const ActionQueryOrgMemoryInputSchema = z.object({
  question: z.string().max(600).optional(),
  file: z.string().max(255).optional(),
  area: z.string().max(80).optional(),
  repo: z.string().max(255).optional(),
  projectKey: z.string().max(32).optional(),
});
export type ActionQueryOrgMemoryInput = z.infer<typeof ActionQueryOrgMemoryInputSchema>;

// ── Package 5: Blind Challenge Mode (Observable-evidence diagnosis) ──

export const BlindInterpretationSchema = z.enum([
  'no_loss_harmless_change',
  'discovery_gap',
  'assertion_weakened',
  'overcorrection_detected',
  'revalidation_required',
  'inconclusive',
  'protection_demonstrated',
]);
export type BlindInterpretation = z.infer<typeof BlindInterpretationSchema>;

export const BlindEvidenceSourceSchema = z.enum([
  'built_in_model',
  'recorded_example',
  'live_repository_run',
]);
export type BlindEvidenceSource = z.infer<typeof BlindEvidenceSourceSchema>;

export const BlindObservableEvidenceSchema = z.object({
  normalBuildPassed: z.boolean(),
  expectedTests: z.array(z.string()),
  selectedTests: z.array(z.string()),
  originalOutcome: z.enum(['pass', 'fail', 'error', 'missing']),
  overcorrectionOutcome: z.enum(['pass', 'fail', 'error', 'missing']),
  correctedOutcome: z.enum(['pass', 'fail', 'error', 'missing']),
  directOriginalOutcome: z.enum(['pass', 'fail', 'error', 'missing']).nullable().optional(),
  patchError: z.boolean().optional(),
  reportIncomplete: z.boolean().optional(),
  specChangeClassification: z.enum(['none', 'editorial', 'substantive']).optional(),
  proposedFixRejectedValidException: z.boolean().optional(),
});
export type BlindObservableEvidence = z.infer<typeof BlindObservableEvidenceSchema>;

// ── Package 9: Protection Effectiveness inside the Defense Map ──

export const EffectivenessMeasureSchema = z.object({
  key: z.enum([
    'confirmed_close_calls',
    'safeguards_introduced',
    'independently_demonstrated',
    'subsequent_observed_catches',
    'current_losses',
    'awaiting_revalidation',
    'unverified_lessons',
  ]),
  label: z.string(),
  count: z.number().int().min(0),
  denominator: z.number().int().min(0).nullable(),
  unit: z.string(),
  note: z.string(),
});
export type EffectivenessMeasure = z.infer<typeof EffectivenessMeasureSchema>;

export const EffectivenessActionSchema = z.enum(['inspect', 'verify', 'repair', 'revalidate']);
export type EffectivenessAction = z.infer<typeof EffectivenessActionSchema>;

export const EffectivenessSafeguardRowSchema = z.object({
  rowId: z.string(),
  closeCallId: z.string(),
  holeId: z.string().nullable(),
  safeguardId: z.string().nullable(),
  areaName: z.string(),
  faultVectorName: z.string(),
  consequence: z.string(),
  safeguardIdentifier: z.string().nullable(),
  artifactRef: z.string().nullable(),
  historicalMilestones: z.object({
    patched: z.boolean(),
    demonstrated: z.boolean(),
    observed: z.boolean(),
    observedCatchCount: z.number().int().min(0),
  }),
  currentStatus: ProtectionStatusSchema,
  unresolvedGapAgeDays: z.number().int().min(0).nullable(),
  recommendedAction: EffectivenessActionSchema,
  recommendedActionLabel: z.string(),
  isDemo: z.boolean(),
});
export type EffectivenessSafeguardRow = z.infer<typeof EffectivenessSafeguardRowSchema>;

export const HumanDependentPatternSchema = z.object({
  areaName: z.string(),
  faultVectorName: z.string(),
  closeCallCount: z.number().int().min(0),
  humanStopCount: z.number().int().min(0),
  automatedStopCount: z.number().int().min(0),
  suppressed: z.boolean(),
  suppressionNotice: z.string().nullable(),
});
export type HumanDependentPattern = z.infer<typeof HumanDependentPatternSchema>;

export const ProtectionEffectivenessResponseSchema = z.object({
  projectId: z.string(),
  windowDays: z.number().int().min(1),
  demoExcluded: z.boolean(),
  hasDemoData: z.boolean(),
  restrictedCount: z.number().int().min(0),
  nonExclusiveNote: z.string(),
  measures: z.array(EffectivenessMeasureSchema),
  recurringHumanDependentPatterns: z.array(HumanDependentPatternSchema),
  rows: z.array(EffectivenessSafeguardRowSchema),
});
export type ProtectionEffectivenessResponse = z.infer<
  typeof ProtectionEffectivenessResponseSchema
>;

// Re-export helper type used by callers
export type ProvenanceKind = z.infer<typeof EvidenceProvenanceSchema>;
