import { migrationRunner } from '@forge/sql';
import { DEFAULT_FAULT_VECTORS, DEFAULT_LAYERS } from '@close-call/contracts';
import type { DbClient } from './db';

export interface MigrationDef {
  name: string;
  statement: string;
}

/**
 * Numbered migrations for all tables in IMPLEMENTATION_PLAN.md sections 2.2 - 2.5.
 * Never edit a shipped migration; append new migrations only.
 * Indexes are placed inside CREATE TABLE statements so migrationRunner never times out.
 * Deliberately NO column anywhere for who introduced a problem.
 */
export const CORE_MIGRATIONS: MigrationDef[] = [
  {
    name: 'v001_create_close_calls',
    statement: `CREATE TABLE IF NOT EXISTS close_calls (
      id VARCHAR(26) PRIMARY KEY,
      project_id VARCHAR(32) NOT NULL,
      issue_id VARCHAR(32) NULL,
      area_id VARCHAR(26) NULL,
      fault_vector_id VARCHAR(26) NULL,
      consequence VARCHAR(280) NOT NULL,
      impact_class VARCHAR(16) NOT NULL,
      save_layer_id VARCHAR(26) NULL,
      path JSON NOT NULL,
      status VARCHAR(16) NOT NULL,
      visible_to VARCHAR(128) NULL,
      origin VARCHAR(16) NOT NULL,
      agent_authored BOOLEAN NOT NULL DEFAULT FALSE,
      ai_review_passed BOOLEAN NULL,
      confidence DECIMAL(4,3) NULL,
      merged_into VARCHAR(26) NULL,
      occurred_at DATETIME(3) NOT NULL,
      confirmed_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      INDEX idx_cc_project (project_id, status, occurred_at),
      INDEX idx_cc_area (area_id, fault_vector_id),
      INDEX idx_cc_issue (issue_id),
      INDEX idx_cc_visible (visible_to, status)
    )`,
  },
  {
    name: 'v002_create_signals',
    statement: `CREATE TABLE IF NOT EXISTS signals (
      id VARCHAR(26) PRIMARY KEY,
      close_call_id VARCHAR(26) NULL,
      kind VARCHAR(32) NOT NULL,
      product VARCHAR(16) NOT NULL,
      source_ref VARCHAR(255) NOT NULL,
      content_hash CHAR(64) NULL,
      actor_account_id VARCHAR(128) NULL,
      occurred_at DATETIME(3) NOT NULL,
      details JSON NULL,
      created_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_signal (source_ref, kind, content_hash),
      INDEX idx_sig_cc (close_call_id)
    )`,
  },
  {
    name: 'v003_create_reports',
    statement: `CREATE TABLE IF NOT EXISTS reports (
      id VARCHAR(26) PRIMARY KEY,
      close_call_id VARCHAR(26) NOT NULL,
      catcher_account_id VARCHAR(128) NULL,
      catcher_hidden BOOLEAN NOT NULL DEFAULT FALSE,
      confidential BOOLEAN NOT NULL DEFAULT FALSE,
      reporter_account_id VARCHAR(128) NULL,
      caught_by_layer_id VARCHAR(26) NOT NULL,
      should_have_layer_ids JSON NOT NULL,
      note VARCHAR(1000) NULL,
      created_at DATETIME(3) NOT NULL,
      INDEX idx_rep_cc (close_call_id),
      INDEX idx_rep_catcher (catcher_account_id)
    )`,
  },
  {
    name: 'v004_create_escapes',
    statement: `CREATE TABLE IF NOT EXISTS escapes (
      id VARCHAR(26) PRIMARY KEY,
      project_id VARCHAR(32) NOT NULL,
      area_id VARCHAR(26) NULL,
      fault_vector_id VARCHAR(26) NULL,
      source_ref VARCHAR(255) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      occurred_at DATETIME(3) NOT NULL,
      created_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_escape (source_ref)
    )`,
  },
  {
    name: 'v005_create_layers',
    statement: `CREATE TABLE IF NOT EXISTS layers (
      id VARCHAR(26) PRIMARY KEY,
      project_id VARCHAR(32) NOT NULL DEFAULT '',
      key_name VARCHAR(32) NOT NULL,
      name VARCHAR(64) NOT NULL,
      ordinal INT NOT NULL,
      kind VARCHAR(16) NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      UNIQUE KEY uq_layer (project_id, key_name)
    )`,
  },
  {
    name: 'v006_create_fault_vectors',
    statement: `CREATE TABLE IF NOT EXISTS fault_vectors (
      id VARCHAR(26) PRIMARY KEY,
      project_id VARCHAR(32) NOT NULL DEFAULT '',
      key_name VARCHAR(32) NOT NULL,
      name VARCHAR(64) NOT NULL,
      ordinal INT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      UNIQUE KEY uq_fv (project_id, key_name)
    )`,
  },
  {
    name: 'v007_create_areas',
    statement: `CREATE TABLE IF NOT EXISTS areas (
      id VARCHAR(26) PRIMARY KEY,
      project_id VARCHAR(32) NOT NULL,
      name VARCHAR(80) NOT NULL,
      jira_component_id VARCHAR(32) NULL,
      paths JSON NOT NULL,
      created_by VARCHAR(128) NOT NULL,
      created_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_area (project_id, name)
    )`,
  },
  {
    name: 'v008_create_code_clues',
    statement: `CREATE TABLE IF NOT EXISTS code_clues (
      id VARCHAR(26) PRIMARY KEY,
      clue VARCHAR(255) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      project_id VARCHAR(32) NOT NULL,
      close_call_id VARCHAR(26) NULL,
      issue_id VARCHAR(32) NULL,
      source_ref VARCHAR(255) NOT NULL,
      created_at DATETIME(3) NOT NULL,
      INDEX idx_clue (clue),
      INDEX idx_clue_cc (close_call_id),
      INDEX idx_clue_issue (issue_id)
    )`,
  },
  {
    name: 'v009_create_clue_stats',
    statement: `CREATE TABLE IF NOT EXISTS clue_stats (
      clue VARCHAR(255) PRIMARY KEY,
      doc_count INT NOT NULL,
      updated_at DATETIME(3) NOT NULL
    )`,
  },
  {
    name: 'v010_create_accounts',
    statement: `CREATE TABLE IF NOT EXISTS accounts (
      account_id VARCHAR(128) NOT NULL,
      project_id VARCHAR(32) NOT NULL DEFAULT '',
      role VARCHAR(16) NOT NULL,
      state VARCHAR(16) NOT NULL,
      confirmed_by VARCHAR(128) NULL,
      confirmed_at DATETIME(3) NULL,
      PRIMARY KEY (account_id, project_id)
    )`,
  },
  {
    name: 'v011_create_settings',
    statement: `CREATE TABLE IF NOT EXISTS settings (
      scope_key VARCHAR(64) NOT NULL,
      key_name VARCHAR(64) NOT NULL,
      value JSON NOT NULL,
      updated_by VARCHAR(128) NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (scope_key, key_name)
    )`,
  },
  {
    name: 'v012_create_holes',
    statement: `CREATE TABLE IF NOT EXISTS holes (
      id VARCHAR(26) PRIMARY KEY,
      close_call_id VARCHAR(26) NOT NULL,
      layer_id VARCHAR(26) NOT NULL,
      area_id VARCHAR(26) NULL,
      fault_vector_id VARCHAR(26) NULL,
      artifact_kind VARCHAR(24) NOT NULL,
      artifact_ref VARCHAR(255) NULL,
      patched_at DATETIME(3) NULL,
      demonstrated_at DATETIME(3) NULL,
      observed_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL,
      INDEX idx_hole_cc (close_call_id),
      INDEX idx_hole_cell (area_id, fault_vector_id, layer_id)
    )`,
  },
  {
    name: 'v013_create_safeguards',
    statement: `CREATE TABLE IF NOT EXISTS safeguards (
      id VARCHAR(26) PRIMARY KEY,
      hole_id VARCHAR(26) NOT NULL,
      kind VARCHAR(8) NOT NULL,
      identifier VARCHAR(512) NOT NULL,
      repo_ref VARCHAR(255) NULL,
      created_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_sg (hole_id, kind, identifier),
      INDEX idx_sg_repo (repo_ref, kind)
    )`,
  },
  {
    name: 'v014_create_evidence',
    statement: `CREATE TABLE IF NOT EXISTS evidence (
      id VARCHAR(26) PRIMARY KEY,
      hole_id VARCHAR(26) NOT NULL,
      safeguard_id VARCHAR(26) NULL,
      label VARCHAR(16) NOT NULL,
      provenance VARCHAR(24) NOT NULL,
      ref VARCHAR(255) NULL,
      details JSON NULL,
      recorded_by VARCHAR(128) NULL,
      recorded_at DATETIME(3) NOT NULL,
      INDEX idx_ev_hole (hole_id, label)
    )`,
  },
  {
    name: 'v015_create_safeguard_status',
    statement: `CREATE TABLE IF NOT EXISTS safeguard_status (
      safeguard_id VARCHAR(26) PRIMARY KEY,
      status VARCHAR(20) NOT NULL,
      reason VARCHAR(500) NULL,
      last_pass_at DATETIME(3) NULL,
      first_miss_at DATETIME(3) NULL,
      last_checked_at DATETIME(3) NULL,
      details JSON NULL
    )`,
  },
  {
    name: 'v016_create_challenges',
    statement: `CREATE TABLE IF NOT EXISTS challenges (
      id VARCHAR(26) PRIMARY KEY,
      hole_id VARCHAR(26) NOT NULL,
      revision INT NOT NULL,
      owner_account_id VARCHAR(128) NOT NULL,
      status VARCHAR(20) NOT NULL,
      examples JSON NOT NULL,
      versions JSON NOT NULL,
      scope JSON NOT NULL,
      approvals JSON NOT NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      INDEX idx_ch_hole (hole_id, status)
    )`,
  },
  {
    name: 'v017_create_fire_drills',
    statement: `CREATE TABLE IF NOT EXISTS fire_drills (
      id VARCHAR(26) PRIMARY KEY,
      challenge_id VARCHAR(26) NOT NULL,
      challenge_revision INT NOT NULL,
      token_hash CHAR(64) NOT NULL,
      expires_at DATETIME(3) NOT NULL,
      account_id VARCHAR(128) NOT NULL,
      repo_ref VARCHAR(255) NOT NULL,
      base_revision VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL,
      payload_hash CHAR(64) NULL,
      provenance VARCHAR(16) NULL,
      results JSON NULL,
      outcome VARCHAR(16) NULL,
      confirmed_by VARCHAR(128) NULL,
      created_at DATETIME(3) NOT NULL,
      completed_at DATETIME(3) NULL,
      UNIQUE KEY uq_fd_token (token_hash)
    )`,
  },
  {
    name: 'v018_create_replays',
    statement: `CREATE TABLE IF NOT EXISTS replays (
      id VARCHAR(26) PRIMARY KEY,
      challenge_id VARCHAR(26) NOT NULL,
      challenge_revision INT NOT NULL,
      path VARCHAR(8) NOT NULL,
      repo_ref VARCHAR(255) NOT NULL,
      commit_sha VARCHAR(64) NULL,
      pipeline_uuid VARCHAR(64) NULL,
      per_version JSON NULL,
      provenance VARCHAR(16) NOT NULL,
      result VARCHAR(16) NOT NULL,
      reason VARCHAR(500) NULL,
      created_at DATETIME(3) NOT NULL,
      finished_at DATETIME(3) NULL,
      INDEX idx_rp_ch (challenge_id, created_at)
    )`,
  },
  {
    name: 'v019_create_test_report_checks',
    statement: `CREATE TABLE IF NOT EXISTS test_report_checks (
      id VARCHAR(26) PRIMARY KEY,
      repo_ref VARCHAR(255) NOT NULL,
      branch VARCHAR(255) NOT NULL,
      commit_sha VARCHAR(64) NOT NULL,
      pipeline_uuid VARCHAR(64) NOT NULL,
      total_cases INT NOT NULL,
      present JSON NOT NULL,
      missing JSON NOT NULL,
      failed JSON NOT NULL,
      checked_at DATETIME(3) NOT NULL,
      INDEX idx_trc_repo (repo_ref, checked_at)
    )`,
  },
  {
    name: 'v020_create_guardrails',
    statement: `CREATE TABLE IF NOT EXISTS guardrails (
      id VARCHAR(26) PRIMARY KEY,
      tag VARCHAR(16) NOT NULL,
      hole_id VARCHAR(26) NOT NULL,
      area_id VARCHAR(26) NULL,
      text VARCHAR(600) NOT NULL,
      text_hash CHAR(64) NOT NULL,
      paths JSON NOT NULL,
      revision INT NOT NULL,
      status VARCHAR(16) NOT NULL,
      approved_by VARCHAR(128) NULL,
      approved_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_gr_tag_rev (tag, revision),
      INDEX idx_gr_area (area_id, status)
    )`,
  },
  {
    name: 'v021_create_rule_checks',
    statement: `CREATE TABLE IF NOT EXISTS rule_checks (
      id VARCHAR(26) PRIMARY KEY,
      guardrail_id VARCHAR(26) NOT NULL,
      guardrail_revision INT NOT NULL,
      case_set JSON NOT NULL,
      model VARCHAR(64) NOT NULL,
      prompt_version VARCHAR(16) NOT NULL,
      status VARCHAR(16) NOT NULL,
      results JSON NULL,
      counts JSON NULL,
      verdict VARCHAR(24) NULL,
      created_at DATETIME(3) NOT NULL,
      finished_at DATETIME(3) NULL
    )`,
  },
  {
    name: 'v022_create_callbacks',
    statement: `CREATE TABLE IF NOT EXISTS callbacks (
      id VARCHAR(26) PRIMARY KEY,
      source_close_call_id VARCHAR(26) NOT NULL,
      source_project_id VARCHAR(32) NOT NULL,
      lesson VARCHAR(600) NOT NULL,
      proposed_fix VARCHAR(600) NULL,
      fault_vector_id VARCHAR(26) NULL,
      area_id VARCHAR(26) NULL,
      status VARCHAR(16) NOT NULL,
      approved_by VARCHAR(128) NULL,
      approved_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL
    )`,
  },
  {
    name: 'v023_create_callback_recipients',
    statement: `CREATE TABLE IF NOT EXISTS callback_recipients (
      id VARCHAR(26) PRIMARY KEY,
      callback_id VARCHAR(26) NOT NULL,
      project_id VARCHAR(32) NOT NULL,
      team_ref VARCHAR(255) NULL,
      match_info JSON NOT NULL,
      delivered_at DATETIME(3) NULL,
      response VARCHAR(8) NULL,
      response_text VARCHAR(1000) NULL,
      response_confirmed_by VARCHAR(128) NULL,
      shared_back_at DATETIME(3) NULL,
      INDEX idx_cr_project (project_id, delivered_at),
      INDEX idx_cr_cb (callback_id)
    )`,
  },
  {
    name: 'v024_create_exposure_checks',
    statement: `CREATE TABLE IF NOT EXISTS exposure_checks (
      id VARCHAR(26) PRIMARY KEY,
      recipient_id VARCHAR(26) NOT NULL,
      status VARCHAR(16) NOT NULL,
      fix_text_hash CHAR(64) NULL,
      answers JSON NULL,
      sources_checked JSON NULL,
      safeguard_refs JSON NULL,
      gaps JSON NULL,
      requested_by VARCHAR(128) NOT NULL,
      checked_at DATETIME(3) NULL,
      confirmed_by VARCHAR(128) NULL,
      confirmed_at DATETIME(3) NULL,
      needs_recheck BOOLEAN NOT NULL DEFAULT FALSE,
      INDEX idx_ec_rec (recipient_id, checked_at)
    )`,
  },
  {
    name: 'v025_create_contrast_pairs',
    statement: `CREATE TABLE IF NOT EXISTS contrast_pairs (
      id VARCHAR(26) PRIMARY KEY,
      recipient_id VARCHAR(26) NOT NULL,
      callback_id VARCHAR(26) NOT NULL,
      examples JSON NOT NULL,
      rationale_shared VARCHAR(1000) NULL,
      receiver_evidence JSON NULL,
      status VARCHAR(24) NOT NULL,
      target_issue_id VARCHAR(32) NOT NULL,
      receiver_approved_by VARCHAR(128) NULL,
      source_accepted_by VARCHAR(128) NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL
    )`,
  },
  {
    name: 'v026_create_citation_refs',
    statement: `CREATE TABLE IF NOT EXISTS citation_refs (
      owner_kind VARCHAR(16) NOT NULL,
      owner_id VARCHAR(26) NOT NULL,
      source_ref VARCHAR(255) NOT NULL,
      source_version INT NULL,
      PRIMARY KEY (owner_kind, owner_id, source_ref),
      INDEX idx_cit_src (source_ref)
    )`,
  },
  {
    name: 'v027_create_foreshadowing',
    statement: `CREATE TABLE IF NOT EXISTS foreshadowing (
      id VARCHAR(26) PRIMARY KEY,
      incident_ref VARCHAR(255) NOT NULL,
      project_id VARCHAR(32) NOT NULL,
      close_call_ids JSON NOT NULL,
      method VARCHAR(16) NOT NULL,
      trace JSON NULL,
      computed_by VARCHAR(128) NULL,
      computed_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_fs (incident_ref, method)
    )`,
  },
  {
    name: 'v028_create_jobs',
    statement: `CREATE TABLE IF NOT EXISTS jobs (
      id VARCHAR(26) PRIMARY KEY,
      kind VARCHAR(32) NOT NULL,
      status VARCHAR(16) NOT NULL,
      progress JSON NULL,
      cursor_state JSON NULL,
      requested_by VARCHAR(128) NULL,
      error VARCHAR(500) NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      finished_at DATETIME(3) NULL,
      INDEX idx_jobs (kind, status)
    )`,
  },
  {
    name: 'v029_create_llm_usage',
    statement: `CREATE TABLE IF NOT EXISTS llm_usage (
      day DATE NOT NULL,
      tier VARCHAR(8) NOT NULL,
      calls INT NOT NULL,
      input_tokens BIGINT NOT NULL,
      output_tokens BIGINT NOT NULL,
      PRIMARY KEY (day, tier)
    )`,
  },
  {
    name: 'v030_create_graph_health',
    statement: `CREATE TABLE IF NOT EXISTS graph_health (
      job_key VARCHAR(48) PRIMARY KEY,
      healthy BOOLEAN NOT NULL,
      checked_at DATETIME(3) NOT NULL,
      details JSON NULL
    )`,
  },
  {
    name: 'v031_create_graph_cache',
    statement: `CREATE TABLE IF NOT EXISTS graph_cache (
      cache_key CHAR(64) PRIMARY KEY,
      computed_for VARCHAR(128) NOT NULL,
      value JSON NOT NULL,
      expires_at DATETIME(3) NOT NULL
    )`,
  },
  {
    name: 'v032_create_bridge_nonces',
    statement: `CREATE TABLE IF NOT EXISTS bridge_nonces (
      nonce VARCHAR(64) PRIMARY KEY,
      seen_at DATETIME(3) NOT NULL,
      INDEX idx_bn_seen (seen_at)
    )`,
  },
  {
    name: 'v033_create_audit_log',
    statement: `CREATE TABLE IF NOT EXISTS audit_log (
      id VARCHAR(26) PRIMARY KEY,
      actor_account_id VARCHAR(128) NULL,
      action VARCHAR(48) NOT NULL,
      entity VARCHAR(32) NOT NULL,
      entity_id VARCHAR(64) NOT NULL,
      details JSON NULL,
      at DATETIME(3) NOT NULL,
      INDEX idx_audit (entity, entity_id, at)
    )`,
  },
];

