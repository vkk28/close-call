import { ulid } from 'ulid';
import { createHash, randomInt } from 'node:crypto';
import { RuleCheckCaseSchema } from '@close-call/contracts';
import { DEMO_RULE_CHECK_CASES } from '@close-call/demo-data';
import { createViewerAccess } from './viewerAccess';
import type { PermissionGate } from '../platform/permissions';
import { z } from 'zod';
import type { GuardrailItem, RuleCheckCase, RuleCheckResponse } from '@close-call/contracts';
import {
  buildBlindedReviewMessages,
  computeRuleCheckVerdict,
  renderGuardrailFormats,
  RULE_CHECK_LABEL,
  sanitizeGuardrailText,
  type ScoredCaseRun,
} from '@close-call/core';
import { nowUtcSql, parseJsonCol, toIsoUtc, toIsoUtcNullable, type DbClient } from '../platform/db';
import type { LlmRunner } from '../platform/llm';
import type { JobManager } from '../platform/jobs';
import { recordAudit } from '../platform/audit';
import { createEvidenceService } from './evidenceService';

const ReferenceReviewOutputSchema = z.object({
  action: z.enum(['flag', 'allow', 'ask']),
  finding: z.string().max(1000),
  consequence: z.string().max(800),
  citedTags: z.array(z.string().max(48)).default([]),
});

const BlindedScoreSchema = z.object({
  namesDefectAndConsequence: z.boolean(),
});

function validPaths(paths: string[]) {
  return (
    paths.length <= 50 &&
    paths.every(
      (path) =>
        path.length <= 255 && /^[a-zA-Z0-9_.*/-]+$/.test(path) && !path.split('/').includes('..'),
    )
  );
}

