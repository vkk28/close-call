import { ulid } from 'ulid';
import type {
  ChallengeSummary,
  EvidenceLabel,
  EvidenceProvenance,
  HoleDetail,
  ProtectionLossInvestigation,
  ProtectionLostCard,
  ProtectionStatus,
  RecordOwnerConfirmationInput,
  RevisionReplayPoint,
  SafeguardKind,
  SafeguardSummary,
} from '@close-call/contracts';
import {
  buildProtectionClaimCard,
  decodeStoredReplay,
  deriveHoleLabels,
  investigateProtectionLoss as runProtectionLossAnalysis,
  transitionSafeguardStatus,
  validateEvidenceEntry,
  type SafeguardStatusEvent,
  type SafeguardStatusState,
} from '@close-call/core';
import type { ProductApiClient } from '../platform/jiraClient';
import { nowUtcSql, parseJsonCol, toIsoUtc, toIsoUtcNullable, type DbClient } from '../platform/db';
import { recordAudit } from '../platform/audit';

export function createEvidenceService(db: DbClient) {
  async function registerSafeguard(params: {
    holeId: string;
    kind: SafeguardKind;
    identifier: string;
    repoRef: string | null;
    initialStatus?: ProtectionStatus;
  }): Promise<string> {
    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM safeguards WHERE hole_id = ? AND kind = ? AND identifier = ?',
      [params.holeId, params.kind, params.identifier],
    );
    if (existing) return existing.id;

    const id = ulid();
    const now = nowUtcSql();
    await db.execute(
      `INSERT INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, params.holeId, params.kind, params.identifier, params.repoRef, now],
    );
    await db.execute(
      `INSERT IGNORE INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
       VALUES (?, ?, ?, NULL, NULL, ?, '{}')`,
      [
        id,
        params.initialStatus ?? 'unverified',
        params.initialStatus ? null : 'No report source or runner connected yet',
        now,
      ],
    );
    return id;
  }

  async function refreshHoleEvidenceDates(holeId: string): Promise<void> {
    const rows = await db.queryRows<{
      id: string;
      hole_id: string;
      safeguard_id: string | null;
      label: EvidenceLabel;
      provenance: EvidenceProvenance;
      ref: string | null;
      recorded_at: unknown;
    }>(
      'SELECT id, hole_id, safeguard_id, label, provenance, ref, recorded_at FROM evidence WHERE hole_id = ?',
      [holeId],
    );

    const derived = deriveHoleLabels(
      rows.map((r) => ({
        id: r.id,
        holeId: r.hole_id,
        safeguardId: r.safeguard_id,
        label: r.label,
        provenance: r.provenance,
        ref: r.ref,
        recordedAt: toIsoUtc(r.recorded_at),
        humanConfirmed: true,
      })),
    );

    await db.execute(
      `UPDATE holes
       SET patched_at = ?, demonstrated_at = ?, observed_at = ?
       WHERE id = ?`,
      [
        derived.patchedAt ? nowUtcSql(new Date(derived.patchedAt)) : null,
        derived.demonstratedAt ? nowUtcSql(new Date(derived.demonstratedAt)) : null,
        derived.observedAt ? nowUtcSql(new Date(derived.observedAt)) : null,
        holeId,
      ],
    );
  }

  async function recordEvidence(params: {
    holeId: string;
    safeguardId: string | null;
    safeguardKind?: SafeguardKind | null;
    label: EvidenceLabel;
    provenance: EvidenceProvenance;
    ref: string | null;
    details?: Record<string, unknown>;
    recordedBy: string | null;
    humanConfirmed?: boolean;
    ruleCheckId?: string;
  }): Promise<string> {
    const validation = validateEvidenceEntry({
      label: params.label,
      provenance: params.provenance,
      safeguardKind: params.safeguardKind,
      safeguardId: params.safeguardId,
      ref: params.ref,
      humanConfirmed: params.humanConfirmed ?? true,
    });
    if (!validation.valid) {
      throw new Error(validation.reason ?? 'Invalid evidence entry.');
    }

    const id = ulid();
    const now = nowUtcSql();
    // A reviewer can retire the rule between scoring and this write. Verify
    // the exact active revision at insertion, without a separate check/read race.
    const source = params.ruleCheckId
      ? `SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
         FROM rule_checks rc JOIN guardrails g ON g.id = rc.guardrail_id
         WHERE rc.id = ? AND rc.status = 'done' AND rc.verdict = 'improved'
           AND g.hole_id = ? AND g.revision = rc.guardrail_revision AND g.status <> 'retired'`
      : 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    const inserted = await db.execute(
      `INSERT INTO evidence (id, hole_id, safeguard_id, label, provenance, ref, details, recorded_by, recorded_at)
       ${source}`,
      [
        id,
        params.holeId,
        params.safeguardId,
        params.label,
        params.provenance,
        params.ref,
        params.details ? JSON.stringify(params.details) : null,
        params.recordedBy,
        now,
        ...(params.ruleCheckId ? [params.ruleCheckId, params.holeId] : []),
      ],
    );
    if (params.ruleCheckId && inserted.affectedRows !== 1) {
      throw new Error('The rule revision is no longer active.');
    }

    await refreshHoleEvidenceDates(params.holeId);
    await recordAudit(db, {
      actorAccountId: params.recordedBy,
      action: `evidence.${params.label}`,
      entity: 'hole',
      entityId: params.holeId,
      details: {
        provenance: params.provenance,
        safeguardId: params.safeguardId,
      },
    });
    return id;
  }

  async function recordOwnerConfirmation(
    actorAccountId: string,
    input: RecordOwnerConfirmationInput,
  ): Promise<{ evidenceId: string; safeguardId: string | null }> {
    const hole = await db.queryOne<{ id: string; artifact_kind: string }>(
      'SELECT id, artifact_kind FROM holes WHERE id = ?',
      [input.holeId],
    );
    if (!hole) throw new Error(`Hole ${input.holeId} not found.`);

    let safeguardId: string | null = null;
    if (input.safeguardIdentifier) {
      const kind: SafeguardKind =
        input.safeguardKind ??
        (hole.artifact_kind === 'guardrail'
          ? 'rule'
          : hole.artifact_kind === 'test_work_item'
            ? 'test'
            : 'check');
      safeguardId = await registerSafeguard({
        holeId: hole.id,
        kind,
        identifier: input.safeguardIdentifier,
        repoRef: input.repoRef ?? null,
      });
    }

    const evidenceId = await recordEvidence({
      holeId: hole.id,
      safeguardId,
      label: input.label,
      provenance: 'owner_confirmed',
      ref: input.ref ?? input.safeguardIdentifier ?? null,
      recordedBy: actorAccountId,
      humanConfirmed: true,
    });
    return { evidenceId, safeguardId };
  }

  async function applySafeguardTransition(params: {
    safeguardId: string;
    event: SafeguardStatusEvent;
    selectionDiff?: { expected: string[]; selected: string[]; missing: string[] };
    actorAccountId: string | null;
    evidenceRef?: string | null;
  }): Promise<{ status: ProtectionStatus; reason: string | null }> {
    const sg = await db.queryOne<{ id: string; hole_id: string; kind: SafeguardKind }>(
      'SELECT id, hole_id, kind FROM safeguards WHERE id = ?',
      [params.safeguardId],
    );
    if (!sg) throw new Error(`Safeguard ${params.safeguardId} not found.`);

    const curRow = await db.queryOne<{
      status: ProtectionStatus;
      reason: string | null;
      last_pass_at: unknown;
      first_miss_at: unknown;
      last_checked_at: unknown;
      details: unknown;
    }>('SELECT * FROM safeguard_status WHERE safeguard_id = ?', [params.safeguardId]);

    const curDetails = parseJsonCol<Record<string, unknown>>(curRow?.details, {});
    const currentState: SafeguardStatusState = {
      status: curRow?.status ?? 'unverified',
      reason: curRow?.reason ?? null,
      lastPassAt: toIsoUtcNullable(curRow?.last_pass_at),
      firstMissAt: toIsoUtcNullable(curRow?.first_miss_at),
      lastCheckedAt: toIsoUtcNullable(curRow?.last_checked_at),
      previousTotalCases:
        typeof curDetails['previousTotalCases'] === 'number'
          ? curDetails['previousTotalCases']
          : null,
    };

    const result = transitionSafeguardStatus(currentState, params.event);
    const mergedDetails: Record<string, unknown> = {
      ...curDetails,
      ...(result.next.previousTotalCases !== undefined
        ? { previousTotalCases: result.next.previousTotalCases }
        : {}),
      ...(params.selectionDiff ? { selectionDiff: params.selectionDiff } : {}),
    };

    await db.execute(
      `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         reason = VALUES(reason),
         last_pass_at = VALUES(last_pass_at),
         first_miss_at = VALUES(first_miss_at),
         last_checked_at = VALUES(last_checked_at),
         details = VALUES(details)`,
      [
        params.safeguardId,
        result.next.status,
        result.next.reason,
        result.next.lastPassAt ? nowUtcSql(new Date(result.next.lastPassAt)) : null,
        result.next.firstMissAt ? nowUtcSql(new Date(result.next.firstMissAt)) : null,
        result.next.lastCheckedAt ? nowUtcSql(new Date(result.next.lastCheckedAt)) : nowUtcSql(),
        JSON.stringify(mergedDetails),
      ],
    );

    if (result.changed) {
      await recordAudit(db, {
        actorAccountId: params.actorAccountId,
        action: 'safeguard.status_change',
        entity: 'safeguard',
        entityId: params.safeguardId,
        details: {
          from: currentState.status,
          to: result.next.status,
        },
      });
    }

    if (result.earnsPatchedCiConfirmed) {
      await recordEvidence({
        holeId: sg.hole_id,
        safeguardId: sg.id,
        safeguardKind: sg.kind,
        label: 'patched',
        provenance: 'ci_confirmed',
        ref: params.evidenceRef ?? null,
        recordedBy: params.actorAccountId,
        humanConfirmed: true,
      });
    }

    if (result.earnsDemonstratedCiConfirmed) {
      await recordEvidence({
        holeId: sg.hole_id,
        safeguardId: sg.id,
        safeguardKind: sg.kind,
        label: 'demonstrated',
        provenance: 'ci_confirmed',
        ref: params.evidenceRef ?? null,
        recordedBy: params.actorAccountId,
        humanConfirmed: true,
      });
    }

    return { status: result.next.status, reason: result.next.reason };
  }

  async function getHoleDetail(holeId: string): Promise<HoleDetail | null> {
    const hole = await db.queryOne<Record<string, unknown>>(
      `SELECT h.*, cc.consequence, l.name AS layer_name, a.name AS area_name, fv.name AS fv_name
       FROM holes h
       JOIN close_calls cc ON cc.id = h.close_call_id
       LEFT JOIN layers l ON l.id = h.layer_id
       LEFT JOIN areas a ON a.id = h.area_id
       LEFT JOIN fault_vectors fv ON fv.id = h.fault_vector_id
       WHERE h.id = ?`,
      [holeId],
    );
    if (!hole) return null;

    const evRows = await db.queryRows<{
      id: string;
      label: EvidenceLabel;
      provenance: EvidenceProvenance;
      ref: string | null;
      recorded_at: unknown;
    }>(
      'SELECT id, label, provenance, ref, recorded_at FROM evidence WHERE hole_id = ? ORDER BY recorded_at DESC',
      [holeId],
    );

    const sgRows = await db.queryRows<Record<string, unknown>>(
      `SELECT sg.*, ss.status, ss.reason, ss.last_pass_at, ss.first_miss_at, ss.last_checked_at, ss.details
       FROM safeguards sg
       LEFT JOIN safeguard_status ss ON ss.safeguard_id = sg.id
       WHERE sg.hole_id = ?`,
      [holeId],
    );

    const safeguards: SafeguardSummary[] = sgRows.map((r) => {
      const details = parseJsonCol<Record<string, unknown>>(r['details'], {});
      const diff = details['selectionDiff'] as SafeguardSummary['selectionDiff'];
      return {
        id: String(r['id']),
        holeId,
        kind: String(r['kind']) as SafeguardKind,
        identifier: String(r['identifier']),
        repoRef: r['repo_ref'] ? String(r['repo_ref']) : null,
        status: (r['status'] ? String(r['status']) : 'unverified') as ProtectionStatus,
        reason: r['reason'] ? String(r['reason']) : null,
        lastPassAt: toIsoUtcNullable(r['last_pass_at']),
        firstMissAt: toIsoUtcNullable(r['first_miss_at']),
        lastCheckedAt: toIsoUtcNullable(r['last_checked_at']),
        selectionDiff: diff ?? null,
      };
    });

    const chRow = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM challenges WHERE hole_id = ? ORDER BY revision DESC LIMIT 1',
      [holeId],
    );
    let challenge: ChallengeSummary | null = null;
    let pendingDrills: HoleDetail['pendingDrills'] = [];

    if (chRow) {
      const chId = String(chRow['id']);
      challenge = {
        id: chId,
        holeId,
        revision: Number(chRow['revision']),
        ownerAccountId: String(chRow['owner_account_id']),
        status: String(chRow['status']) as ChallengeSummary['status'],
        examples: parseJsonCol(chRow['examples'], []),
        versions: parseJsonCol(chRow['versions'], []),
        scope: parseJsonCol(chRow['scope'], { repoRef: '', paths: [] }),
        isDemo: Boolean(chRow['is_demo']),
        updatedAt: toIsoUtc(chRow['updated_at']),
      };

      const drillRows = await db.queryRows<Record<string, unknown>>(
        `SELECT id, outcome, provenance, completed_at, confirmed_by
         FROM fire_drills
         WHERE challenge_id = ? AND status = 'completed'
         ORDER BY completed_at DESC LIMIT 10`,
        [chId],
      );
      pendingDrills = drillRows.map((d) => ({
        id: String(d['id']),
        outcome: d['outcome'] ? String(d['outcome']) : null,
        provenance: d['provenance'] ? String(d['provenance']) : null,
        completedAt: toIsoUtcNullable(d['completed_at']),
        confirmedBy: d['confirmed_by'] ? String(d['confirmed_by']) : null,
      }));
    }

    type LatestReplayCardInput = NonNullable<
      Parameters<typeof buildProtectionClaimCard>[0]['latestReplay']
    >;
    let latestReplayForCard: LatestReplayCardInput | null = null;
    if (challenge) {
      const expectedTests = Array.from(
        new Set([
          ...safeguards.filter((s) => s.kind === 'test').map((s) => s.identifier),
          ...(challenge.versions.flatMap((v) => v.intendedTests) ?? []),
        ]),
      );
      const revReplayRows = await db.queryRows<Record<string, unknown>>(
        `SELECT id, path, provenance, result, reason, per_version, created_at, finished_at
         FROM replays
         WHERE challenge_id = ? AND challenge_revision = ?
         ORDER BY created_at DESC, id DESC`,
        [challenge.id, challenge.revision],
      );

      let fallbackQueuedNormal: LatestReplayCardInput | null = null;
      let fallbackNonNormal: LatestReplayCardInput | null = null;

      for (const row of revReplayRows) {
        const rowPath = String(row['path']) as 'normal' | 'direct' | 'local';
        const rowResult = String(row['result']);
        const pv = parseJsonCol<unknown>(row['per_version'], null);
        const decoded = decodeStoredReplay({
          perVersion: pv,
          rowPath,
          rowResult,
          rowReason: row['reason'] ? String(row['reason']) : null,
          versionSpecs: challenge.versions,
          expectedSafeguardTests: expectedTests,
        });
        const recordedAt = toIsoUtc(row['finished_at'] ?? row['created_at']);
        const provenance = String(row['provenance']);

        if (decoded.normal) {
          const cardEntry: LatestReplayCardInput = {
            path: 'normal',
            provenance,
            result:
              decoded.normal.challengeResult === 'unevaluated'
                ? 'queued'
                : decoded.normal.challengeResult,
            originalOutcome: decoded.normal.originalOutcome,
            overcorrectionOutcome: decoded.normal.overcorrectionOutcome,
            correctedOutcome: decoded.normal.correctedOutcome,
            recordedAt,
          };
          if (decoded.normal.challengeResult !== 'unevaluated') {
            latestReplayForCard = cardEntry;
            break;
          }
          if (!fallbackQueuedNormal) {
            fallbackQueuedNormal = cardEntry;
          }
        } else if (!fallbackNonNormal && (decoded.local || decoded.direct)) {
          const nonNormal = decoded.local ?? decoded.direct!;
          fallbackNonNormal = {
            path: nonNormal.path,
            provenance,
            result:
              nonNormal.challengeResult === 'unevaluated' ? 'queued' : nonNormal.challengeResult,
            originalOutcome: nonNormal.originalOutcome,
            overcorrectionOutcome: nonNormal.overcorrectionOutcome,
            correctedOutcome: nonNormal.correctedOutcome,
            recordedAt,
          };
        }
      }

      if (!latestReplayForCard) {
        latestReplayForCard = fallbackQueuedNormal ?? fallbackNonNormal;
      }
    }

    const mappedEvidence = evRows.map((e) => ({
      id: e.id,
      label: e.label,
      provenance: e.provenance,
      ref: e.ref,
      recordedAt: toIsoUtc(e.recorded_at),
    }));
    const patchedAt = toIsoUtcNullable(hole['patched_at']);
    const demonstratedAt = toIsoUtcNullable(hole['demonstrated_at']);
    const observedAt = toIsoUtcNullable(hole['observed_at']);
    const areaName = hole['area_name'] ? String(hole['area_name']) : null;
    const faultVectorName = hole['fv_name'] ? String(hole['fv_name']) : null;

    const claimCard = buildProtectionClaimCard({
      title: `${areaName ?? 'Safeguard'} · ${faultVectorName ?? 'Protection'}`,
      patchedAt,
      demonstratedAt,
      observedAt,
      evidence: mappedEvidence,
      safeguards,
      challengeRevision: challenge?.revision ?? null,
      latestReplay: latestReplayForCard,
    });

    return {
      id: holeId,
      closeCallId: String(hole['close_call_id']),
      consequence: String(hole['consequence']),
      layerId: String(hole['layer_id']),
      layerName: String(hole['layer_name'] ?? 'Unknown layer'),
      areaId: hole['area_id'] ? String(hole['area_id']) : null,
      areaName,
      faultVectorId: hole['fault_vector_id'] ? String(hole['fault_vector_id']) : null,
      faultVectorName,
      artifactKind: String(hole['artifact_kind']) as HoleDetail['artifactKind'],
      artifactRef: hole['artifact_ref'] ? String(hole['artifact_ref']) : null,
      patchedAt,
      demonstratedAt,
      observedAt,
      evidence: mappedEvidence,
      safeguards,
      challenge,
      pendingDrills,
      claimCard,
      isDemo: Boolean(hole['is_demo']),
    };
  }

  /**
   * Protection loss investigation (#6): analyzes ordered replays for a hole's challenge.
   */
  async function investigateProtectionLoss(
    holeId: string,
  ): Promise<ProtectionLossInvestigation | null> {
    const hole = await getHoleDetail(holeId);
    if (!hole) return null;

    const expectedTests = Array.from(
      new Set([
        ...hole.safeguards.filter((s) => s.kind === 'test').map((s) => s.identifier),
        ...(hole.challenge?.versions.flatMap((v) => v.intendedTests) ?? []),
      ]),
    );

    const replayRows = hole.challenge
      ? await db.queryRows<Record<string, unknown>>(
          `SELECT id, challenge_revision, path, repo_ref, commit_sha, pipeline_uuid,
                  per_version, provenance, result, reason, created_at, finished_at
           FROM replays
           WHERE challenge_id = ?
           ORDER BY created_at ASC, id ASC`,
          [hole.challenge.id],
        )
      : [];

    // Independent ordinary-build verification binds strictly to verified non-replay ordinary builds
    // on the configured branch with matching (repoRef, commitSha, pipelineUuid).
    // Commit-only fallbacks are intentionally omitted: raw unresolved build keys (e.g. "-12345"),
    // replay pipeline statuses, and feature branches on the same commit remain unknown (null).
    const candidateRepos = Array.from(
      new Set(
        [
          hole.challenge?.scope.repoRef ?? '',
          ...hole.safeguards.map((s) => s.repoRef ?? ''),
          ...replayRows.map((r) => (r['repo_ref'] ? String(r['repo_ref']) : '')),
        ].filter((r) => r.trim().length > 0),
      ),
    );
    const replayPipelineKeys = new Set<string>();
    for (const r of replayRows) {
      const repo = r['repo_ref'] ? String(r['repo_ref']).trim() : '';
      const pipe = r['pipeline_uuid'] ? String(r['pipeline_uuid']).trim() : '';
      if (repo && pipe) replayPipelineKeys.add(`${repo}\u0000${pipe}`);
    }
    for (const repoRef of candidateRepos) {
      const allRepoReplayPipes = await db.queryRows<{ pipeline_uuid: string | null }>(
        'SELECT pipeline_uuid FROM replays WHERE repo_ref = ? AND pipeline_uuid IS NOT NULL',
        [repoRef],
      );
      for (const rp of allRepoReplayPipes) {
        const pipe = rp.pipeline_uuid?.trim() ?? '';
        if (pipe) replayPipelineKeys.add(`${repoRef}\u0000${pipe}`);
      }
    }

    interface OrdinaryBuildEvidence {
      passed: boolean | null;
      buildState: 'SUCCESSFUL' | 'FAILED' | 'STOPPED' | null;
      totalCases: number | null;
      passedCases: number | null;
      skippedCases: number | null;
    }

    const ordinaryBuildByRepoCommit = new Map<string, OrdinaryBuildEvidence>();

    for (const repoRef of candidateRepos) {
      // 1. Index explicit non-replay signal.build_status entries strictly by (repo, commit, pipelineUuid)
      const buildSigRows = await db.queryRows<{ details: unknown }>(
        `SELECT details FROM signals
         WHERE kind = 'build_status' AND product = 'bitbucket' AND source_ref LIKE ?
         ORDER BY occurred_at ASC, id ASC`,
        [`bitbucket:build-status:${repoRef}:%`],
      );
      const buildStateByPipeline = new Map<
        string,
        {
          state: 'SUCCESSFUL' | 'FAILED' | 'STOPPED';
          branch: string | null;
          isConfiguredMainBranch: boolean | null;
        }
      >();
      for (const sRow of buildSigRows) {
        const d = parseJsonCol<{
          repo?: string;
          branch?: string;
          commit?: string;
          pipelineUuid?: string | null;
          state?: string;
          isConfiguredMainBranch?: boolean | null;
          isReplayPipeline?: boolean | null;
        }>(sRow.details, {});
        if (d.repo !== repoRef || !d.commit) continue;
        if (d.isReplayPipeline === true) continue;
        if (d.state !== 'SUCCESSFUL' && d.state !== 'FAILED' && d.state !== 'STOPPED') continue;
        const pipe = d.pipelineUuid?.trim() ?? '';
        if (!pipe || replayPipelineKeys.has(`${repoRef}\u0000${pipe}`)) continue;
        buildStateByPipeline.set(`${repoRef}\u0000${d.commit}\u0000${pipe}`, {
          state: d.state,
          branch: typeof d.branch === 'string' && d.branch.trim() ? d.branch.trim() : null,
          isConfiguredMainBranch:
            typeof d.isConfiguredMainBranch === 'boolean' ? d.isConfiguredMainBranch : null,
        });
      }

      // 2. Collect authoritative ordinary_build records created by report.test_report
      const ordSigRows = await db.queryRows<{ details: unknown }>(
        `SELECT details FROM signals
         WHERE kind = 'ordinary_build' AND product = 'bitbucket' AND source_ref LIKE ?
         ORDER BY occurred_at ASC, id ASC`,
        [`bitbucket:ordinary-build:${repoRef}:%`],
      );
      const authoritativePipes = new Set<string>();
      for (const oRow of ordSigRows) {
        const d = parseJsonCol<{
          repo?: string;
          branch?: string;
          commit?: string;
          pipelineUuid?: string;
          isConfiguredMainBranch?: boolean;
          buildState?: 'SUCCESSFUL' | 'FAILED' | 'STOPPED' | null;
          ordinaryBuildPassed?: boolean | null;
          totalCases?: number;
          passedCases?: number | null;
          skippedCases?: number | null;
        }>(oRow.details, {});
        if (d.repo !== repoRef || !d.commit || !d.pipelineUuid) continue;
        if (replayPipelineKeys.has(`${repoRef}\u0000${d.pipelineUuid}`)) continue;
        const configuredMain =
          typeof d.isConfiguredMainBranch === 'boolean'
            ? d.isConfiguredMainBranch
            : d.branch === 'main' || d.branch === 'master';
        if (!configuredMain) continue;

        authoritativePipes.add(`${repoRef}\u0000${d.pipelineUuid}`);
        const matchedSig = buildStateByPipeline.get(
          `${repoRef}\u0000${d.commit}\u0000${d.pipelineUuid}`,
        );
        const buildState =
          d.buildState === 'SUCCESSFUL' || d.buildState === 'FAILED' || d.buildState === 'STOPPED'
            ? d.buildState
            : matchedSig && (!matchedSig.branch || !d.branch || matchedSig.branch === d.branch)
              ? matchedSig.state
              : null;
        const passed =
          buildState === 'STOPPED'
            ? null
            : typeof d.ordinaryBuildPassed === 'boolean'
              ? d.ordinaryBuildPassed
              : buildState === 'FAILED'
                ? false
                : buildState === 'SUCCESSFUL'
                  ? true
                  : null;
        const totalCases =
          typeof d.totalCases === 'number' && Number.isInteger(d.totalCases) && d.totalCases > 0
            ? d.totalCases
            : null;
        const passedCases =
          typeof d.passedCases === 'number' && Number.isInteger(d.passedCases) && d.passedCases >= 0
            ? d.passedCases
            : null;
        const skippedCases =
          typeof d.skippedCases === 'number' &&
          Number.isInteger(d.skippedCases) &&
          d.skippedCases >= 0
            ? d.skippedCases
            : null;

        ordinaryBuildByRepoCommit.set(`${repoRef}\u0000${d.commit}`, {
          passed,
          buildState,
          totalCases,
          passedCases,
          skippedCases,
        });
      }

      // 3. Reconcile legacy / direct test_report_checks rows without authoritative ordinary_build signals
      const checkRows = await db.queryRows<{
        branch: string;
        commit_sha: string;
        pipeline_uuid: string;
        total_cases: number;
        present: unknown;
        failed: unknown;
      }>(
        `SELECT branch, commit_sha, pipeline_uuid, total_cases, present, failed
         FROM test_report_checks
         WHERE repo_ref = ?
         ORDER BY checked_at ASC, id ASC`,
        [repoRef],
      );
      for (const chk of checkRows) {
        const branch = String(chk.branch ?? '').trim();
        const sha = String(chk.commit_sha ?? '').trim();
        const pipe = String(chk.pipeline_uuid ?? '').trim();
        if (!sha || !pipe) continue;
        if (replayPipelineKeys.has(`${repoRef}\u0000${pipe}`)) continue;
        if (authoritativePipes.has(`${repoRef}\u0000${pipe}`)) continue;
        if (branch !== 'main' && branch !== 'master') continue;

        const presentArr = parseJsonCol<string[]>(chk.present, []);
        const failedArr = parseJsonCol<string[]>(chk.failed, []);
        const totalCases = Number(chk.total_cases ?? 0);
        const key = `${repoRef}\u0000${sha}`;
        const matchedSig = buildStateByPipeline.get(`${repoRef}\u0000${sha}\u0000${pipe}`);
        const sigState =
          matchedSig && (!matchedSig.branch || matchedSig.branch === branch)
            ? matchedSig.state
            : null;

        if (sigState === 'STOPPED') {
          ordinaryBuildByRepoCommit.set(key, {
            passed: null,
            buildState: 'STOPPED',
            totalCases: totalCases > 0 ? totalCases : null,
            passedCases: null,
            skippedCases: null,
          });
        } else if (failedArr.length > 0 || sigState === 'FAILED') {
          ordinaryBuildByRepoCommit.set(key, {
            passed: false,
            buildState: 'FAILED',
            totalCases: totalCases > 0 ? totalCases : null,
            passedCases: null,
            skippedCases: null,
          });
        } else if (sigState === 'SUCCESSFUL') {
          // Legacy row paired with SUCCESSFUL pipeline status does not prove zero skipped cases.
          ordinaryBuildByRepoCommit.set(key, {
            passed: true,
            buildState: 'SUCCESSFUL',
            totalCases: totalCases > 0 ? totalCases : null,
            passedCases: null,
            skippedCases: null,
          });
        } else if (totalCases > 0 && presentArr.length === totalCases) {
          // Legacy complete row with zero failures: preserve passed=true without fabricating skipped-free N-of-N.
          ordinaryBuildByRepoCommit.set(key, {
            passed: true,
            buildState: null,
            totalCases,
            passedCases: null,
            skippedCases: null,
          });
        } else if (!ordinaryBuildByRepoCommit.has(key)) {
          ordinaryBuildByRepoCommit.set(key, {
            passed: null,
            buildState: null,
            totalCases: null,
            passedCases: null,
            skippedCases: null,
          });
        }
      }
    }

    const currentChallengeRev = hole.challenge?.revision ?? null;
    const revisions: RevisionReplayPoint[] = [];
    const priorRevisionRevisions: RevisionReplayPoint[] = [];

    for (const row of replayRows) {
      const rowId = String(row['id']);
      const rowRev = Number(row['challenge_revision'] ?? 1);
      const rowPath = (String(row['path']) as 'normal' | 'direct' | 'local') || 'normal';
      const rowResult = String(row['result']);
      const rowReason = row['reason'] ? String(row['reason']) : null;
      const repoRef = row['repo_ref'] ? String(row['repo_ref']).trim() : null;
      const commitSha = row['commit_sha'] ? String(row['commit_sha']).trim() || 'unknown' : 'unknown';
      const provenance = String(row['provenance']);
      const createdAt = toIsoUtc(row['created_at']);
      const recordedAt = toIsoUtc(row['finished_at'] ?? row['created_at']);
      const pv = parseJsonCol<unknown>(row['per_version'], null);

      const decoded = decodeStoredReplay({
        perVersion: pv,
        rowPath,
        rowResult,
        rowReason,
        versionSpecs: hole.challenge?.versions ?? [],
        expectedSafeguardTests: expectedTests,
      });

      const targetBucket =
        currentChallengeRev === null || rowRev === currentChallengeRev
          ? revisions
          : priorRevisionRevisions;

      if (decoded.normal) {
        const ordKey = repoRef ? `${repoRef}\u0000${commitSha}` : '';
        const verifiedOrd = ordKey ? ordinaryBuildByRepoCommit.get(ordKey) : undefined;
        const normalBuildPassed =
          verifiedOrd !== undefined
            ? verifiedOrd.passed
            : provenance === 'recorded'
              ? decoded.normal.recordedNormalBuildPassed
              : null;
        const ordinaryBuildState =
          verifiedOrd !== undefined
            ? verifiedOrd.buildState
            : provenance === 'recorded' && decoded.normal.recordedNormalBuildPassed === true
              ? 'SUCCESSFUL'
              : null;
        const ordinaryTotalCases =
          verifiedOrd !== undefined
            ? verifiedOrd.totalCases
            : provenance === 'recorded'
              ? decoded.normal.recordedOrdinaryTotalCases
              : null;
        const ordinaryPassedCases =
          verifiedOrd !== undefined
            ? verifiedOrd.passedCases
            : provenance === 'recorded' &&
                decoded.normal.recordedNormalBuildPassed === true &&
                decoded.normal.recordedOrdinaryTotalCases !== null
              ? decoded.normal.recordedOrdinaryTotalCases
              : null;
        const ordinarySkippedCases =
          verifiedOrd !== undefined
            ? verifiedOrd.skippedCases
            : provenance === 'recorded' &&
                decoded.normal.recordedNormalBuildPassed === true &&
                decoded.normal.recordedOrdinaryTotalCases !== null
              ? 0
              : null;

        targetBucket.push({
          id: rowId,
          commitSha,
          recordedAt,
          createdAt,
          challengeRevision: rowRev,
          repoRef,
          normalBuildPassed,
          ordinaryBuildState,
          ordinaryTotalCases,
          ordinaryPassedCases,
          ordinarySkippedCases,
          challengeResult: decoded.normal.challengeResult,
          path: 'normal',
          testsSelected: decoded.normal.testsSelected,
          expectedTests,
          originalOutcome: decoded.normal.originalOutcome,
          overcorrectionOutcome: decoded.normal.overcorrectionOutcome,
          correctedOutcome: decoded.normal.correctedOutcome,
          explanation: decoded.normal.explanation,
          provenance,
        });
      }

      if (decoded.direct) {
        targetBucket.push({
          id: decoded.normal ? `${rowId}:direct` : rowId,
          commitSha,
          recordedAt,
          createdAt,
          challengeRevision: rowRev,
          repoRef,
          normalBuildPassed: null,
          ordinaryBuildState: null,
          ordinaryTotalCases: null,
          ordinaryPassedCases: null,
          ordinarySkippedCases: null,
          challengeResult: decoded.direct.challengeResult,
          path: 'direct',
          testsSelected: decoded.direct.testsSelected,
          expectedTests,
          originalOutcome: decoded.direct.originalOutcome,
          overcorrectionOutcome: decoded.direct.overcorrectionOutcome,
          correctedOutcome: decoded.direct.correctedOutcome,
          explanation: decoded.direct.explanation,
          provenance,
        });
      }

      if (decoded.local) {
        targetBucket.push({
          id: rowId,
          commitSha,
          recordedAt,
          createdAt,
          challengeRevision: rowRev,
          repoRef,
          normalBuildPassed: null,
          ordinaryBuildState: null,
          ordinaryTotalCases: null,
          ordinaryPassedCases: null,
          ordinarySkippedCases: null,
          challengeResult: decoded.local.challengeResult,
          path: 'local',
          testsSelected: decoded.local.testsSelected,
          expectedTests,
          originalOutcome: decoded.local.originalOutcome,
          overcorrectionOutcome: decoded.local.overcorrectionOutcome,
          correctedOutcome: decoded.local.correctedOutcome,
          explanation: decoded.local.explanation,
          provenance,
        });
      }
    }

    return runProtectionLossAnalysis({
      holeId: hole.id,
      areaName: hole.areaName,
      faultVectorName: hole.faultVectorName,
      challengeRevision: hole.challenge?.revision ?? null,
      repairArtifactRef: hole.artifactRef,
      isDemo: hole.isDemo,
      revisions,
      ...(priorRevisionRevisions.length > 0 ? { priorRevisionRevisions } : {}),
    });
  }

  async function createRepairWorkItem(
    actorAccountId: string,
    holeId: string,
    productApi: ProductApiClient,
  ): Promise<{ holeId: string; issueKey: string; created: boolean }> {
    const hole = await db.queryOne<{
      id: string;
      project_id: string;
      artifact_ref: string | null;
      consequence: string;
      area_name: string | null;
      fv_name: string | null;
      is_demo: boolean;
    }>(
      `SELECT h.id, cc.project_id, h.artifact_ref, cc.consequence, h.is_demo,
              a.name AS area_name, fv.name AS fv_name
       FROM holes h
       JOIN close_calls cc ON cc.id = h.close_call_id
       LEFT JOIN areas a ON a.id = h.area_id
       LEFT JOIN fault_vectors fv ON fv.id = h.fault_vector_id
       WHERE h.id = ?`,
      [holeId],
    );
    if (!hole) throw new Error('Hole not found.');
    if (hole.artifact_ref && /^[A-Z][A-Z0-9_]*-[1-9]\d*$/.test(hole.artifact_ref)) {
      return { holeId, issueKey: hole.artifact_ref, created: false };
    }

    // Only create a new loss repair work item when current evidence shows an actionable
    // normal-build protection loss (never for queued, direct-only, protected, or restored cases).
    const lostSafeguard = await db.queryOne<{ id: string }>(
      `SELECT sg.id
       FROM safeguards sg
       JOIN safeguard_status ss ON ss.safeguard_id = sg.id
       WHERE sg.hole_id = ? AND ss.status = 'protection_lost'
       LIMIT 1`,
      [holeId],
    );
    let hasCurrentLoss = Boolean(lostSafeguard);
    if (!hasCurrentLoss) {
      const inv = await investigateProtectionLoss(holeId);
      const latestEvaluatedNormal = inv
        ? [...inv.revisions]
            .reverse()
            .find(
              (r) =>
                r.path === 'normal' &&
                (r.challengeResult === 'pass' || r.challengeResult === 'miss'),
            )
        : null;
      hasCurrentLoss = latestEvaluatedNormal?.challengeResult === 'miss';
    }
    if (!hasCurrentLoss) {
      throw new Error(
        'Cannot create a repair work item without an active normal-build protection loss.',
      );
    }

    const summary = `Restore ${hole.fv_name ?? 'safeguard'} protection in ${hole.area_name ?? hole.project_id}`.slice(0, 240);
    const description = [
      `Close Call detected lost protection for: ${hole.consequence}`,
      `Hole ID: ${hole.id}`,
      'Next step: compare normal-build test selection and assertion strength, repair the safeguard, and rerun the close-call-replay challenge.',
    ].join('\n');

    const created = await productApi.createWorkItemAsUser({
      projectIdOrKey: hole.project_id,
      summary,
      description,
    });
    if (!created) throw new Error('Could not create Jira repair work item.');

    await db.execute('UPDATE holes SET artifact_ref = ? WHERE id = ?', [created.key, holeId]);
    await recordAudit(db, {
      actorAccountId,
      action: 'hole.create_repair_work_item',
      entity: 'hole',
      entityId: holeId,
      details: { issueKey: created.key },
    });
    return { holeId, issueKey: created.key, created: true };
  }

  async function getProtectionLostCards(
    projectId: string,
    areaId?: string | null,
  ): Promise<ProtectionLostCard[]> {
    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT sg.id AS safeguard_id, h.id AS hole_id, h.artifact_ref, h.is_demo,
              a.name AS area_name, fv.name AS fv_name,
              ss.reason, ss.last_pass_at, ss.first_miss_at, ss.details
       FROM safeguard_status ss
       JOIN safeguards sg ON sg.id = ss.safeguard_id
       JOIN holes h ON h.id = sg.hole_id
       JOIN close_calls cc ON cc.id = h.close_call_id
       LEFT JOIN areas a ON a.id = h.area_id
       LEFT JOIN fault_vectors fv ON fv.id = h.fault_vector_id
       WHERE ss.status = 'protection_lost' AND cc.project_id = ?
         ${areaId ? 'AND h.area_id = ?' : ''}`,
      areaId ? [projectId, areaId] : [projectId],
    );

    return rows.map((r) => {
      const areaName = String(r['area_name'] ?? projectId);
      const fvName = String(r['fv_name'] ?? 'Defense');
      const details = parseJsonCol<Record<string, unknown>>(r['details'], {});
      const diff = (details['selectionDiff'] ?? {
        expected: [],
        selected: [],
        missing: [],
      }) as ProtectionLostCard['selectionDiff'];

      return {
        safeguardId: String(r['safeguard_id']),
        holeId: String(r['hole_id']),
        areaName,
        faultVectorName: fvName,
        headline: `${areaName} · ${fvName} protection lost in the normal build`,
        reason: String(r['reason'] ?? 'Safeguard stopped catching the recorded defect'),
        lastPassAt: toIsoUtcNullable(r['last_pass_at']),
        firstMissAt: toIsoUtcNullable(r['first_miss_at']),
        repairArtifactRef: r['artifact_ref'] ? String(r['artifact_ref']) : null,
        selectionDiff: diff,
        isDemo: Boolean(r['is_demo']),
      };
    });
  }

  async function getProtectionStatusList(params: {
    projectId?: string;
    areaId?: string;
    onlyProblems?: boolean;
  }): Promise<
    Array<{
      safeguardId: string;
      holeId: string;
      identifier: string;
      areaName: string | null;
      faultVectorName: string | null;
      status: ProtectionStatus;
      reason: string | null;
      lastCheckedAt: string | null;
      isDemo: boolean;
    }>
  > {
    const clauses: string[] = ['1=1'];
    const bindings: Array<string> = [];
    if (params.projectId) {
      clauses.push('cc.project_id = ?');
      bindings.push(params.projectId);
    }
    if (params.areaId) {
      clauses.push('(h.area_id = ? OR a.name = ?)');
      bindings.push(params.areaId, params.areaId);
    }
    if (params.onlyProblems) {
      clauses.push("ss.status IN ('protection_lost', 'needs_recheck', 'inconclusive')");
    }

    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT sg.id AS safeguard_id, sg.hole_id, sg.identifier,
              a.name AS area_name, fv.name AS fv_name,
              ss.status, ss.reason, ss.last_checked_at, h.is_demo
       FROM safeguards sg
       JOIN safeguard_status ss ON ss.safeguard_id = sg.id
       JOIN holes h ON h.id = sg.hole_id
       JOIN close_calls cc ON cc.id = h.close_call_id
       LEFT JOIN areas a ON a.id = h.area_id
       LEFT JOIN fault_vectors fv ON fv.id = h.fault_vector_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY ss.last_checked_at DESC`,
      bindings,
    );

    return rows.map((r) => ({
      safeguardId: String(r['safeguard_id']),
      holeId: String(r['hole_id']),
      identifier: String(r['identifier']),
      areaName: r['area_name'] ? String(r['area_name']) : null,
      faultVectorName: r['fv_name'] ? String(r['fv_name']) : null,
      status: String(r['status']) as ProtectionStatus,
      reason: r['reason'] ? String(r['reason']) : null,
      lastCheckedAt: toIsoUtcNullable(r['last_checked_at']),
      isDemo: Boolean(r['is_demo']),
    }));
  }

  return {
    registerSafeguard,
    recordEvidence,
    recordOwnerConfirmation,
    applySafeguardTransition,
    refreshHoleEvidenceDates,
    getHoleDetail,
    investigateProtectionLoss,
    createRepairWorkItem,
    getProtectionLostCards,
    getProtectionStatusList,
  };
}
