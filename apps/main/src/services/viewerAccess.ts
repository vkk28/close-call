import type { DbClient } from '../platform/db';
import type { PermissionGate } from '../platform/permissions';
import { getScopedSettings } from '../platform/settingsStore';

type Source = {
  id: string;
  project_id: string;
  issue_id: string | null;
  is_demo: number | boolean;
  source_ref: string | null;
  product: string | null;
  status: string;
  visible_to: string | null;
};

function extractPrincipalAccountId(obj?: Record<string, unknown>): unknown {
  if (!obj) return undefined;
  if (typeof obj['accountId'] === 'string') return obj['accountId'];
  const principal = obj['principal'];
  if (typeof principal === 'string') return principal;
  if (principal && typeof principal === 'object') {
    const nested = (principal as Record<string, unknown>)['accountId'];
    if (typeof nested === 'string') return nested;
  }
  return undefined;
}

export function requireViewer(
  context?: Record<string, unknown>,
  payload?: Record<string, unknown>,
): string {
  const payloadContext =
    payload?.['context'] && typeof payload['context'] === 'object'
      ? (payload['context'] as Record<string, unknown>)
      : undefined;
  const viewer = extractPrincipalAccountId(context) ?? extractPrincipalAccountId(payloadContext);
  if (typeof viewer !== 'string' || !viewer.trim() || viewer === 'anonymous') deny();
  return viewer;
}

export function requireDevelopment(context: Record<string, unknown>) {
  if (context['environmentType'] !== 'DEVELOPMENT') deny();
}

function deny(): never {
  throw new Error('This action or record is unavailable to the current viewer.');
}

export async function queryByIds<T extends Record<string, unknown>>(
  db: DbClient,
  statement: string,
  ids: string[],
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += 100) {
    const batch = unique.slice(i, i + 100);
    out.push(
      ...(await db.queryRows<T>(statement.replace(':ids', batch.map(() => '?').join(',')), batch)),
    );
  }
  return out;
}