function matchesPath(file: string, pattern: string) {
  const normalized = file.replace(/^\.\//, '').toLowerCase();
  const parts = pattern.replace(/^\.\//, '').toLowerCase().split('/');
  const fileParts = normalized.split('/');
  // Match whole path segments, with a trailing / denoting directory scope.
  // Memoize glob states to bound work for repeated ** segments.
  const seen = new Set<string>();
  const visit = (i: number, j: number): boolean => {
    const key = i + ':' + j;
    if (seen.has(key)) return false;
    seen.add(key);
    if (j === parts.length) return i === fileParts.length;
    const part = parts[j]!;
    if (part === '' && j === parts.length - 1) return true;
    if (part === '**') return visit(i, j + 1) || (i < fileParts.length && visit(i + 1, j));
    if (i >= fileParts.length) return false;
    // Only literal path characters and single-segment wildcards are allowed.
    const tokens = part.split('*');
    const segment = fileParts[i]!;
    if (!segment.startsWith(tokens[0]!)) return false;
    let cursor = tokens[0]!.length;
    for (const token of tokens.slice(1, -1)) {
      const found = segment.indexOf(token, cursor);
      if (found < 0) return false;
      cursor = found + token.length;
    }
    const last = tokens.at(-1)!;
    const matched =
      tokens.length === 1
        ? part === segment
        : segment.endsWith(last) && cursor + last.length <= segment.length;
    return matched && visit(i + 1, j + 1);
  };
  return visit(0, 0);
}

const RULE_CHECK_PROMPT_VERSION = 'rc-v1';

export interface GuardrailServiceDeps {
  db: DbClient;
  llm: LlmRunner;
  jobs: JobManager;
  permissions: PermissionGate;
}

export function createGuardrailService(deps: GuardrailServiceDeps) {
  const { db, llm, jobs } = deps;
  const evidence = createEvidenceService(db);

  async function nextTag(): Promise<string> {
    const rows = await db.queryRows<{ tag: string }>('SELECT tag FROM guardrails');
    let maxNum = 0;
    for (const r of rows) {
      const m = r.tag.match(/^CC-R(\d+)$/);
      if (m?.[1]) {
        maxNum = Math.max(maxNum, Number(m[1]));
      }
    }
    return `CC-R${maxNum + 1}`;
  }

  async function draftGuardrailForHole(params: {
    holeId: string;
    areaId: string | null;
    areaName: string;
    paths: string[];
    consequence: string;
    faultVectorName: string;
  }): Promise<GuardrailItem> {
    const hole = await db.queryOne<{ is_demo: boolean }>('SELECT is_demo FROM holes WHERE id = ?', [
      params.holeId,
    ]);
    if (!hole) throw new Error('Guardrail hole unavailable.');
    const isDemo = Boolean(hole.is_demo);
    if (!validPaths(params.paths)) throw new Error('Use repository-relative paths.');
    const tag = await nextTag();
    // The starting text is declarative, built from project configuration.
    // Free-form model output and source prose never become agent instructions.
    const vector = params.faultVectorName.toLowerCase();
    const instruction = /retry|idempoten/.test(vector)
      ? 'flag retries that change the original operation key or block a distinct authorized operation'
      : `flag ${vector} changes that omit a check for the affected boundary`;
    const proposed = sanitizeGuardrailText(`In ${params.areaName}, ${instruction}`, tag);
    const finalSanitized = proposed.ok
      ? proposed
      : sanitizeGuardrailText('Flag changes missing a check for the documented failure case', tag);
    const id = ulid();
    const now = nowUtcSql();
    await db.execute(
      `INSERT INTO guardrails
       (id, tag, hole_id, area_id, text, text_hash, paths, revision, status, approved_by, approved_at, created_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'draft', NULL, NULL, ?, ?)`,
      [
        id,
        tag,
        params.holeId,
        params.areaId,
        finalSanitized.sanitizedText,
        finalSanitized.textHash,
        JSON.stringify(params.paths),
        now,
        isDemo,
      ],
    );
    await db.execute('UPDATE holes SET artifact_ref = ? WHERE id = ?', [tag, params.holeId]);

    return {
      id,
      tag,
      holeId: params.holeId,
      areaId: params.areaId,
      areaName: params.areaName,
      text: finalSanitized.sanitizedText,
      textHash: finalSanitized.textHash,
      paths: params.paths,
      revision: 1,
      status: 'draft',
      approvedBy: null,
      approvedAt: null,
      renderedFormats: renderGuardrailFormats({
        tag,
        areaName: params.areaName,
        text: finalSanitized.sanitizedText,
        paths: params.paths,
      }),
      isDemo,
    };
  }

  async function getGuardrails(filter?: {
    areaId?: string;
    status?: 'draft' | 'approved' | 'retired';
  }): Promise<GuardrailItem[]> {
    const clauses: string[] = ['1=1'];
    const bindings: string[] = [];
    if (filter?.areaId) {
      clauses.push('g.area_id = ?');
      bindings.push(filter.areaId);
    }
    if (filter?.status) {
      clauses.push('g.status = ?');
      bindings.push(filter.status);
    }

    const rows = await db.queryRows<Record<string, unknown>>(
      `SELECT g.*, a.name AS area_name
       FROM guardrails g
       LEFT JOIN areas a ON a.id = g.area_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY g.created_at DESC`,
      bindings,
    );

    return rows.map((r) => {
      const tag = String(r['tag']);
      const areaName = r['area_name'] ? String(r['area_name']) : 'Shared area';
      const text = String(r['text']);
      const paths = parseJsonCol<string[]>(r['paths'], []);
      return {
        id: String(r['id']),
        tag,
        holeId: String(r['hole_id']),
        areaId: r['area_id'] ? String(r['area_id']) : null,
        areaName,
        text,
        textHash: String(r['text_hash']),
        paths,
        revision: Number(r['revision']),
        status: String(r['status']) as GuardrailItem['status'],
        approvedBy: r['approved_by'] ? String(r['approved_by']) : null,
        approvedAt: toIsoUtcNullable(r['approved_at']),
        renderedFormats: renderGuardrailFormats({ tag, areaName, text, paths }),
        isDemo: Boolean(r['is_demo']),
      };
    });
  }

  async function editGuardrail(
    actorAccountId: string,
    params: { guardrailId: string; text: string; paths?: string[] },
  ): Promise<GuardrailItem> {
    const existing = await db.queryOne<Record<string, unknown>>(
      `SELECT g.*, a.name AS area_name FROM guardrails g LEFT JOIN areas a ON a.id = g.area_id WHERE g.id = ?`,
      [params.guardrailId],
    );
    if (!existing || existing['status'] === 'retired') throw new Error('Guardrail unavailable.');

    const tag = String(existing['tag']);
    const sanitized = sanitizeGuardrailText(params.text, tag);
    if (!sanitized.ok) {
      throw new Error(`Guardrail rejected by sanitizer: ${sanitized.violations.join(' ')}`);
    }

    // Editing resets approval and creates a new revision (section 3.11)
    const newId = ulid();
    const newRevision = Number(existing['revision']) + 1;
    const paths = params.paths ?? parseJsonCol<string[]>(existing['paths'], []);
    if (!validPaths(paths)) throw new Error('Use repository-relative paths.');
    const now = nowUtcSql();

    const changed = await db.execute(
      "UPDATE guardrails SET status = 'retired' WHERE id = ? AND status <> 'retired'",
      [params.guardrailId],
    );
    if (!changed.affectedRows) throw new Error('This revision has already been replaced.');
    await db.execute(
      `INSERT INTO guardrails
       (id, tag, hole_id, area_id, text, text_hash, paths, revision, status, approved_by, approved_at, created_at, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, NULL, ?, ?)`,
      [
        newId,
        tag,
        String(existing['hole_id']),
        existing['area_id'] ? String(existing['area_id']) : null,
        sanitized.sanitizedText,
        sanitized.textHash,
        JSON.stringify(paths),
        newRevision,
        now,
        Boolean(existing['is_demo']),
      ],
    );

    await recordAudit(db, {
      actorAccountId,
      action: 'guardrail.edit',
      entity: 'guardrail',
      entityId: newId,
      details: { tag, revision: newRevision },
    });

    const areaName = existing['area_name'] ? String(existing['area_name']) : 'Shared area';
    return {
      id: newId,
      tag,
      holeId: String(existing['hole_id']),
      areaId: existing['area_id'] ? String(existing['area_id']) : null,
      areaName,
      text: sanitized.sanitizedText,
      textHash: sanitized.textHash,
      paths,
      revision: newRevision,
      status: 'draft',
      approvedBy: null,
      approvedAt: null,
      renderedFormats: renderGuardrailFormats({
        tag,
        areaName,
        text: sanitized.sanitizedText,
        paths,
      }),
      isDemo: Boolean(existing['is_demo']),
    };
  }

  /**
   * Approves a guardrail bound strictly to its `textHash` (section 3.11).
   * Approving a rule without running a rule check records NO Demonstrated or Observed credit.
   */
  async function approveGuardrail(
    actorAccountId: string,
    params: { guardrailId: string; expectedTextHash: string },
  ): Promise<{ guardrailId: string; status: 'approved'; approvedAt: string }> {
    const existing = await db.queryOne<{
      id: string;
      tag: string;
      hole_id: string;
      text_hash: string;
    }>('SELECT id, tag, hole_id, text_hash FROM guardrails WHERE id = ?', [params.guardrailId]);
    if (!existing) throw new Error('Guardrail not found.');
    if (existing.text_hash !== params.expectedTextHash) {
      throw new Error(
        'Guardrail text changed since review; re-read and approve the latest text hash.',
      );
    }

    const now = nowUtcSql();
    const approved = await db.execute(
      "UPDATE guardrails SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ? AND status = 'draft' AND text_hash = ?",
      [actorAccountId, now, existing.id, params.expectedTextHash],
    );
    if (!approved.affectedRows) throw new Error('Only the current draft can be approved.');

    // Register rule safeguard (status unverified until served or observed in repo file)
    await evidence.registerSafeguard({
      holeId: existing.hole_id,
      kind: 'rule',
      identifier: existing.tag,
      repoRef: null,
    });

    await recordAudit(db, {
      actorAccountId,
      action: 'guardrail.approve',
      entity: 'guardrail',
      entityId: existing.id,
      details: { tag: existing.tag },
    });

    return { guardrailId: existing.id, status: 'approved', approvedAt: toIsoUtc(now) };
  }

  async function retireGuardrail(
    actorAccountId: string,
    guardrailId: string,
  ): Promise<{ guardrailId: string; status: 'retired' }> {
    await db.execute("UPDATE guardrails SET status = 'retired' WHERE id = ?", [guardrailId]);
    await recordAudit(db, {
      actorAccountId,
      action: 'guardrail.retire',
      entity: 'guardrail',
      entityId: guardrailId,
    });
    return { guardrailId, status: 'retired' };
  }

  /**
   * Serve approved guardrails to coding agents (MCP `get_agent_guardrails`).
   * Serving an approved rule records Patched (rule) with provenance `served` (section 3.6 & M4 task 3).
   */
  async function serveApprovedGuardrails(params: {
    actorAccountId: string;
    area?: string;
    file?: string;
    files?: string[];
    repo?: string;
  }): Promise<
    Array<{ tag: string; text: string; paths: string[]; revision: number; isDemo: boolean }>
  > {
    const approved = await getGuardrails({ status: 'approved' });
    const files = params.files ?? (params.file ? [params.file] : []);
    const repoHoles = params.repo
      ? new Set(
          (
            await db.queryRows<{ hole_id: string }>(
              'SELECT DISTINCT hole_id FROM safeguards WHERE repo_ref = ?',
              [params.repo],
            )
          ).map((row) => row.hole_id),
        )
      : null;
    const candidates = approved.filter((g) => {
      if ((repoHoles && !repoHoles.has(g.holeId)) || !validPaths(g.paths)) return false;
      if (params.area && g.areaName?.toLowerCase() !== params.area.toLowerCase()) {
        return false;
      }
      return (
        !files.length ||
        !g.paths.length ||
        files.some((file) => g.paths.some((path) => matchesPath(file, path)))
      );
    });

    const filtered = await createViewerAccess(
      db,
      deps.permissions,
      params.actorAccountId,
    ).filterHoles(candidates);
    for (const g of filtered) {
      const sgId = await evidence.registerSafeguard({
        holeId: g.holeId,
        kind: 'rule',
        identifier: g.tag,
        repoRef: null,
        initialStatus: 'protected',
      });
      await evidence.recordEvidence({
        holeId: g.holeId,
        safeguardId: sgId,
        safeguardKind: 'rule',
        label: 'patched',
        provenance: 'served',
        ref: `mcp:get_agent_guardrails:${g.tag}:r${g.revision}`,
        recordedBy: params.actorAccountId,
        humanConfirmed: true,
      });
    }

    return filtered.map((g) => ({
      tag: g.tag,
      text: g.text,
      paths: g.paths,
      revision: g.revision,
      isDemo: g.isDemo,
    }));
  }

  // Rule checks (section 3.12)
  function validatedCases(input: unknown) {
    const result = z.array(RuleCheckCaseSchema).min(1).max(20).safeParse(input);
    if (!result.success || Buffer.byteLength(JSON.stringify(result.data)) > 100_000) {
      throw new Error('Supply 1 to 20 labeled rule-check cases within 100 KB.');
    }
    return result.data;
  }

  // Keep only a fingerprint of the reviewer-approved labels and examples.
  // The caller resupplies the examples for the one background run.
  function caseDigest(cases: RuleCheckCase[]) {
    return createHash('sha256').update(JSON.stringify(cases)).digest('hex');
  }

  async function saveRuleCheckCases(
    actorAccountId: string,
    params: { guardrailId: string; cases: RuleCheckCase[] },
  ): Promise<{ guardrailId: string; savedCount: number }> {
    const gr = await db.queryOne<{ id: string; revision: number }>(
      'SELECT id, revision FROM guardrails WHERE id = ?',
      [params.guardrailId],
    );
    if (!gr) throw new Error('Guardrail not found.');

    const cases = validatedCases(params.cases);
    const key = `rulecheck.cases.${gr.id}`;
    await db.execute(
      `INSERT INTO settings (scope_key, key_name, value, updated_by, updated_at)
       VALUES ('site', ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
      [key, JSON.stringify({ digest: caseDigest(cases) }), actorAccountId, nowUtcSql()],
    );
    return { guardrailId: gr.id, savedCount: params.cases.length };
  }

  async function startRuleCheck(
    actorAccountId: string,
    guardrailId: string,
    suppliedCases?: unknown,
  ): Promise<{
    ruleCheckId: string;
    jobId: string;
    channel: string;
    realtimeToken: string | null;
  }> {
    const gr = await db.queryOne<{ id: string; revision: number; is_demo: boolean }>(
      "SELECT id, revision, is_demo FROM guardrails WHERE id = ? AND status <> 'retired'",
      [guardrailId],
    );
    if (!gr) throw new Error('Guardrail not found.');

    const casesRow = await db.queryOne<{ value: unknown }>(
      "SELECT value FROM settings WHERE scope_key = 'site' AND key_name = ?",
      [`rulecheck.cases.${gr.id}`],
    );
    const cases = gr.is_demo ? DEMO_RULE_CHECK_CASES : validatedCases(suppliedCases);
    if (
      !gr.is_demo &&
      parseJsonCol<{ digest?: string }>(casesRow?.value, {}).digest !== caseDigest(cases)
    ) {
      throw new Error('Review and save this case set before running a check.');
    }

    const ruleCheckId = ulid();
    const now = nowUtcSql();
    await db.execute(
      `INSERT INTO rule_checks
       (id, guardrail_id, guardrail_revision, case_set, model, prompt_version, status, results, counts, verdict, created_at, finished_at)
       VALUES (?, ?, ?, ?, 'claude-sonnet-4-6', ?, 'queued', NULL, NULL, NULL, ?, NULL)`,
      [
        ruleCheckId,
        gr.id,
        gr.revision,
        JSON.stringify({ digest: caseDigest(cases) }),
        RULE_CHECK_PROMPT_VERSION,
        now,
      ],
    );

    let job: Awaited<ReturnType<JobManager['createJob']>> | undefined;
    try {
      job = await jobs.createJob({
        kind: 'rule_check',
        requestedBy: actorAccountId,
        progress: { step: 'queued', ruleCheckId, completed: 0, total: cases.length },
      });
      await jobs.enqueue('cc-rulecheck', {
        jobId: job.jobId,
        ruleCheckId,
        guardrailId: gr.id,
        ...(gr.is_demo ? {} : { cases }),
      });
      return { ruleCheckId, ...job };
    } catch {
      // A push can fail after delivery. Do not overwrite a claimed or completed run.
      const failed = await db.execute(
        "UPDATE rule_checks SET status = 'failed', finished_at = ? WHERE id = ? AND status = 'queued'",
        [nowUtcSql(), ruleCheckId],
      );
      if (job && failed.affectedRows) {
        await jobs.updateJob({
          jobId: job.jobId,
          kind: 'rule_check',
          status: 'failed',
          error: 'Could not queue the rule check.',
        });
      }
      throw new Error('Could not queue the rule check.');
    }
  }

  type CheckDelivery = {
    jobId: string;
    ruleCheckId: string;
    guardrailId: string;
    cases?: unknown;
  };

  async function runRuleCheckConsumer(body: CheckDelivery): Promise<{ verdict: string }> {
    // Only the first delivery may spend model budget or write evidence.
    const claim = await db.execute(
      `UPDATE rule_checks SET status = 'running'
       WHERE id = ? AND guardrail_id = ? AND status = 'queued'`,
      [body.ruleCheckId, body.guardrailId],
    );
    if (claim.affectedRows !== 1) {
      const saved = await db.queryOne<{ verdict: string }>(
        "SELECT verdict FROM rule_checks WHERE id = ? AND guardrail_id = ? AND status = 'done'",
        [body.ruleCheckId, body.guardrailId],
      );
      return { verdict: saved?.verdict ?? 'incomplete' };
    }

    try {
      return await scoreRuleCheck(body);
    } catch {
      // Never forward provider errors, case text or queue payloads into diagnostics.
      await db.execute(
        `UPDATE rule_checks SET status = 'failed', finished_at = ?, verdict = NULL
         WHERE id = ? AND (status = 'running' OR
           (status = 'done' AND verdict = 'improved' AND NOT EXISTS
             (SELECT 1 FROM evidence WHERE ref = ?)))`,
        [nowUtcSql(), body.ruleCheckId, `rule_check:${body.ruleCheckId}`],
      );
      await jobs.updateJob({
        jobId: body.jobId,
        kind: 'rule_check',
        status: 'failed',
        error: 'Rule check interrupted. Review the current revision and cases before restarting.',
      });
      return { verdict: 'incomplete' };
    }
  }

  async function scoreRuleCheck(body: CheckDelivery): Promise<{ verdict: string }> {
    // Leave room for a final matched pair (2 × 25 s plus 2 × 15 s), then persist
    // the outcome before the 900-second Forge consumer deadline.
    const lastPairStart = Date.now() + 780_000;
    const rc = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM rule_checks WHERE id = ?',
      [body.ruleCheckId],
    );
    const draftGr = await db.queryOne<{
      id: string;
      hole_id: string;
      text: string;
      project_id: string;
      is_demo: boolean;
      revision: number;
    }>(
      `SELECT g.id, g.hole_id, g.text, cc.project_id, g.is_demo, g.revision FROM guardrails g
       JOIN holes h ON h.id = g.hole_id JOIN close_calls cc ON cc.id = h.close_call_id
       WHERE g.id = ? AND g.status <> 'retired'`,
      [body.guardrailId],
    );
    if (!rc) throw new Error('Rule check unavailable.');
    const cases = draftGr?.is_demo ? DEMO_RULE_CHECK_CASES : validatedCases(body.cases);
    if (
      !draftGr ||
      rc['guardrail_id'] !== draftGr.id ||
      Number(rc['guardrail_revision']) !== Number(draftGr.revision) ||
      !cases?.length ||
      parseJsonCol<{ digest?: string }>(rc['case_set'], {}).digest !== caseDigest(cases)
    ) {
      throw new Error('The revision or case set changed.');
    }
    const approvedRows = await db.queryRows<{ text: string }>(
      `SELECT g.text FROM guardrails g JOIN holes h ON h.id = g.hole_id JOIN close_calls cc ON cc.id = h.close_call_id
       WHERE g.status = 'approved' AND g.id <> ? AND cc.project_id = ? AND g.is_demo = ?`,
      [draftGr.id, draftGr.project_id, Boolean(draftGr.is_demo)],
    );
    const baselineRules = approvedRows.map((r) => r.text);
    const draftRules = [...baselineRules, draftGr.text];

    const scoredRuns: ScoredCaseRun[] = [];
    let usedModel: string | undefined;

    for (let i = 0; i < cases.length; i += 1) {
      if (Date.now() >= lastPairStart) throw new Error('Review deadline reached.');
      const c = cases[i]!;
      // Randomize baseline vs draft run order (section 3.12)
      const draftFirst = randomInt(2) === 1;

      const evalConfig = async (rules: string[]) => {
        const reviewRes = await llm.callJson({
          tier: 'large',
          messages: buildBlindedReviewMessages({ rulesText: rules, diffExcerpt: c.diffExcerpt }),
          schema: ReferenceReviewOutputSchema,
          timeoutMs: 25000,
        });
        if (!reviewRes.ok) {
          return {
            status: 'incomplete' as const,
            flaggedWithDefectAndConsequence: false,
            flaggedAny: false,
            askedClarifyingQuestion: false,
          };
        }
        if (usedModel && usedModel !== reviewRes.model) throw new Error('Reference model changed.');
        usedModel = reviewRes.model;

        let namesDefectAndConsequence = false;
        if (reviewRes.data.action === 'flag' && c.expectedBehavior === 'flag') {
          // Separate blinded scoring call checking both defect + consequence (section 3.12)
          const scoreRes = await llm.callJson({
            tier: 'small',
            messages: [
              {
                role: 'system',
                content:
                  'Score whether the review finding explicitly names BOTH the concrete defect and its consequence. A vague warning does NOT count. Respond ONLY with JSON: {"namesDefectAndConsequence":boolean}.',
              },
              {
                role: 'user',
                content: `Expected defect: ${c.expectedDefect ?? c.category}\nFinding: ${reviewRes.data.finding}\nConsequence: ${reviewRes.data.consequence}`,
              },
            ],
            schema: BlindedScoreSchema,
          });
          if (!scoreRes.ok)
            return {
              status: 'incomplete' as const,
              flaggedWithDefectAndConsequence: false,
              flaggedAny: false,
              askedClarifyingQuestion: false,
            };
          namesDefectAndConsequence = scoreRes.data.namesDefectAndConsequence;
        }

        return {
          status: 'ok' as const,
          flaggedWithDefectAndConsequence: namesDefectAndConsequence,
          flaggedAny: reviewRes.data.action === 'flag',
          askedClarifyingQuestion: reviewRes.data.action === 'ask',
        };
      };

      const firstOut = await evalConfig(draftFirst ? draftRules : baselineRules);
      const secondOut = await evalConfig(draftFirst ? baselineRules : draftRules);

      scoredRuns.push({
        caseId: String(i + 1),
        category: c.category,
        expectedBehavior: c.expectedBehavior,
        baseline: draftFirst ? secondOut : firstOut,
        draft: draftFirst ? firstOut : secondOut,
      });

      await jobs.updateJob({
        jobId: body.jobId,
        kind: 'rule_check',
        status: 'running',
        progress: {
          step: 'scoring',
          ruleCheckId: body.ruleCheckId,
          completed: i + 1,
          total: cases.length,
        },
      });
    }

    const { counts, verdict } = computeRuleCheckVerdict(scoredRuns);
    const now = nowUtcSql();

    const completed = await db.execute(
      `UPDATE rule_checks
       SET status = 'done', model = COALESCE(?, model), results = ?, counts = ?, verdict = ?, finished_at = ?
       WHERE id = ? AND status = 'running' AND EXISTS (
         SELECT 1 FROM guardrails g WHERE g.id = ? AND g.revision = ? AND g.status <> 'retired'
       )`,
      [
        usedModel ?? null,
        JSON.stringify(scoredRuns),
        JSON.stringify(counts),
        verdict,
        now,
        body.ruleCheckId,
        draftGr.id,
        draftGr.revision,
      ],
    );
    if (completed.affectedRows !== 1) throw new Error('The rule revision is no longer active.');

    if (verdict === 'improved') {
      await evidence.recordEvidence({
        ruleCheckId: body.ruleCheckId,
        holeId: draftGr.hole_id,
        safeguardId: null,
        label: 'demonstrated',
        provenance: 'attested',
        ref: `rule_check:${body.ruleCheckId}`,
        recordedBy: null,
        humanConfirmed: true,
      });
    }

    await jobs.updateJob({
      jobId: body.jobId,
      kind: 'rule_check',
      status: 'done',
      progress: {
        step: 'done',
        ruleCheckId: body.ruleCheckId,
        completed: cases.length,
        total: cases.length,
      },
    });

    return { verdict };
  }

  async function getRuleCheck(ruleCheckOrGuardrailId: string): Promise<RuleCheckResponse | null> {
    const row = await db.queryOne<Record<string, unknown>>(
      `SELECT * FROM rule_checks
       WHERE id = ? OR guardrail_id = ?
       ORDER BY id DESC LIMIT 1`,
      [ruleCheckOrGuardrailId, ruleCheckOrGuardrailId],
    );
    if (!row) return null;
    return {
      id: String(row['id']),
      guardrailId: String(row['guardrail_id']),
      guardrailRevision: Number(row['guardrail_revision']),
      model: String(row['model']),
      promptVersion: String(row['prompt_version']),
      status: String(row['status']) as RuleCheckResponse['status'],
      verdict: row['verdict'] ? (String(row['verdict']) as RuleCheckResponse['verdict']) : null,
      counts: parseJsonCol(row['counts'], null),
      label: RULE_CHECK_LABEL,
      createdAt: toIsoUtc(row['created_at']),
      finishedAt: toIsoUtcNullable(row['finished_at']),
    };
  }

  return {
    draftGuardrailForHole,
    getGuardrails,
    editGuardrail,
    approveGuardrail,
    retireGuardrail,
    serveApprovedGuardrails,
    saveRuleCheckCases,
    startRuleCheck,
    runRuleCheckConsumer,
    getRuleCheck,
  };
}