// Deterministic IDs for seeded site defaults (project_id = '')
export const DEFAULT_LAYER_IDS: Record<string, string> = {
  design_review: '01CCLAYER00000000000000001',
  tests: '01CCLAYER00000000000000002',
  ci: '01CCLAYER00000000000000003',
  ai_review: '01CCLAYER00000000000000004',
  human_review: '01CCLAYER00000000000000005',
  qa: '01CCLAYER00000000000000006',
  staging: '01CCLAYER00000000000000007',
  monitoring: '01CCLAYER00000000000000008',
};

export const DEFAULT_FV_IDS: Record<string, string> = {
  retry_idempotency: '01CCFV00000000000000000001',
  concurrency_locking: '01CCFV00000000000000000002',
  auth_tenant: '01CCFV00000000000000000003',
  schema_migration: '01CCFV00000000000000000004',
  null_edge: '01CCFV00000000000000000005',
  config_drift: '01CCFV00000000000000000006',
  other: '01CCFV00000000000000000007',
};

export interface MigrationRunnerLike {
  enqueue(name: string, statement: string): MigrationRunnerLike;
  run(): Promise<string[]>;
}

export interface EnsureMigratedOptions {
  force?: boolean;
  installationScope?: string;
  runner?: MigrationRunnerLike;
}

