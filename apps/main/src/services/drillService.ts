import { ulid } from 'ulid';
import {
  DrillResultsMapSchema,
  type ChallengeExample,
  type ChallengeSummary,
  type ChallengeVersionSpec,
  type FireDrillOutcome,
} from '@close-call/contracts';
import {
  generateDrillToken,
  hashDrillToken,
  hashPayloadCanonical,
  validateDrillResults,
} from '@close-call/core';
import {
  nowUtcSql,
  parseJsonCol,
  toIsoUtc,
  type DbClient,
} from '../platform/db';
import { recordAudit } from '../platform/audit';
import { createEvidenceService } from './evidenceService';

const DRILL_TOKEN_TTL_MS = 30 * 60 * 1000;

export function createDrillService(db: DbClient) {
  const evidence = createEvidenceService(db);

  async function getChallenge(challengeOrHoleId: string): Promise<ChallengeSummary | null> {
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM challenges
       WHERE id = ? OR hole_id = ?
       ORDER BY revision DESC LIMIT 1`,
      [challengeOrHoleId, challengeOrHoleId],
    );
    if (!row) return null;
    return {
      id: String(row['id']),
      holeId: String(row['hole_id']),
      revision: Number(row['revision']),
      ownerAccountId: String(row['owner_account_id']),
      status: String(row['status']) as ChallengeSummary['status'],
      examples: parseJsonCol<ChallengeExample[]>(row['examples'], []),
      versions: parseJsonCol<ChallengeVersionSpec[]>(row['versions'], []),
      scope: parseJsonCol<{ repoRef: string; paths: string[] }>(row['scope'], {
        repoRef: '',
        paths: [],
      }),
      isDemo: Boolean(row['is_demo']),
      updatedAt: toIsoUtc(row['updated_at']),
    };
  }

  async function proposeChallenge(
    actorAccountId: string,
    params: {
      holeId: string;
      examples: ChallengeExample[];
      versions: ChallengeVersionSpec[];
      scope: { repoRef: string; paths: string[] };
    },
  ): Promise<ChallengeSummary> {
    const existing = await db.queryOne<{ revision: number }>(
      'SELECT revision FROM challenges WHERE hole_id = ? ORDER BY revision DESC LIMIT 1',
      [params.holeId],
    );
    const revision = existing ? Number(existing.revision) + 1 : 1;
    const id = ulid();
    const now = nowUtcSql();

    await db.execute(
      `INSERT INTO challenges
       (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.holeId,
        revision,
        actorAccountId,
        JSON.stringify(params.examples),
        JSON.stringify(params.versions),
        JSON.stringify(params.scope),
        JSON.stringify({ proposedBy: actorAccountId }),
        now,
        now,
      ],
    );

    // Register intended tests as safeguards on the hole
    const intendedTests = Array.from(
      new Set(params.versions.flatMap((v) => v.intendedTests)),
    );
    for (const testId of intendedTests) {
      await evidence.registerSafeguard({
        holeId: params.holeId,
        kind: 'test',
        identifier: testId,
        repoRef: params.scope.repoRef || null,
      });
    }

    await recordAudit(db, {
      actorAccountId,
      action: 'challenge.propose',
      entity: 'challenge',
      entityId: id,
      details: { holeId: params.holeId, revision },
    });

    return {
      id,
      holeId: params.holeId,
      revision,
      ownerAccountId: actorAccountId,
      status: 'active',
      examples: params.examples,
      versions: params.versions,
      scope: params.scope,
      isDemo: false,
      updatedAt: toIsoUtc(now),
    };
  }

  async function approveChallenge(
    actorAccountId: string,
    challengeId: string,
  ): Promise<{ challengeId: string; status: 'active' }> {
    const now = nowUtcSql();
    await db.execute(
      `UPDATE challenges SET status = 'active', updated_at = ? WHERE id = ?`,
      [now, challengeId],
    );
    await recordAudit(db, {
      actorAccountId,
      action: 'challenge.approve',
      entity: 'challenge',
      entityId: challengeId,
    });
    return { challengeId, status: 'active' };
  }

  async function retireChallenge(
    actorAccountId: string,
    challengeId: string,
  ): Promise<{ challengeId: string; status: 'retired' }> {
    const now = nowUtcSql();
    await db.execute(
      `UPDATE challenges SET status = 'retired', updated_at = ? WHERE id = ?`,
      [now, challengeId],
    );
    await recordAudit(db, {
      actorAccountId,
      action: 'challenge.retire',
      entity: 'challenge',
      entityId: challengeId,
    });
    return { challengeId, status: 'retired' };
  }

  async function startFireDrill(
    actorAccountId: string,
    params: {
      holeId?: string;
      challengeId?: string;
      repo: string;
      baseRevision: string;
    },
  ): Promise<{
    drillId: string;
    challengeId: string;
    challengeRevision: number;
    examples: ChallengeExample[];
    versions: ChallengeVersionSpec[];
    scope: { repoRef: string; paths: string[] };
    token: string;
    expiresAt: string;
  }> {
    const lookupId = params.challengeId ?? params.holeId;
    if (!lookupId) throw new Error('Either holeId or challengeId is required.');

    const challenge = await getChallenge(lookupId);
    if (!challenge) {
      throw new Error('No challenge found for this hole.');
    }
    if (challenge.status !== 'active') {
      throw new Error(`Challenge is ${challenge.status} and cannot run a fire drill.`);
    }

    const { token, tokenHash } = generateDrillToken();
    const drillId = ulid();
    const nowMs = Date.now();
    const expiresDate = new Date(nowMs + DRILL_TOKEN_TTL_MS);

    await db.execute(
      `INSERT INTO fire_drills
       (id, challenge_id, challenge_revision, token_hash, expires_at, account_id, repo_ref, base_revision,
        status, payload_hash, provenance, results, outcome, confirmed_by, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'issued', NULL, NULL, NULL, NULL, NULL, ?, NULL)`,
      [
        drillId,
        challenge.id,
        challenge.revision,
        tokenHash,
        nowUtcSql(expiresDate),
        actorAccountId,
        params.repo,
        params.baseRevision,
        nowUtcSql(new Date(nowMs)),
      ],
    );

    await recordAudit(db, {
      actorAccountId,
      action: 'fire_drill.start',
      entity: 'fire_drill',
      entityId: drillId,
      details: { challengeId: challenge.id, challengeRevision: challenge.revision },
    });

    return {
      drillId,
      challengeId: challenge.id,
      challengeRevision: challenge.revision,
      examples: challenge.examples,
      versions: challenge.versions,
      scope: challenge.scope,
      token,
      expiresAt: expiresDate.toISOString(),
    };
  }

  async function completeFireDrill(
    actorAccountId: string,
    params: {
      token: string;
      path: 'local' | 'direct';
      commit: string;
      resultsJson: string;
    },
  ): Promise<{
    drillId: string;
    outcome: FireDrillOutcome;
    provenance: 'attested';
    statusNote: 'attested, pending confirmation';
    reason: string | null;
    idempotentReplay: boolean;
  }> {
    const tokenHash = hashDrillToken(params.token);
    const drill = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM fire_drills WHERE token_hash = ?',
      [tokenHash],
    );
    if (!drill) {
      throw new Error('Invalid fire drill token.');
    }

    const drillId = String(drill['id']);
    if (String(drill['account_id']) !== actorAccountId) {
      throw new Error('Fire drill token is bound to a different account.');
    }
    if (String(drill['base_revision']) !== params.commit) {
      throw new Error('Commit revision does not match the fire drill token binding.');
    }

    let parsedResultsObj: unknown;
    try {
      parsedResultsObj = JSON.parse(params.resultsJson);
    } catch {
      throw new Error('Invalid JSON in drill results.');
    }
    const parsedResults = DrillResultsMapSchema.parse(parsedResultsObj);

    // Hash the submitted payload for idempotency, but persist no free-form runner output.
    const payloadHash = hashPayloadCanonical({
      path: params.path,
      commit: params.commit,
      results: parsedResults,
    });
    const evidenceResults = Object.fromEntries(
      Object.entries(parsedResults).map(([key, { testsSelected, failedTests, outcome }]) =>
        [key, { testsSelected, failedTests, outcome }]),
    );

    const curStatus = String(drill['status']);
    if (curStatus === 'completed') {
      // Idempotent retry: identical payload returns saved receipt; different payload is REJECTED (section 3.7)
      if (String(drill['payload_hash'] ?? '') === payloadHash) {
        return {
          drillId,
          outcome: String(drill['outcome']) as FireDrillOutcome,
          provenance: 'attested',
          statusNote: 'attested, pending confirmation',
          reason: 'Returned saved receipt for identical completion payload.',
          idempotentReplay: true,
        };
      }
      throw new Error('Fire drill token has already been used with a different payload.');
    }

    if (curStatus === 'expired' || Date.parse(toIsoUtc(drill['expires_at'])) < Date.now()) {
      await db.execute("UPDATE fire_drills SET status = 'expired' WHERE id = ?", [drillId]);
      throw new Error('Fire drill token has expired.');
    }

    const challenge = await getChallenge(String(drill['challenge_id']));
    if (!challenge || challenge.revision !== Number(drill['challenge_revision'])) {
      throw new Error('Challenge revision changed after the drill token was issued.');
    }

    const validation = validateDrillResults(challenge.versions, parsedResults);
    const now = nowUtcSql();

    const completion = await db.execute(
      `UPDATE fire_drills
       SET status = 'completed', payload_hash = ?, provenance = 'attested',
           results = ?, outcome = ?, completed_at = ?
       WHERE id = ? AND status = 'issued'`,
      [
        payloadHash,
        JSON.stringify({ path: params.path, results: evidenceResults, reason: validation.reason }),
        validation.outcome,
        now,
        drillId,
      ],
    );

    if (!completion.affectedRows) {
      const saved = await db.queryOne<{ payload_hash: string }>(
        "SELECT payload_hash FROM fire_drills WHERE id = ? AND status = 'completed'", [drillId],
      );
      if (saved?.payload_hash !== payloadHash) throw new Error('This fire drill token is no longer available.');
      return { drillId, outcome: validation.outcome, provenance: 'attested',
        statusNote: 'attested, pending confirmation', reason: 'Returned saved receipt for identical completion payload.',
        idempotentReplay: true };
    }

    // Also record a local replay history row
    await db.execute(
      `INSERT INTO replays
       (id, challenge_id, challenge_revision, path, repo_ref, commit_sha, pipeline_uuid,
        per_version, provenance, result, reason, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'attested', ?, ?, ?, ?)`,
      [
        ulid(),
        challenge.id,
        challenge.revision,
        params.path,
        String(drill['repo_ref']),
        params.commit,
        JSON.stringify(evidenceResults),
        validation.outcome === 'demonstrated'
          ? 'pass'
          : validation.outcome === 'failed'
            ? 'miss'
            : 'inconclusive',
        validation.reason,
        now,
        now,
      ],
    );

    await recordAudit(db, {
      actorAccountId,
      action: 'fire_drill.complete',
      entity: 'fire_drill',
      entityId: drillId,
      details: { outcome: validation.outcome, path: params.path },
    });

    return {
      drillId,
      outcome: validation.outcome,
      provenance: 'attested',
      statusNote: 'attested, pending confirmation',
      reason: validation.reason,
      idempotentReplay: false,
    };
  }

  /**
   * Human confirmation of an attested fire drill (section 3.7).
   * Only after a person confirms does an attested drill earn Demonstrated evidence on the hole!
   */
  async function confirmDrill(
    actorAccountId: string,
    drillId: string,
  ): Promise<{ drillId: string; evidenceId: string }> {
    const drill = await db.queryOne<{
      id: string;
      challenge_id: string;
      outcome: string | null;
      status: string;
    }>('SELECT id, challenge_id, outcome, status FROM fire_drills WHERE id = ?', [drillId]);
    if (!drill || drill.status !== 'completed') {
      throw new Error('Completed fire drill not found.');
    }
    if (drill.outcome !== 'demonstrated') {
      throw new Error(`Cannot confirm a drill with outcome "${drill.outcome}".`);
    }

    const challenge = await getChallenge(drill.challenge_id);
    if (!challenge) throw new Error('Challenge not found.');

    await db.execute('UPDATE fire_drills SET confirmed_by = ? WHERE id = ?', [
      actorAccountId,
      drillId,
    ]);

    const evidenceId = await evidence.recordEvidence({
      holeId: challenge.holeId,
      safeguardId: null,
      label: 'demonstrated',
      provenance: 'attested',
      ref: `fire_drill:${drillId}`,
      recordedBy: actorAccountId,
      humanConfirmed: true,
    });

    await recordAudit(db, {
      actorAccountId,
      action: 'fire_drill.confirm',
      entity: 'fire_drill',
      entityId: drillId,
      details: { holeId: challenge.holeId },
    });

    return { drillId, evidenceId };
  }

  return {
    getChallenge,
    proposeChallenge,
    approveChallenge,
    retireChallenge,
    startFireDrill,
    completeFireDrill,
    confirmDrill,
  };
}
