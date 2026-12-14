import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionGate } from '../platform/permissions';
import { saveScopedSettings } from '../platform/settingsStore';
import { createTestDb, type TestDbHandle } from '../test-utils/sqliteTestDb';
import { createViewerAccess, requireDevelopment, requireViewer } from './viewerAccess';

const denied = /unavailable to the current viewer/;
const viewer = 'account-1';
let handle: TestDbHandle;

function access(overrides: Partial<PermissionGate> = {}) {
  return createViewerAccess(
    handle.db,
    {
      isViewerInTeam: async (_, project, group) => project === 'BILL' && group === 'browse',
      visibleTo: async (_, refs) => Object.fromEntries(refs.map((ref) => [ref, true])),
      canCreateJiraComponent: async () => false,
      ...overrides,
    },
    viewer,
  );
}

async function save(id: string, project = 'BILL', issue: string | null = '123') {
  await handle.db.execute(
    `INSERT INTO close_calls
       (id,project_id,issue_id,consequence,impact_class,path,status,origin,occurred_at,created_at,updated_at)
     VALUES (?,?,?,'Duplicate charge','money','[]','confirmed','explicit',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
    [id, project, issue],
  );
}

async function signal(call: string, ref: string, product = 'jira') {
  await handle.db.execute(
    `INSERT INTO signals (id,close_call_id,kind,product,source_ref,occurred_at,created_at)
     VALUES (?,?,'thanks',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
    [ref, call, product, ref],
  );
}

describe('invocation and stored-record permissions', () => {
  beforeEach(async () => {
    handle = await createTestDb();
  });
  afterEach(() => handle.close());

  it('requires the Forge viewer and an explicit development environment for dev entry', () => {
    for (const accountId of [undefined, null, ' ', 'anonymous', [viewer]]) {
      expect(() => requireViewer({ accountId, viewerAccountId: viewer })).toThrow(denied);
    }
    expect(requireViewer({ accountId: viewer })).toBe(viewer);
    for (const environmentType of [undefined, 'STAGING', 'PRODUCTION', 'development']) {
      expect(() => requireDevelopment({ environmentType })).toThrow(denied);
    }
    expect(() => requireDevelopment({ environmentType: 'DEVELOPMENT' })).not.toThrow();
  });

  it('denies privileged resolvers without a positive site administrator check and denies unknown names even to admins', async () => {
    const ordinary = access({ canCreateJiraComponent: async () => true });
    const admin = access({ isSiteAdmin: async () => true });
    const input = { projectId: 'BILL', isAdmin: true };
    for (const name of [
      'getSettings',
      'updateSettings',
      'startBackfill',
      'rotateBridgeSecret',
      'getBridgeConfig',
      'loadDemo',
      'resetDemo',
      'removeDemo',
      'devInvoke',
    ]) {
      await expect(ordinary.authorize(name, input)).rejects.toThrow(denied);
      await expect(admin.authorize(name, input)).resolves.toBeUndefined();
    }
    await expect(admin.authorize('unknown', input)).rejects.toThrow(denied);
    await expect(
      ordinary.authorize('getSettings', { scopeKey: 'project:BILL' }),
    ).resolves.toBeUndefined();
    await expect(ordinary.authorize('getSettings', { scopeKey: 'project:OTHER' })).rejects.toThrow(
      denied,
    );
  });

  it('requires every merged source, including the issue, and never trusts the project supplied with a hole', async () => {
    await save('merged');
    await signal('merged', 'jira:comment:123:7');
    await signal('merged', 'confluence:comment:8', 'confluence');
    await handle.db.execute(
      `INSERT INTO holes (id,close_call_id,layer_id,artifact_kind,created_at)
       VALUES ('gap','merged','tests','test_work_item',CURRENT_TIMESTAMP)`,
    );
    const input = { holeId: 'gap', projectId: 'OTHER' };
    await expect(access().authorize('getHole', input)).resolves.toBeUndefined();
    for (const hidden of ['jira:issue:123', 'jira:comment:123:7', 'confluence:comment:8']) {
      const restricted = access({
        visibleTo: async (_, refs) =>
          Object.fromEntries(refs.filter((r) => r !== hidden).map((r) => [r, true])),
      });
      await expect(restricted.filterHoles([{ holeId: 'gap' }])).resolves.toEqual([]);
      await expect(restricted.authorize('getHole', input)).rejects.toThrow(denied);
    }
    const outsider = access({ isViewerInTeam: async (_, project) => project === 'OTHER' });
    await expect(outsider.authorize('getHole', input)).rejects.toThrow(denied);
    await expect(outsider.authorize('getHole', { holeId: 'missing' })).rejects.toThrow(denied);
  });

  it('only includes the current viewer’s suggestions on request, with source checks intact', async () => {
    for (const id of ['mine', 'theirs', 'dismissed']) await save(id);
    await handle.db.execute(
      `UPDATE close_calls SET visible_to = CASE WHEN id='theirs' THEN 'account-2' ELSE ? END,
       status = CASE WHEN id='dismissed' THEN 'dismissed' ELSE 'suggested' END`,
      [viewer],
    );
    const ids = ['mine', 'theirs', 'dismissed'];
    await expect(access().visibleIds(ids)).resolves.toEqual(new Set());
    await expect(access().visibleIds(ids, true)).resolves.toEqual(new Set(['mine']));
    await expect(access({ visibleTo: async () => ({}) }).visibleIds(ids, true)).resolves.toEqual(
      new Set(),
    );
  });

  it('gates companion and MCP saves on a visible linked issue and standalone Confluence saves on their source', async () => {
    for (const product of ['bitbucket', 'mcp']) {
      await save(product);
      await signal(product, product + ':linked', product);
      await save(product + '-orphan', 'BILL', null);
      await signal(product + '-orphan', product + ':orphan', product);
    }
    await save('page', 'confluence', null);
    await signal('page', 'confluence:page:42', 'confluence');
    await save('unlinked', 'confluence', null);
    const ids = ['bitbucket', 'bitbucket-orphan', 'mcp', 'mcp-orphan', 'page', 'unlinked'];
    const jira = access({ visibleTo: async () => ({ 'jira:issue:123': true }) });
    const wiki = access({ visibleTo: async () => ({ 'confluence:page:42': true }) });
    await expect(jira.visibleIds(ids)).resolves.toEqual(new Set(['bitbucket', 'mcp']));
    await expect(wiki.visibleIds(ids)).resolves.toEqual(new Set(['page']));
  });

  it('uses the resolved Jira identity on issue reads and writes and scopes browse caching to an invocation', async () => {
    const isViewerInTeam = vi.fn(async () => true);
    const scoped = access({
      isViewerInTeam,
      resolveIssue: async () => ({ id: '123', projectId: '50', projectKey: 'BILL' }),
    });
    for (const name of ['getIssueCloseCalls', 'getForeshadowing', 'reportCloseCall']) {
      await expect(
        scoped.authorize(name, { projectId: 'BILL', issueId: '123' }),
      ).resolves.toBeUndefined();
      await expect(
        scoped.authorize(name, { projectId: '50', issueId: '123' }),
      ).resolves.toBeUndefined();
      await expect(scoped.authorize(name, { projectId: 'OTHER', issueId: '123' })).rejects.toThrow(
        denied,
      );
      await expect(scoped.authorize(name, { projectId: 'BILL', issueId: '456' })).rejects.toThrow(
        denied,
      );
    }
    expect(isViewerInTeam).toHaveBeenCalledTimes(3);
    isViewerInTeam.mockRejectedValueOnce(new Error('unavailable'));
    await expect(access({ isViewerInTeam }).canBrowse('BILL')).resolves.toBe(false);
  });

  it('separates source approval, delivery, read and receiver team write access', async () => {
    await save('source', 'OTHER');
    await handle.db.execute(
      `INSERT INTO callbacks (id,source_close_call_id,source_project_id,lesson,status,created_at)
       VALUES ('cb','source','OTHER','Check retries','draft',CURRENT_TIMESTAMP)`,
    );
    await handle.db.execute(
      `INSERT INTO callback_recipients (id,callback_id,project_id,match_info)
       VALUES ('receiver','cb','BILL','{}')`,
    );
    const input = { callbackId: 'cb', projectId: 'BILL', recipientId: 'receiver' };
    const sender = access({
      isViewerInTeam: async (_, project) => project === 'OTHER',
      canCreateJiraComponent: async (project) => project === 'OTHER',
    });
    const receiver = access();
    await expect(receiver.authorize('approveCallback', input)).rejects.toThrow(denied);
    await expect(sender.authorize('approveCallback', input)).resolves.toBeUndefined();
    await expect(receiver.authorize('getExposureCheck', input)).rejects.toThrow(denied);
    await handle.db.execute("UPDATE callbacks SET status='sent'");
    await expect(receiver.authorize('getExposureCheck', input)).rejects.toThrow(denied);
    await handle.db.execute('UPDATE callback_recipients SET delivered_at=CURRENT_TIMESTAMP');
    await expect(sender.authorize('getExposureCheck', input)).rejects.toThrow(denied);
    await expect(receiver.authorize('getExposureCheck', input)).resolves.toBeUndefined();
    await saveScopedSettings(handle.db, 'project:BILL', { teamDefinition: 'reviewers' }, null);
    await expect(receiver.authorize('respondToCallback', input)).rejects.toThrow(denied);
    const team = access({
      isViewerInTeam: async (_, project, role) =>
        project === 'BILL' && ['browse', 'reviewers'].includes(role),
    });
    await expect(team.authorize('respondToCallback', input)).resolves.toBeUndefined();
    await handle.db.execute("UPDATE callbacks SET status='withdrawn'");
    await expect(team.authorize('respondToCallback', input)).rejects.toThrow(denied);
  });

  it('rejects conflicting or malformed primary IDs even when the fallback ID is accessible', async () => {
    await save('source');
    handle.raw.exec(`
      INSERT INTO holes (id,close_call_id,layer_id,artifact_kind,created_at)
        VALUES ('gap','source','tests','test_work_item',CURRENT_TIMESTAMP);
      INSERT INTO challenges (id,hole_id,revision,owner_account_id,status,examples,versions,scope,approvals,created_at,updated_at)
        VALUES ('challenge','gap',1,'owner','active','[]','[]','{}','[]',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
      INSERT INTO guardrails (id,tag,hole_id,text,text_hash,paths,revision,status,created_at)
        VALUES ('guard','tag','gap','Check retries','hash','[]',1,'draft',CURRENT_TIMESTAMP);
      INSERT INTO callbacks (id,source_close_call_id,source_project_id,lesson,status,created_at)
        VALUES ('cb','source','BILL','Check retries','sent',CURRENT_TIMESTAMP);
      INSERT INTO callback_recipients (id,callback_id,project_id,match_info,delivered_at)
        VALUES ('receiver','cb','BILL','{}',CURRENT_TIMESTAMP);
    `);
    const gate = access();
    for (const [name, primary, fallback, id] of [
      ['getChallenge', 'challengeId', 'holeId', 'gap'],
      ['getRuleCheck', 'ruleCheckId', 'guardrailId', 'guard'],
      ['getExposureCheck', 'checkId', 'recipientId', 'receiver'],
    ] as const) {
      await expect(gate.authorize(name, { [fallback]: id })).resolves.toBeUndefined();
      for (const invalid of [['another'], 123, '', 'another', null]) {
        await expect(gate.authorize(name, { [primary]: invalid, [fallback]: id })).rejects.toThrow(
          denied,
        );
      }
    }
  });

  it('keeps job progress private to the requesting viewer', async () => {
    await handle.db.execute(
      `INSERT INTO jobs (id,kind,status,requested_by,created_at,updated_at)
       VALUES ('job','scan','done',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
      [viewer],
    );
    await expect(access().authorize('getJob', { jobId: 'job' })).resolves.toBeUndefined();
    await handle.db.execute("UPDATE jobs SET requested_by='other'");
    await expect(
      access().authorize('getJob', { jobId: 'job', requestedBy: viewer }),
    ).rejects.toThrow(denied);
  });

  it('extracts Forge Rovo action principals while rejecting untrusted payload accountId', () => {
    expect(requireViewer({ accountId: 'acc-1' })).toBe('acc-1');
    expect(requireViewer({ principal: { accountId: 'acc-rovo' } })).toBe('acc-rovo');
    expect(requireViewer({ principal: 'acc-str' })).toBe('acc-str');
    expect(requireViewer({}, { context: { accountId: 'acc-env' } })).toBe('acc-env');
    expect(requireViewer({}, { context: { principal: { accountId: 'acc-env-p' } } })).toBe(
      'acc-env-p',
    );
    expect(() => requireViewer({}, { accountId: 'spoofed' })).toThrow(denied);
    expect(() => requireViewer({ principal: { accountId: 'anonymous' } })).toThrow(denied);
  });

  it('blocks cross-project challenge IDOR on getCrossTeamVerificationMatrix and recordTeamVerification', async () => {
    await save('other_cc', 'OTHER', '999');
    await signal('other_cc', 'jira:issue:999');
    handle.raw.exec(`
      INSERT INTO holes (id,close_call_id,layer_id,artifact_kind,created_at)
        VALUES ('other_hole','other_cc','tests','test_work_item',CURRENT_TIMESTAMP);
      INSERT INTO challenges (id,hole_id,revision,owner_account_id,status,examples,versions,scope,approvals,created_at,updated_at)
        VALUES ('other_ch','other_hole',1,'owner','active','[]','[]','{}','[]',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
    `);

    const billMember = access({
      visibleTo: async (_, refs) =>
        Object.fromEntries(refs.map((r) => [r, r === 'jira:project:BILL'])),
      isViewerInTeam: async (_, project) => project === 'BILL',
    });

    // Unrelated project BILL cannot inspect or write verifications against OTHER's private challenge
    await expect(
      billMember.authorize('getCrossTeamVerificationMatrix', {
        projectId: 'BILL',
        challengeId: 'other_ch',
      }),
    ).rejects.toThrow(denied);
    await expect(
      billMember.authorize('recordTeamVerification', {
        projectId: 'BILL',
        challengeId: 'other_ch',
      }),
    ).rejects.toThrow(denied);

    // Once OTHER sends a delivered callback to BILL, BILL is an authorized participant
    handle.raw.exec(`
      INSERT INTO callbacks (id,source_close_call_id,source_project_id,lesson,status,created_at)
        VALUES ('cb_share','other_cc','OTHER','Shared lesson','sent',CURRENT_TIMESTAMP);
      INSERT INTO callback_recipients (id,callback_id,project_id,match_info,delivered_at)
        VALUES ('cr_bill','cb_share','BILL','{}',CURRENT_TIMESTAMP);
    `);
    await expect(
      billMember.authorize('getCrossTeamVerificationMatrix', {
        projectId: 'BILL',
        challengeId: 'other_ch',
      }),
    ).resolves.toBeUndefined();
    await expect(
      billMember.authorize('recordTeamVerification', {
        projectId: 'BILL',
        challengeId: 'other_ch',
      }),
    ).resolves.toBeUndefined();

    // Retired challenges cannot accept new verification records
    await handle.db.execute("UPDATE challenges SET status = 'retired' WHERE id = 'other_ch'");
    await expect(
      billMember.authorize('recordTeamVerification', {
        projectId: 'BILL',
        challengeId: 'other_ch',
      }),
    ).rejects.toThrow(denied);
  });
});
