import { z } from 'zod';

export const UlidSchema = z.string().min(1).max(26);
export const IsoDateTimeSchema = z.string().min(10).max(40);
export const SourceRefSchema = z.string().min(1).max(255);
export const AccountIdSchema = z.string().min(1).max(128);

export const ImpactClassSchema = z.enum([
  'customer',
  'money',
  'data',
  'security',
  'outage',
  'minor',
]);
export type ImpactClass = z.infer<typeof ImpactClassSchema>;

export const CloseCallStatusSchema = z.enum(['suggested', 'confirmed', 'dismissed', 'merged']);
export type CloseCallStatus = z.infer<typeof CloseCallStatusSchema>;

export const CloseCallOriginSchema = z.enum([
  'explicit',
  'silent',
  'manual',
  'agent',
  'backfill',
]);
export type CloseCallOrigin = z.infer<typeof CloseCallOriginSchema>;

export const SignalKindSchema = z.enum([
  'thanks',
  'prefix',
  'bug_before_release',
  'revert',
  'rollback',
  'hotfix',
  'silent_review',
  'silent_ci',
  'silent_design',
  'silent_staging',
  'manual',
  'mcp',
]);
export type SignalKind = z.infer<typeof SignalKindSchema>;

export const ProductSchema = z.enum(['jira', 'confluence', 'bitbucket', 'mcp']);
export type Product = z.infer<typeof ProductSchema>;

export const LayerKindSchema = z.enum(['automated', 'ai', 'human', 'operational']);
export type LayerKind = z.infer<typeof LayerKindSchema>;

export const LayerOutcomeSchema = z.enum(['passed', 'stopped', 'not_applicable', 'unknown']);
export type LayerOutcome = z.infer<typeof LayerOutcomeSchema>;

export const PathStepSchema = z.object({
  layerId: UlidSchema,
  outcome: LayerOutcomeSchema,
});
export type PathStep = z.infer<typeof PathStepSchema>;

export const EscapeKindSchema = z.enum(['incident', 'customer_bug']);
export type EscapeKind = z.infer<typeof EscapeKindSchema>;

export const ClueKindSchema = z.enum(['path', 'symbol', 'endpoint', 'table']);
export type ClueKind = z.infer<typeof ClueKindSchema>;

export const AccountRoleSchema = z.enum(['coding_agent', 'ai_reviewer']);
export type AccountRole = z.infer<typeof AccountRoleSchema>;

export const AccountStateSchema = z.enum(['suggested', 'confirmed', 'rejected']);
export type AccountState = z.infer<typeof AccountStateSchema>;

export const ArtifactKindSchema = z.enum([
  'test_work_item',
  'guardrail',
  'checklist_item',
  'check_work_item',
]);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

export const SafeguardKindSchema = z.enum(['test', 'rule', 'check']);
export type SafeguardKind = z.infer<typeof SafeguardKindSchema>;

export const EvidenceLabelSchema = z.enum(['patched', 'demonstrated', 'observed']);
export type EvidenceLabel = z.infer<typeof EvidenceLabelSchema>;

export const EvidenceProvenanceSchema = z.enum([
  'ci_confirmed',
  'attested',
  'owner_confirmed',
  'served',
  'repo_file',
  'reviewer_citation',
  'test_failure',
  'recorded',
]);
export type EvidenceProvenance = z.infer<typeof EvidenceProvenanceSchema>;

export const ProtectionStatusSchema = z.enum([
  'protected',
  'protection_lost',
  'needs_recheck',
  'inconclusive',
  'unverified',
]);
export type ProtectionStatus = z.infer<typeof ProtectionStatusSchema>;

export const ChallengeStatusSchema = z.enum([
  'active',
  'disputed',
  'needs_owner_review',
  'retired',
]);
export type ChallengeStatus = z.infer<typeof ChallengeStatusSchema>;

export const ChallengeVersionKeySchema = z.enum(['original', 'overcorrection', 'corrected']);
export type ChallengeVersionKey = z.infer<typeof ChallengeVersionKeySchema>;