const DEFAULT_TEST_SCOPE = '__test_default__';
const UNSCOPED_FLIGHT_KEY = '__unscoped__';

let extraMigrations: MigrationDef[] = [];
const completedScopes = new Set<string>();
const inFlightByScope = new Map<string, Promise<string[]>>();

export function extractInstallationScope(
  context?: Record<string, unknown>,
  eventOrPayload?: Record<string, unknown>,
): string | undefined {
  const nested =
    eventOrPayload?.['context'] && typeof eventOrPayload['context'] === 'object'
      ? (eventOrPayload['context'] as Record<string, unknown>)
      : undefined;
  for (const source of [context, nested, eventOrPayload]) {
    if (!source) continue;
    for (const field of ['installContext', 'installationId', 'cloudId']) {
      const value = source[field];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
  }
  return undefined;
}

export function registerAdditionalMigrations(defs: MigrationDef[]): void {
  const existing = new Set(extraMigrations.map((d) => d.name));
  for (const def of defs) {
    if (!existing.has(def.name)) {
      extraMigrations.push(def);
    }
  }
}

export const STRATEGY_MIGRATIONS: MigrationDef[] = [
  {
    name: 'v044_create_team_verifications',
    statement: `CREATE TABLE IF NOT EXISTS team_verifications (
      id VARCHAR(26) PRIMARY KEY,
      challenge_id VARCHAR(26) NOT NULL,
      challenge_revision INT NOT NULL,
      project_id VARCHAR(32) NOT NULL,
      example_index INT NOT NULL,
      example_label VARCHAR(160) NOT NULL,
      outcome VARCHAR(16) NOT NULL,
      provenance VARCHAR(24) NOT NULL,
      repo_ref VARCHAR(255) NULL,
      commit_sha VARCHAR(64) NULL,
      shared_approved BOOLEAN NOT NULL DEFAULT FALSE,
      verified_at DATETIME(3) NULL,
      updated_at DATETIME(3) NOT NULL,
      UNIQUE KEY uq_tv (challenge_id, challenge_revision, project_id, example_index),
      INDEX idx_tv_proj (project_id, challenge_id)
    )`,
  },
  {
    name: 'v045_create_decision_drift_events',
    statement: `CREATE TABLE IF NOT EXISTS decision_drift_events (
      id VARCHAR(26) PRIMARY KEY,
      source_ref VARCHAR(255) NOT NULL,
      page_version INT NULL,
      challenge_id VARCHAR(26) NULL,
      hole_id VARCHAR(26) NULL,
      project_id VARCHAR(32) NOT NULL,
      classification VARCHAR(24) NOT NULL,
      proposed_summary VARCHAR(500) NOT NULL,
      proposed_examples JSON NULL,
      status VARCHAR(24) NOT NULL,
      reviewed_by VARCHAR(128) NULL,
      reviewed_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL,
      INDEX idx_drift_proj (project_id, status),
      INDEX idx_drift_src (source_ref)
    )`,
  },
];

export function getAllMigrations(): MigrationDef[] {
  return [...CORE_MIGRATIONS, ...extraMigrations, ...STRATEGY_MIGRATIONS];
}

export async function seedDefaults(db: DbClient): Promise<void> {
  for (const layer of DEFAULT_LAYERS) {
    const id = DEFAULT_LAYER_IDS[layer.keyName]!;
    await db.execute(
      `INSERT IGNORE INTO layers (id, project_id, key_name, name, ordinal, kind, active)
       VALUES (?, '', ?, ?, ?, ?, TRUE)`,
      [id, layer.keyName, layer.name, layer.ordinal, layer.kind],
    );
  }
  for (const fv of DEFAULT_FAULT_VECTORS) {
    const id = DEFAULT_FV_IDS[fv.keyName]!;
    await db.execute(
      `INSERT IGNORE INTO fault_vectors (id, project_id, key_name, name, ordinal, active)
       VALUES (?, '', ?, ?, ?, TRUE)`,
      [id, fv.keyName, fv.name, fv.ordinal],
    );
  }
}

export async function ensureMigrated(
  db: DbClient,
  forceOrOptions: boolean | EnsureMigratedOptions = false,
): Promise<string[]> {
  const opts: EnsureMigratedOptions =
    typeof forceOrOptions === 'boolean' ? { force: forceOrOptions } : forceOrOptions;
  const force = Boolean(opts.force);
  const scope = opts.installationScope?.trim() || undefined;
  const cacheKey = scope ?? (completedScopes.has(DEFAULT_TEST_SCOPE) ? DEFAULT_TEST_SCOPE : null);
  const flightKey = scope ?? UNSCOPED_FLIGHT_KEY;

  if (!force && cacheKey && completedScopes.has(cacheKey)) {
    return [];
  }

  const existing = inFlightByScope.get(flightKey);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    let runner: MigrationRunnerLike = opts.runner ?? migrationRunner;
    for (const def of getAllMigrations()) {
      runner = runner.enqueue(def.name, def.statement);
    }
    const applied = await runner.run();
    await seedDefaults(db);
    if (scope) {
      completedScopes.add(scope);
    }
    return applied;
  })();

  inFlightByScope.set(flightKey, task);
  try {
    return await task;
  } finally {
    if (inFlightByScope.get(flightKey) === task) {
      inFlightByScope.delete(flightKey);
    }
  }
}

export function isInstallationMigratedForTest(installationScope?: string): boolean {
  const key = installationScope?.trim() || DEFAULT_TEST_SCOPE;
  return completedScopes.has(key);
}

export function markMigratedForTest(installationScope?: string): void {
  const key = installationScope?.trim() || DEFAULT_TEST_SCOPE;
  completedScopes.add(key);
}

export function resetMigrationStateForTest(clearExtra = false): void {
  completedScopes.clear();
  inFlightByScope.clear();
  if (clearExtra) {
    extraMigrations = [];
  }
}