// Create once per invocation. Authority comes from the stored record and the invoking
// user's current product permissions, never a project supplied alongside an object ID.
export function createViewerAccess(db: DbClient, permissions: PermissionGate, viewer: string) {
  const browseCache = new Map<string, Promise<boolean>>();
  function canBrowse(project: string) {
    if (!project || !viewer) return Promise.resolve(false);
    if (!browseCache.has(project)) {
      browseCache.set(
        project,
        permissions.isViewerInTeam(viewer, project, 'browse').catch(() => false),
      );
    }
    return browseCache.get(project)!;
  }

  async function requireProject(project: string, role: 'read' | 'team' | 'admin' = 'read') {
    if (!(await canBrowse(project))) deny();
    if (role === 'admin' && !(await permissions.canCreateJiraComponent(project))) deny();
    if (role === 'team') {
      const { teamDefinition } = await getScopedSettings(db, 'project:' + project);
      if (
        teamDefinition !== 'browse' &&
        !(await permissions.isViewerInTeam(viewer, project, teamDefinition))
      )
        deny();
    }
  }

  async function visibleIds(ids: string[], includeOwnSuggestions = false) {
    const rows = await queryByIds<Source>(
      db,
      `SELECT cc.id, cc.project_id, cc.issue_id, cc.is_demo, cc.status, cc.visible_to,
              s.source_ref, s.product
         FROM close_calls cc LEFT JOIN signals s ON s.close_call_id = cc.id
        WHERE cc.id IN (:ids)`,
      ids,
    );
    const sources = new Map<string, Set<string>>();
    const projects = new Map<string, string>();
    const refs = new Set<string>();
    for (const row of rows) {
      if (
        row.status !== 'confirmed' &&
        !(includeOwnSuggestions && row.status === 'suggested' && row.visible_to === viewer)
      )
        continue;
      const required = sources.get(row.id) ?? new Set<string>();
      sources.set(row.id, required);
      projects.set(row.id, row.project_id);
      // Only fixture signals lack a product source. Live reports made inside
      // the exercise still require the linked issue and any merged comments.
      if (row.is_demo && (!row.source_ref || row.source_ref === 'demo:' + row.id)) continue;
      if (row.issue_id) required.add('jira:issue:' + row.issue_id);
      const ref = row.source_ref;
      // A linked issue gates companion and MCP signals. A manual standalone
      // report belongs to its Jira project. Neither is a visibility grant.
      if (row.product === 'bitbucket' || row.product === 'mcp') {
        if (!row.issue_id) required.add('unavailable');
      } else if (ref && !ref.startsWith('manual:')) {
        required.add(ref);
      } else if (!ref && !row.issue_id) {
        required.add('unavailable');
      }
      for (const source of required) refs.add(source);
    }
    // Confluence-only saves use a synthetic project and require their page/comment.
    const allowed = new Set<string>();
    for (const project of new Set(projects.values())) {
      if (project !== 'confluence' && (await canBrowse(project))) allowed.add(project);
    }
    const vis = refs.size ? await permissions.visibleTo(viewer, [...refs]) : {};
    const visible = new Set<string>();
    for (const [id, required] of sources) {
      const project = projects.get(id)!;
      if (
        !allowed.has(project) &&
        !(project === 'confluence' && [...required].some((r) => r.startsWith('confluence:')))
      )
        continue;
      // Merged records have one consequence, which cannot be separated by signal.
      if (![...required].every((ref) => ref !== 'unavailable' && vis[ref] === true)) continue;
      visible.add(id);
    }
    return visible;
  }

  async function filterHoles<T extends { holeId: string }>(items: T[]): Promise<T[]> {
    const rows = await queryByIds<{ id: string; close_call_id: string }>(
      db,
      'SELECT id, close_call_id FROM holes WHERE id IN (:ids)',
      items.map((i) => i.holeId),
    );
    const visible = await visibleIds(rows.map((r) => r.close_call_id));
    const allowed = new Set(rows.filter((r) => visible.has(r.close_call_id)).map((r) => r.id));
    return items.filter((item) => allowed.has(item.holeId));
  }

  async function requireHole(holeId: string, role: 'read' | 'team' | 'admin' = 'read') {
    if (!(await filterHoles([{ holeId }])).length) deny();
    if (role !== 'read') {
      const row = await db.queryOne<{ project_id: string }>(
        'SELECT cc.project_id FROM holes h JOIN close_calls cc ON cc.id = h.close_call_id WHERE h.id = ?',
        [holeId],
      );
      if (!row) deny();
      await requireProject(row.project_id, role);
    }
  }

  async function requireRecipient(
    id: string,
    mode: 'check' | 'recipient' | 'pair' = 'recipient',
    write = false,
  ) {
    const joins = {
      recipient: '',
      check: 'LEFT JOIN exposure_checks ec ON ec.recipient_id = r.id',
      pair: 'JOIN contrast_pairs p ON p.recipient_id = r.id',
    };
    const where = { recipient: 'r.id = ?', check: '(ec.id = ? OR r.id = ?)', pair: 'p.id = ?' };
    const row = await db.queryOne<{ project_id: string }>(
      `SELECT r.project_id FROM callback_recipients r JOIN callbacks c ON c.id = r.callback_id
       ${joins[mode]} WHERE ${where[mode]} AND c.status = 'sent' AND r.delivered_at IS NOT NULL LIMIT 1`,
      mode === 'check' ? [id, id] : [id],
    );
    if (!row) deny();
    await requireProject(row.project_id, write ? 'team' : 'read');
  }

  async function authorize(name: string, input: Record<string, unknown>) {
    const key = (field: string) =>
      typeof input[field] === 'string' ? (input[field] as string) : '';
    // The resolver must use exactly the value we authorize, including when it
    // accepts an alternate ID. Never coerce an array or use a different fallback.
    const aliases: Record<string, [string, string]> = {
      getChallenge: ['challengeId', 'holeId'],
      getRuleCheck: ['ruleCheckId', 'guardrailId'],
      getExposureCheck: ['checkId', 'recipientId'],
    };
    if (Object.hasOwn(aliases, name)) {
      const fields = aliases[name]!.filter((field) => Object.hasOwn(input, field));
      if (
        !fields.length ||
        fields.some((field) => !key(field).trim() || key(field) !== key(fields[0]!))
      )
        deny();
    }
    const project = key('projectId');
    switch (name) {
      case 'getSettings': {
        const scope = key('scopeKey');
        if (scope.startsWith('project:')) return requireProject(scope.slice(8));
        break;
      }
      case 'getAdminAccess':
      case 'getPageCloseCalls':
      case 'runSampleExercise':
      case 'runCounterexampleSearch':
      case 'getReadinessStatus':
      case 'getCrossTeamView':
      case 'getProtectionStatus':
      case 'getGuardrails':
      case 'getSuggestion':
      case 'confirmCloseCall':
      case 'dismissSuggestion':
        // These handlers are viewer-filtered or return public, de-identified data.
        return;
      case 'getIssueCloseCalls':
      case 'getForeshadowing':
      case 'reportCloseCall': {
        await requireProject(project);
        if (!key('issueId') && name === 'reportCloseCall') return;
        const issue = await permissions.resolveIssue?.(key('issueId'));
        if (
          !issue ||
          issue.id !== key('issueId') ||
          (issue.projectKey !== project && issue.projectId !== project)
        )
          deny();
        return;
      }
      case 'getDefenseMap':
      case 'getCell':
      case 'getExcludePersonView':
      case 'getPatternTimeline':
      case 'getPrivacyInspection':
      case 'getProtectionEffectiveness':
      case 'getDependencyIntelligence':
      case 'getDecisionDriftEvents':
      case 'getProjectRealtimeToken':
      case 'getMacroMap':
      case 'getGadgetSummary':
      case 'inferArea':
      case 'getCallbackInbox':
      case 'getCallback':
      case 'getCallbackDrafts':
      case 'getPendingContrastPairs':
        return requireProject(project);
      case 'getCrossTeamVerificationMatrix': {
        await requireProject(project);
        const challengeId = key('challengeId');
        if (!challengeId) return;
        const ch = await db.queryOne<{
          hole_id: string;
          source_project_id: string;
          source_close_call_id: string;
        }>(
          `SELECT ch.hole_id, cc.project_id AS source_project_id, cc.id AS source_close_call_id
           FROM challenges ch
           JOIN holes h ON h.id = ch.hole_id
           JOIN close_calls cc ON cc.id = h.close_call_id
           WHERE ch.id = ?
           ORDER BY ch.revision DESC LIMIT 1`,
          [challengeId],
        );
        if (!ch) deny();
        if (ch.source_project_id === project) return;
        const recipient = await db.queryOne<{ ok: number }>(
          `SELECT 1 AS ok FROM callbacks cb
           JOIN callback_recipients cr ON cr.callback_id = cb.id
           WHERE cb.source_close_call_id = ? AND cr.project_id = ? AND cb.status = 'sent' AND cr.delivered_at IS NOT NULL
           LIMIT 1`,
          [ch.source_close_call_id, project],
        );
        if (recipient) return;
        const verifiedParticipant = await db.queryOne<{ ok: number }>(
          `SELECT 1 AS ok FROM team_verifications
           WHERE challenge_id = ? AND project_id = ?
           LIMIT 1`,
          [challengeId, project],
        );
        if (verifiedParticipant) return;
        return requireHole(ch.hole_id, 'read');
      }
      case 'recordTeamVerification': {
        await requireProject(project, 'team');
        const challengeId = key('challengeId');
        const ch = await db.queryOne<{
          hole_id: string;
          source_project_id: string;
          source_close_call_id: string;
        }>(
          `SELECT ch.hole_id, cc.project_id AS source_project_id, cc.id AS source_close_call_id
           FROM challenges ch
           JOIN holes h ON h.id = ch.hole_id
           JOIN close_calls cc ON cc.id = h.close_call_id
           WHERE ch.id = ? AND ch.status = 'active'
           ORDER BY ch.revision DESC LIMIT 1`,
          [challengeId],
        );
        if (!ch) deny();
        if (ch.source_project_id === project) return;
        const recipient = await db.queryOne<{ ok: number }>(
          `SELECT 1 AS ok FROM callbacks cb
           JOIN callback_recipients cr ON cr.callback_id = cb.id
           WHERE cb.source_close_call_id = ? AND cr.project_id = ? AND cb.status = 'sent' AND cr.delivered_at IS NOT NULL
           LIMIT 1`,
          [ch.source_close_call_id, project],
        );
        if (recipient) return;
        return requireHole(ch.hole_id, 'read');
      }
      case 'reviewDecisionDrift': {
        const driftRow = await db.queryOne<{ project_id: string; source_ref: string }>(
          'SELECT project_id, source_ref FROM decision_drift_events WHERE id = ?',
          [key('driftId')],
        );
        if (!driftRow) deny();
        await requireProject(driftRow.project_id, 'team');
        const vis = await permissions.visibleTo(viewer, [driftRow.source_ref]);
        if (vis[driftRow.source_ref] !== true) deny();
        return;
      }
      case 'getHole':
      case 'getRecordedRuns':
      case 'investigateProtectionLoss':
        return requireHole(key('holeId'));
      case 'proposeChallenge':
      case 'recordOwnerConfirmation':
      case 'createRepairWorkItem':
        return requireHole(key('holeId'), 'team');
      case 'getChallenge':
      case 'approveChallenge':
      case 'retireChallenge':
      case 'confirmDrill': {
        const id = key('challengeId') || (name === 'getChallenge' ? key('holeId') : '');
        const row =
          name === 'confirmDrill'
            ? await db.queryOne<{ hole_id: string }>(
                'SELECT c.hole_id FROM fire_drills d JOIN challenges c ON c.id = d.challenge_id WHERE d.id = ?',
                [key('drillId')],
              )
            : await db.queryOne<{ hole_id: string }>(
                `SELECT hole_id FROM challenges WHERE id = ? ${name === 'getChallenge' ? 'OR hole_id = ?' : ''} ORDER BY revision DESC LIMIT 1`,
                name === 'getChallenge' ? [id, id] : [id],
              );
        if (!row) deny();
        return requireHole(row.hole_id, name === 'getChallenge' ? 'read' : 'team');
      }
      case 'approveCallback':
      case 'withdrawCallback':
      case 'acceptContrastPair':
      case 'disputeContrastPair': {
        const pair = name.endsWith('ContrastPair');
        const source = await db.queryOne<{
          source_project_id: string;
          source_close_call_id: string;
        }>(
          `SELECT c.source_project_id, c.source_close_call_id FROM callbacks c
           ${pair ? "JOIN contrast_pairs p ON p.callback_id = c.id WHERE p.id = ? AND c.status = 'sent'" : 'WHERE c.id = ?'}`,
          [key(pair ? 'pairId' : 'callbackId')],
        );
        if (!source || !(await visibleIds([source.source_close_call_id])).size) deny();
        return requireProject(source.source_project_id, 'admin');
      }
      case 'getExposureCheck':
        return requireRecipient(key('checkId') || key('recipientId'), 'check');
      case 'confirmExposureCheck':
        return requireRecipient(key('checkId'), 'check', true);
      case 'approveContrastPair':
        return requireRecipient(key('pairId'), 'pair', true);
      case 'startExposureCheck':
      case 'respondToCallback':
      case 'reassessFix':
      case 'proposeContrastPair':
        return requireRecipient(key('recipientId'), 'recipient', true);
      case 'getRuleCheck':
      case 'editGuardrail':
      case 'approveGuardrail':
      case 'retireGuardrail':
      case 'saveRuleCheckCases':
      case 'startRuleCheck': {
        const id =
          name === 'getRuleCheck' ? key('ruleCheckId') || key('guardrailId') : key('guardrailId');
        const row = await db.queryOne<{ hole_id: string }>(
          `SELECT g.hole_id FROM guardrails g ${name === 'getRuleCheck' ? 'LEFT JOIN rule_checks rc ON rc.guardrail_id = g.id WHERE g.id = ? OR rc.id = ?' : 'WHERE g.id = ?'} LIMIT 1`,
          name === 'getRuleCheck' ? [id, id] : [id],
        );
        if (!row) deny();
        return requireHole(row.hole_id, name === 'getRuleCheck' ? 'read' : 'admin');
      }
      case 'createJiraComponentForArea': {
        const row = await db.queryOne<{ project_id: string }>(
          'SELECT project_id FROM areas WHERE id = ?',
          [key('areaId')],
        );
        if (!row) deny();
        return requireProject(row.project_id, 'admin');
      }
      case 'getJob': {
        const owner = await db.queryOne<{ requested_by: string }>(
          'SELECT requested_by FROM jobs WHERE id = ?',
          [key('jobId')],
        );
        if (owner?.requested_by !== viewer) deny();
        return;
      }
      case 'updateSettings':
      case 'startBackfill':
      case 'previewClassification':
      case 'getBridgeConfig':
      case 'rotateBridgeSecret':
      case 'getLlmUsage':
      case 'getGraphHealth':
      case 'loadDemo':
      case 'getDemoStatus':
      case 'resetDemo':
      case 'removeDemo':
      case 'devInvoke':
        break;
      default:
        deny();
    }
    if (!(await permissions.isSiteAdmin?.())) deny();
  }

  return {
    authorize,
    canBrowse,
    requireProject,
    requireRecipient,
    requireHole,
    visibleIds,
    filterHoles,
  };
}