export const FireDrillStatusSchema = z.enum(['issued', 'completed', 'rejected', 'expired']);
export type FireDrillStatus = z.infer<typeof FireDrillStatusSchema>;

export const FireDrillOutcomeSchema = z.enum(['demonstrated', 'failed', 'inconclusive']);
export type FireDrillOutcome = z.infer<typeof FireDrillOutcomeSchema>;

export const ReplayPathSchema = z.enum(['normal', 'direct', 'local']);
export type ReplayPath = z.infer<typeof ReplayPathSchema>;

export const ReplayResultSchema = z.enum(['queued', 'pass', 'miss', 'inconclusive']);
export type ReplayResult = z.infer<typeof ReplayResultSchema>;

export const GuardrailStatusSchema = z.enum(['draft', 'approved', 'retired']);
export type GuardrailStatus = z.infer<typeof GuardrailStatusSchema>;

export const RuleCheckVerdictSchema = z.enum([
  'improved',
  'trade_off',
  'no_improvement',
  'incomplete',
]);
export type RuleCheckVerdict = z.infer<typeof RuleCheckVerdictSchema>;

export const CallbackStatusSchema = z.enum(['draft', 'approved', 'sent', 'withdrawn']);
export type CallbackStatus = z.infer<typeof CallbackStatusSchema>;

export const CallbackResponseSchema = z.enum(['adopt', 'adapt', 'ask']);
export type CallbackResponse = z.infer<typeof CallbackResponseSchema>;

export const ExposureAppliesVerdictSchema = z.enum(['yes', 'no', 'unknown']);
export type ExposureAppliesVerdict = z.infer<typeof ExposureAppliesVerdictSchema>;

export const ExposureFitVerdictSchema = z.enum([
  'fits',
  'conflicts',
  'unknown',
  'no_fix_proposed',
]);
export type ExposureFitVerdict = z.infer<typeof ExposureFitVerdictSchema>;

export const ContrastPairStatusSchema = z.enum([
  'proposed',
  'receiver_approved',
  'source_accepted',
  'disputed',
]);
export type ContrastPairStatus = z.infer<typeof ContrastPairStatusSchema>;

export const JobStatusSchema = z.enum(['queued', 'running', 'done', 'failed']);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const LlmTierSchema = z.enum(['small', 'large']);
export type LlmTier = z.infer<typeof LlmTierSchema>;

export const DemoBatchStatusSchema = z.enum([
  'loading',
  'ready',
  'resetting',
  'removing',
  'removed',
  'failed',
]);
export type DemoBatchStatus = z.infer<typeof DemoBatchStatusSchema>;

export const DEFAULT_LAYERS = [
  { keyName: 'design_review', name: 'Design review', ordinal: 1, kind: 'human' as const },
  { keyName: 'tests', name: 'Tests', ordinal: 2, kind: 'automated' as const },
  { keyName: 'ci', name: 'CI checks', ordinal: 3, kind: 'automated' as const },
  { keyName: 'ai_review', name: 'AI review', ordinal: 4, kind: 'ai' as const },
  { keyName: 'human_review', name: 'Human review', ordinal: 5, kind: 'human' as const },
  { keyName: 'qa', name: 'QA', ordinal: 6, kind: 'human' as const },
  { keyName: 'staging', name: 'Staging', ordinal: 7, kind: 'operational' as const },
  { keyName: 'monitoring', name: 'Monitoring', ordinal: 8, kind: 'operational' as const },
] as const;

export const DEFAULT_FAULT_VECTORS = [
  { keyName: 'retry_idempotency', name: 'Retry & idempotency', ordinal: 1 },
  { keyName: 'concurrency_locking', name: 'Concurrency & locking', ordinal: 2 },
  { keyName: 'auth_tenant', name: 'Auth & tenant boundaries', ordinal: 3 },
  { keyName: 'schema_migration', name: 'Schema & migrations', ordinal: 4 },
  { keyName: 'null_edge', name: 'Null & edge states', ordinal: 5 },
  { keyName: 'config_drift', name: 'Config & environment drift', ordinal: 6 },
  { keyName: 'other', name: 'Other', ordinal: 7 },
] as const;
