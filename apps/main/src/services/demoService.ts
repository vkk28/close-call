import api, { route } from '@forge/api';
import { ulid } from 'ulid';
import type {
  DemoStatusResponse,
  LoadDemoInput,
  RecordedRunsResponse,
  RemoveDemoInput,
  ResetDemoInput,
} from '@close-call/contracts';
import {
  DEMO_AREAS,
  DEMO_CLOSE_CALLS,
  DEMO_CONFLUENCE_PAGES,
  DEMO_CONFLUENCE_SPACE,
  DEMO_DATA_VERSION,
  DEMO_PROJECTS,
  DEMO_RECORDED_RUNS,
} from '@close-call/demo-data';
import { runBuiltInSampleExercise, sanitizeGuardrailText } from '@close-call/core';
import {
  nowUtcSql,
  parseJsonCol,
  toIsoUtc,
  type DbClient,
} from '../platform/db';
import {
  DEFAULT_FV_IDS,
  DEFAULT_LAYER_IDS,
  registerAdditionalMigrations,
  type MigrationDef,
} from '../platform/migrations';
import { recordAudit } from '../platform/audit';
import type { JobManager } from '../platform/jobs';
import { buildDefensePath, sha256Hex } from './captureService';
import { getLayersForProject } from '../platform/settingsStore';

/**
 * Section 2.6 & 13.2 Demo workspace migrations (registered in M6).
 */
export const DEMO_MIGRATIONS: MigrationDef[] = [
  { name: 'v034_demo_col_close_calls', statement: 'ALTER TABLE close_calls ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v035_demo_col_escapes', statement: 'ALTER TABLE escapes ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v036_demo_col_holes', statement: 'ALTER TABLE holes ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v037_demo_col_challenges', statement: 'ALTER TABLE challenges ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v038_demo_col_replays', statement: 'ALTER TABLE replays ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v039_demo_col_callbacks', statement: 'ALTER TABLE callbacks ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v040_demo_col_guardrails', statement: 'ALTER TABLE guardrails ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE' },
  { name: 'v041_demo_col_reports_catcher', statement: 'ALTER TABLE reports ADD COLUMN demo_catcher_name VARCHAR(64) NULL' },
  {
    name: 'v042_create_demo_batches',
    statement: `CREATE TABLE IF NOT EXISTS demo_batches (
      id VARCHAR(26) PRIMARY KEY,
      status VARCHAR(16) NOT NULL,
      definition_version VARCHAR(16) NOT NULL,
      created_by VARCHAR(128) NOT NULL,
      progress JSON NULL,
      created_at DATETIME(3) NOT NULL,
      updated_at DATETIME(3) NOT NULL
    )`,
  },
  {
    name: 'v043_create_demo_records',
    statement: `CREATE TABLE IF NOT EXISTS demo_records (
      batch_id VARCHAR(26) NOT NULL,
      kind VARCHAR(24) NOT NULL,
      table_name VARCHAR(48) NULL,
      record_ref VARCHAR(255) NOT NULL,
      created_at DATETIME(3) NOT NULL,
      PRIMARY KEY (batch_id, kind, record_ref)
    )`,
  },
];

registerAdditionalMigrations(DEMO_MIGRATIONS);

export interface DemoProductProvisioner {
  createJiraProjectAsUser(params: { key: string; name: string; leadAccountId: string }): Promise<{ id: string; key: string } | null>;
  createJiraIssueAsUser(params: { projectKey: string; summary: string; description: string }): Promise<{ id: string; key: string } | null>;
  addJiraCommentAsUser(issueId: string, text: string): Promise<string | null>;
  deleteJiraProjectAsUser(projectKey: string, projectId: string): Promise<void>;
  createConfluenceSpaceAsUser(params: { key: string; name: string }): Promise<{ id: string; key: string } | null>;
  createConfluencePageAsUser(params: { spaceId: string; title: string; bodyHtml: string }): Promise<{ id: string } | null>;
  deleteJiraIssueAsUser?(issueId: string): Promise<void>;
  deleteConfluenceSpaceAsUser(spaceKey: string, spaceId: string): Promise<void>;
}

export const forgeDemoProvisioner: DemoProductProvisioner = {
  async createJiraProjectAsUser({ key, name, leadAccountId }) {
    // Only a successful creation response establishes ownership. Never adopt a key collision.
    const attempts: Array<{ projectTypeKey: string; projectTemplateKey?: string }> = [
      {
        projectTypeKey: 'software',
        projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban',
      },
      {
        projectTypeKey: 'software',
        projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
      },
      {
        projectTypeKey: 'business',
        projectTemplateKey:
          'com.atlassian.jira-core-project-templates:jira-core-simplified-project-management',
      },
      { projectTypeKey: 'software' },
    ];

    for (const attempt of attempts) {
      try {
        const res = await api.asUser().requestJira(route`/rest/api/3/project`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            key,
            name,
            ...attempt,
            leadAccountId,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { id: string | number; key: string };
          return data.id && data.key ? { id: String(data.id), key: data.key } : null;
        }
        console.warn(`[close-call demo] createJiraProject attempt failed: ${res.status}`);
      } catch {
        console.warn(`[close-call demo] createJiraProject request failed`);
      }
    }
    return null;
  },
  async createJiraIssueAsUser({ projectKey, summary, description }) {
    try {
      const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            summary,
            issuetype: { name: 'Task' },
            description: {
              type: 'doc',
              version: 1,
              content: [{ type: 'paragraph', content: [{ type: 'text', text: description }] }],
            },
          },
        }),
      });
      if (!res.ok) {
        console.warn(`[close-call demo] createJiraIssue failed: ${res.status}`);
        return null;
      }
      const data = (await res.json()) as { id: string; key: string };
      return { id: String(data.id), key: data.key };
    } catch {
      console.warn(`[close-call demo] createJiraIssue request failed`);
      return null;
    }
  },
  async addJiraCommentAsUser(issueId, text) {
    try {
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          },
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { id?: string };
      return data.id ? String(data.id) : null;
    } catch {
      return null;
    }
  },
  async deleteJiraProjectAsUser(_key, projectId) {
    const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectId}?enableUndo=true`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error('Could not move the demo project to trash.');
  },
  async deleteJiraIssueAsUser(issueId) {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}`, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error('Could not remove the demo work item.');
  },
  async createConfluenceSpaceAsUser({ key, name }) {
    try {
      const res = await api.asUser().requestConfluence(route`/wiki/rest/api/space`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, name }),
      });
      if (!res.ok) {
        console.warn(`[close-call demo] createConfluenceSpace failed: ${res.status}`);
        return null;
      }
      const data = (await res.json()) as { id?: string | number; key?: string };
      return data.id && data.key ? { id: String(data.id), key: String(data.key) } : null;
    } catch {
      console.warn(`[close-call demo] createConfluenceSpace request failed`);
      return null;
    }
  },
  async createConfluencePageAsUser({ spaceId, title, bodyHtml }) {
    try {
      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          spaceId,
          status: 'current',
          title,
          body: { representation: 'storage', value: bodyHtml },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { id?: string };
        return data.id ? { id: String(data.id) } : null;
      }
      console.warn(`[close-call demo] createConfluencePage failed: ${res.status}`);
      return null;
    } catch {
      console.warn(`[close-call demo] createConfluencePage request failed`);
      return null;
    }
  },
  async deleteConfluenceSpaceAsUser(spaceKey, spaceId) {
    const routeByKey = route`/wiki/rest/api/space/${spaceKey}`;
    const current = await api.asUser().requestConfluence(routeByKey);
    if (current.status === 404) return;
    if (!current.ok || String((await current.json()).id) !== spaceId) {
      throw new Error('Could not verify ownership of this demo space.');
    }
    const res = await api.asUser().requestConfluence(routeByKey, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error('Could not remove the demo space.');
  },
};

export interface DemoServiceDeps {
  db: DbClient;
  jobs: JobManager;
  provisioner?: DemoProductProvisioner;
}

export function createDemoService(deps: DemoServiceDeps) {
  const { db, jobs } = deps;
  const provisioner = deps.provisioner ?? forgeDemoProvisioner;

  async function trackRecord(
    batchId: string,
    kind:
      | 'sql_row'
      | 'owned_jira_project'
      | 'jira_issue'
      | 'jira_comment'
      | 'demo_account'
      | 'owned_confluence_space'
      | 'confluence_page',
    tableName: string | null,
    recordRef: string,
  ): Promise<void> {
    await db.execute(
      `INSERT IGNORE INTO demo_records (batch_id, kind, table_name, record_ref, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [batchId, kind, tableName, recordRef, nowUtcSql()],
    );
  }

  async function seedAppDemoRecords(params: {
    batchId: string;
    actorAccountId: string;
    projectKeyByRole: Record<'billing' | 'checkout' | 'refunds' | 'analytics', string>;
    issueIdByRefKey: Record<string, string>;
  }): Promise<void> {
    const { batchId, actorAccountId, projectKeyByRole, issueIdByRefKey } = params;
    const nowMs = Date.now();
    const nowSql = nowUtcSql(new Date(nowMs));
    const layers = await getLayersForProject(db, '');
    const layerIdByKey = new Map(layers.map((l) => [l.keyName, l.id]));

    // 1. Areas
    const areaIdByRoleAndName = new Map<string, string>();
    for (const area of DEMO_AREAS) {
      const projKey = projectKeyByRole[area.projectRole];
      await db.execute(
        `INSERT IGNORE INTO areas (id, project_id, name, jira_component_id, paths, created_by, created_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?)`,
        [area.id, projKey, area.name, JSON.stringify(area.paths), actorAccountId, nowSql],
      );
      await trackRecord(batchId, 'sql_row', 'areas', area.id);
      areaIdByRoleAndName.set(`${area.projectRole}:${area.name}`, area.id);
    }

    // 2. Confirmed bot & agent account mappings (demo)
    for (const [accountId, role] of [
      ['demo-bot-coding-agent', 'coding_agent'],
      ['demo-bot-ai-reviewer', 'ai_reviewer'],
    ] as const) {
      const inserted = await db.execute(
        `INSERT IGNORE INTO accounts (account_id, project_id, role, state, confirmed_by, confirmed_at)
         VALUES (?, ?, ?, 'confirmed', ?, ?)`,
        [accountId, projectKeyByRole.billing, role, actorAccountId, nowSql],
      );
      if (inserted.affectedRows) {
        await trackRecord(batchId, 'demo_account', null, JSON.stringify([accountId, projectKeyByRole.billing]));
      }
    }

    // 3. Seeded 90-day close-call history (Billing 14 + Analytics 1)
    for (const cc of DEMO_CLOSE_CALLS) {
      const projKey = projectKeyByRole[cc.projectRole];
      const issueId = issueIdByRefKey[cc.issueRefKey] ?? cc.issueRefKey;
      const areaId = areaIdByRoleAndName.get(`${cc.projectRole}:${cc.areaName}`) ?? null;
      const fvId = DEFAULT_FV_IDS[cc.faultVectorKey] ?? DEFAULT_FV_IDS['other']!;
      const saveLayerId = layerIdByKey.get(cc.saveLayerKey) ?? DEFAULT_LAYER_IDS['human_review']!;
      const path = buildDefensePath(layers, saveLayerId);
      const occurredSql = nowUtcSql(new Date(nowMs - cc.daysAgo * 24 * 60 * 60 * 1000));

      await db.execute(
        `INSERT IGNORE INTO close_calls
         (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
          path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
          occurred_at, confirmed_at, created_at, updated_at, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', NULL, 'explicit', ?, ?, 0.94, NULL, ?, ?, ?, ?, TRUE)`,
        [
          cc.id,
          projKey,
          issueId,
          areaId,
          fvId,
          cc.consequence,
          cc.impactClass,
          saveLayerId,
          JSON.stringify(path),
          cc.agentAuthored,
          cc.aiReviewPassed,
          occurredSql,
          occurredSql,
          occurredSql,
          occurredSql,
        ],
      );
      await trackRecord(batchId, 'sql_row', 'close_calls', cc.id);

      const repId = `01DREP${cc.id.slice(-20)}`;
      await db.execute(
        `INSERT IGNORE INTO reports
         (id, close_call_id, catcher_account_id, catcher_hidden, confidential, reporter_account_id,
          caught_by_layer_id, should_have_layer_ids, note, created_at, demo_catcher_name)
         VALUES (?, ?, NULL, FALSE, FALSE, ?, ?, ?, NULL, ?, ?)`,
        [
          repId,
          cc.id,
          actorAccountId,
          saveLayerId,
          JSON.stringify([DEFAULT_LAYER_IDS['tests']!, DEFAULT_LAYER_IDS['ai_review']!]),
          occurredSql,
          cc.demoCatcherName,
        ],
      );
      await trackRecord(batchId, 'sql_row', 'reports', repId);

      const sigId = `01DSIG${cc.id.slice(-20)}`;
      await db.execute(
        `INSERT IGNORE INTO signals
         (id, close_call_id, kind, product, source_ref, content_hash, actor_account_id, occurred_at, details, created_at)
         VALUES (?, ?, 'thanks', 'jira', ?, ?, ?, ?, '{}', ?)`,
        [sigId, cc.id, `demo:${cc.id}`, sha256Hex(cc.id), actorAccountId, occurredSql, occurredSql],
      );
      await trackRecord(batchId, 'sql_row', 'signals', sigId);

      for (const cl of cc.clues) {
        const clueId = ulid();
        await db.execute(
          `INSERT INTO code_clues (id, clue, kind, project_id, close_call_id, issue_id, source_ref, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [clueId, cl.clue, cl.kind, projKey, cc.id, issueId, `demo:${cc.id}`, occurredSql],
        );
        await trackRecord(batchId, 'sql_row', 'code_clues', clueId);
      }
    }

    // 4. Scenario 1 holes (open tests hole ready for fire drill + AI review hole with guardrail waiting approval)
    const liveTestsHoleId = '01DEMO_HOLE_LIVE_TESTS0001';
    const liveAiHoleId = '01DEMO_HOLE_LIVE_AIREV0002';
    const billingAreaId = areaIdByRoleAndName.get('billing:payment-client') ?? null;

    await db.execute(
      `INSERT IGNORE INTO holes
       (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref, created_at, is_demo)
       VALUES (?, '01DEMO_CC_BILL_01_LIVE0001', ?, ?, ?, 'test_work_item', ?, ?, TRUE),
              (?, '01DEMO_CC_BILL_01_LIVE0001', ?, ?, ?, 'guardrail', 'CC-R1', ?, TRUE)`,
      [
        liveTestsHoleId,
        DEFAULT_LAYER_IDS['tests']!,
        billingAreaId,
        DEFAULT_FV_IDS['retry_idempotency']!,
        `${projectKeyByRole.billing}-312`,
        nowSql,
        liveAiHoleId,
        DEFAULT_LAYER_IDS['ai_review']!,
        billingAreaId,
        DEFAULT_FV_IDS['retry_idempotency']!,
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'holes', liveTestsHoleId);
    await trackRecord(batchId, 'sql_row', 'holes', liveAiHoleId);

    // Waiting guardrail. The bundled case set is read on demand and never stored in SQL.
    const waitingRule = sanitizeGuardrailText(
      'In payment-client and billing code, flag any retry that sends a capture without passing the original operation key',
      'CC-R1',
    );
    const grId = '01DEMO_GUARDRAIL_WAIT00001';
    await db.execute(
      `INSERT IGNORE INTO guardrails
       (id, tag, hole_id, area_id, text, text_hash, paths, revision, status, approved_by, approved_at, created_at, is_demo)
       VALUES (?, 'CC-R1', ?, ?, ?, ?, ?, 1, 'draft', NULL, NULL, ?, TRUE)`,
      [
        grId,
        liveAiHoleId,
        billingAreaId,
        waitingRule.sanitizedText,
        waitingRule.textHash,
        JSON.stringify(['src/payment-client/', 'ledger.py']),
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'guardrails', grId);
    // Scenario 1 live callback to Checkout & Refunds (unassessed so live exposure check & Adapt work!)
    const liveCallbackId = '01DEMO_CB_LIVE_RETRY000001';
    await db.execute(
      `INSERT IGNORE INTO callbacks
       (id, source_close_call_id, source_project_id, lesson, proposed_fix, fault_vector_id, area_id,
        status, approved_by, approved_at, created_at, is_demo)
       VALUES (?, '01DEMO_CC_BILL_01_LIVE0001', ?, 'Retrying the same payment operation must have only one effect.',
               'Allow at most one capture per order.', ?, ?, 'sent', ?, ?, ?, TRUE)`,
      [
        liveCallbackId,
        projectKeyByRole.billing,
        DEFAULT_FV_IDS['retry_idempotency']!,
        billingAreaId,
        actorAccountId,
        nowSql,
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'callbacks', liveCallbackId);

    const chkRecId = '01DEMO_CBREC_CHECKOUT00001';
    const refRecId = '01DEMO_CBREC_REFUNDS000002';
    await db.execute(
      `INSERT IGNORE INTO callback_recipients
       (id, callback_id, project_id, team_ref, match_info, delivered_at)
       VALUES (?, ?, ?, NULL, ?, ?), (?, ?, ?, NULL, ?, ?)`,
      [
        chkRecId,
        liveCallbackId,
        projectKeyByRole.checkout,
        JSON.stringify({ method: 'clues', reasons: ['Shared area "payment-client"'], computedBy: actorAccountId }),
        nowSql,
        refRecId,
        liveCallbackId,
        projectKeyByRole.refunds,
        JSON.stringify({ method: 'clues', reasons: ['Shared area "payment-client"'], computedBy: actorAccountId }),
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'callback_recipients', chkRecId);
    await trackRecord(batchId, 'sql_row', 'callback_recipients', refRecId);

    // Analytics midnight-export callback (non-payment domain)
    const anlCallbackId = '01DEMO_CB_MIDNIGHT00000002';
    const anlAreaId = areaIdByRoleAndName.get('analytics:export-windows') ?? null;
    await db.execute(
      `INSERT IGNORE INTO callbacks
       (id, source_close_call_id, source_project_id, lesson, proposed_fix, fault_vector_id, area_id,
        status, approved_by, approved_at, created_at, is_demo)
       VALUES (?, '01DEMO_CC_ANL_15_MIDNIGHT1', ?, 'Daily export boundaries must not drop records created at exact midnight.',
               'Include both start and end midnight timestamps in each daily export.', ?, ?, 'sent', ?, ?, ?, TRUE)`,
      [
        anlCallbackId,
        projectKeyByRole.analytics,
        DEFAULT_FV_IDS['null_edge']!,
        anlAreaId,
        actorAccountId,
        nowSql,
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'callbacks', anlCallbackId);

    const anlRecId = '01DEMO_CBREC_ANALYTICS0003';
    await db.execute(
      `INSERT IGNORE INTO callback_recipients
       (id, callback_id, project_id, team_ref, match_info, delivered_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
      [
        anlRecId,
        anlCallbackId,
        projectKeyByRole.analytics,
        JSON.stringify({ method: 'clues', reasons: ['Area "export-windows"'], computedBy: actorAccountId }),
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'callback_recipients', anlRecId);

    // 5. Scenario 2 earlier thread: hole, approved challenge, safeguard in protection_lost + recorded replay runs!
    const earlierHoleId = '01DEMO_HOLE_EARLIER_TEST03';
    await db.execute(
      `INSERT IGNORE INTO holes
       (id, close_call_id, layer_id, area_id, fault_vector_id, artifact_kind, artifact_ref,
        patched_at, demonstrated_at, observed_at, created_at, is_demo)
       VALUES (?, '01DEMO_CC_BILL_02_EARLIER2', ?, ?, ?, 'test_work_item', ?, '2026-12-01 14:20:00.000',
               '2026-12-01 14:20:00.000', NULL, '2026-11-20 00:00:00.000', TRUE)`,
      [
        earlierHoleId,
        DEFAULT_LAYER_IDS['tests']!,
        billingAreaId,
        DEFAULT_FV_IDS['retry_idempotency']!,
        `${projectKeyByRole.billing}-204`,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'holes', earlierHoleId);

    const challengeId = '01DEMO_CHALLENGE_RETRY0001';
    await db.execute(
      `INSERT IGNORE INTO challenges
       (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
       VALUES (?, ?, 1, ?, 'active', ?, ?, ?, ?, '2026-12-01 00:00:00.000', '2026-12-01 00:00:00.000', TRUE)`,
      [
        challengeId,
        earlierHoleId,
        actorAccountId,
        JSON.stringify([
          { label: 'Reject duplicate retry', sequence: ['A', 'A'], expected: ['A'] },
          { label: 'Allow distinct operations', sequence: ['A', 'B'], expected: ['A', 'B'] },
          { label: 'Preserve partial settlement', sequence: ['A', 'A', 'B'], expected: ['A', 'B'] },
          { label: 'Reject repeated settlement', sequence: ['A', 'B', 'A'], expected: ['A', 'B'] },
        ]),
        JSON.stringify([
          {
            key: 'original',
            expect: 'fail',
            intendedTests: [
              'tests.test_operations.Operations::test_retry',
              'tests.test_operations.Operations::test_both',
            ],
          },
          {
            key: 'overcorrection',
            expect: 'fail',
            intendedTests: [
              'tests.test_total.Totals::test_total',
              'tests.test_operations.Operations::test_second',
              'tests.test_operations.Operations::test_both',
            ],
          },
          { key: 'corrected', expect: 'pass', intendedTests: [] },
        ]),
        JSON.stringify({
          repoRef: 'close-call-demo/billing-ledger',
          paths: ['ledger.py', 'tests/'],
        }),
        JSON.stringify({ approvedBy: actorAccountId }),
      ],
    );
    await trackRecord(batchId, 'sql_row', 'challenges', challengeId);

    // Also attach a ready challenge on Scenario 1 open tests hole so judges can run a fire drill via MCP immediately
    const liveChId = '01DEMO_CHALLENGE_LIVE00002';
    await db.execute(
      `INSERT IGNORE INTO challenges
       (id, hole_id, revision, owner_account_id, status, examples, versions, scope, approvals, created_at, updated_at, is_demo)
       VALUES (?, ?, 1, ?, 'active', ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        liveChId,
        liveTestsHoleId,
        actorAccountId,
        JSON.stringify([
          { label: 'Reject duplicate retry', sequence: ['A', 'A'], expected: ['A'] },
          { label: 'Allow distinct operations', sequence: ['A', 'B'], expected: ['A', 'B'] },
          { label: 'Preserve partial settlement', sequence: ['A', 'A', 'B'], expected: ['A', 'B'] },
          { label: 'Reject repeated settlement', sequence: ['A', 'B', 'A'], expected: ['A', 'B'] },
        ]),
        JSON.stringify([
          { key: 'original', expect: 'fail', intendedTests: ['tests.test_operations.Operations::test_retry'] },
          { key: 'overcorrection', expect: 'fail', intendedTests: ['tests.test_operations.Operations::test_second'] },
          { key: 'corrected', expect: 'pass', intendedTests: [] },
        ]),
        JSON.stringify({ repoRef: 'close-call-demo/billing-ledger', paths: ['src/payment-client/', 'ledger.py'] }),
        JSON.stringify({ approvedBy: actorAccountId }),
        nowSql,
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'challenges', liveChId);

    // Safeguard + Protection lost status (driven by recorded run stage 'moved')
    const sgId = '01DEMO_SG_RETRY_OPS0000001';
    await db.execute(
      `INSERT IGNORE INTO safeguards (id, hole_id, kind, identifier, repo_ref, created_at)
       VALUES (?, ?, 'test', 'tests.test_operations.Operations::test_retry', 'close-call-demo/billing-ledger', '2026-12-01 00:00:00.000')`,
      [sgId, earlierHoleId],
    );
    await trackRecord(batchId, 'sql_row', 'safeguards', sgId);

    await db.execute(
      `INSERT INTO safeguard_status (safeguard_id, status, reason, last_pass_at, first_miss_at, last_checked_at, details)
       VALUES (?, 'protection_lost', 'tests not selected in the normal build', '2026-12-01 14:20:00.000',
               '2026-12-08 09:15:00.000', '2026-12-08 09:16:00.000', ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), reason = VALUES(reason), details = VALUES(details)`,
      [
        sgId,
        JSON.stringify({
          selectionDiff: {
            expected: [
              'tests.test_operations.Operations::test_both',
              'tests.test_operations.Operations::test_retry',
              'tests.test_operations.Operations::test_second',
              'tests.test_total.Totals::test_total',
            ],
            selected: ['tests.test_total.Totals::test_total'],
            missing: [
              'tests.test_operations.Operations::test_both',
              'tests.test_operations.Operations::test_retry',
              'tests.test_operations.Operations::test_second',
            ],
          },
        }),
      ],
    );

    const evPatched = '01DEMO_EV_PATCHED000000001';
    const evDemo = '01DEMO_EV_DEMONSTRATED0002';
    await db.execute(
      `INSERT IGNORE INTO evidence (id, hole_id, safeguard_id, label, provenance, ref, details, recorded_by, recorded_at)
       VALUES (?, ?, ?, 'patched', 'ci_confirmed', 'recorded:before', NULL, NULL, '2026-12-01 14:20:00.000'),
              (?, ?, ?, 'demonstrated', 'recorded', 'recorded:before', NULL, NULL, '2026-12-01 14:20:00.000')`,
      [evPatched, earlierHoleId, sgId, evDemo, earlierHoleId, sgId],
    );
    await trackRecord(batchId, 'sql_row', 'evidence', evPatched);
    await trackRecord(batchId, 'sql_row', 'evidence', evDemo);

    // Import recorded runs (provenance = 'recorded', is_demo = TRUE)
    for (const run of DEMO_RECORDED_RUNS) {
      const ts = nowUtcSql(new Date(run.recordedAt));
      await db.execute(
        `INSERT IGNORE INTO replays
         (id, challenge_id, challenge_revision, path, repo_ref, commit_sha, pipeline_uuid,
          per_version, provenance, result, reason, created_at, finished_at, is_demo)
         VALUES (?, ?, 1, ?, ?, ?, NULL, ?, 'recorded', ?, ?, ?, ?, TRUE)`,
        [
          run.id,
          challengeId,
          run.path,
          run.repoRef,
          run.commitSha,
          JSON.stringify(run),
          run.result,
          run.reason,
          ts,
          ts,
        ],
      );
      await trackRecord(batchId, 'sql_row', 'replays', run.id);
    }

    // Seed cross-team executable verification matrix (Billing, Refunds, Checkout — section 3.02)
    const demoMatrixRows: Array<{
      id: string;
      projectId: string;
      exampleIndex: number;
      exampleLabel: string;
      outcome: string;
      provenance: string;
      commitSha: string | null;
    }> = [
      { id: '01DEMO_TV_BILL_00000000001', projectId: projectKeyByRole.billing, exampleIndex: 0, exampleLabel: 'Reject duplicate retry', outcome: 'passed', provenance: 'recorded', commitSha: 'c3d4e5f' },
      { id: '01DEMO_TV_BILL_00000000002', projectId: projectKeyByRole.billing, exampleIndex: 1, exampleLabel: 'Allow distinct operations', outcome: 'passed', provenance: 'recorded', commitSha: 'c3d4e5f' },
      { id: '01DEMO_TV_BILL_00000000003', projectId: projectKeyByRole.billing, exampleIndex: 2, exampleLabel: 'Preserve partial settlement', outcome: 'passed', provenance: 'recorded', commitSha: 'c3d4e5f' },
      { id: '01DEMO_TV_BILL_00000000004', projectId: projectKeyByRole.billing, exampleIndex: 3, exampleLabel: 'Reject repeated settlement', outcome: 'passed', provenance: 'recorded', commitSha: 'c3d4e5f' },
      { id: '01DEMO_TV_REF_000000000005', projectId: projectKeyByRole.refunds, exampleIndex: 0, exampleLabel: 'Reject duplicate retry', outcome: 'passed', provenance: 'recorded', commitSha: 'r9e8f7a' },
      { id: '01DEMO_TV_REF_000000000006', projectId: projectKeyByRole.refunds, exampleIndex: 1, exampleLabel: 'Allow distinct operations', outcome: 'passed', provenance: 'recorded', commitSha: 'r9e8f7a' },
      { id: '01DEMO_TV_REF_000000000007', projectId: projectKeyByRole.refunds, exampleIndex: 2, exampleLabel: 'Preserve partial settlement', outcome: 'passed', provenance: 'recorded', commitSha: 'r9e8f7a' },
      { id: '01DEMO_TV_REF_000000000008', projectId: projectKeyByRole.refunds, exampleIndex: 3, exampleLabel: 'Reject repeated settlement', outcome: 'passed', provenance: 'recorded', commitSha: 'r9e8f7a' },
      { id: '01DEMO_TV_CHK_000000000009', projectId: projectKeyByRole.checkout, exampleIndex: 0, exampleLabel: 'Reject duplicate retry', outcome: 'passed', provenance: 'recorded', commitSha: 'k4c3h2k' },
      { id: '01DEMO_TV_CHK_000000000010', projectId: projectKeyByRole.checkout, exampleIndex: 1, exampleLabel: 'Allow distinct operations', outcome: 'failed', provenance: 'recorded', commitSha: 'k4c3h2k' },
      { id: '01DEMO_TV_CHK_000000000011', projectId: projectKeyByRole.checkout, exampleIndex: 2, exampleLabel: 'Preserve partial settlement', outcome: 'unverified', provenance: 'unverified', commitSha: null },
      { id: '01DEMO_TV_CHK_000000000012', projectId: projectKeyByRole.checkout, exampleIndex: 3, exampleLabel: 'Reject repeated settlement', outcome: 'passed', provenance: 'recorded', commitSha: 'k4c3h2k' },
    ];
    for (const row of demoMatrixRows) {
      await db.execute(
        `INSERT IGNORE INTO team_verifications
         (id, challenge_id, challenge_revision, project_id, example_index, example_label,
          outcome, provenance, repo_ref, commit_sha, shared_approved, verified_at, updated_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'close-call-demo/billing-ledger', ?, TRUE, ?, ?)`,
        [
          row.id,
          challengeId,
          row.projectId,
          row.exampleIndex,
          row.exampleLabel,
          row.outcome,
          row.provenance,
          row.commitSha,
          row.commitSha ? nowSql : null,
          nowSql,
        ],
      );
      await trackRecord(batchId, 'sql_row', 'team_verifications', row.id);
    }

    // 6. One pending suggestion visible to the installing admin (section 13.1)
    const pendingSugId = '01DEMO_CC_PENDING_SUG00001';
    await db.execute(
      `INSERT IGNORE INTO close_calls
       (id, project_id, issue_id, area_id, fault_vector_id, consequence, impact_class, save_layer_id,
        path, status, visible_to, origin, agent_authored, ai_review_passed, confidence, merged_into,
        occurred_at, confirmed_at, created_at, updated_at, is_demo)
       VALUES (?, ?, ?, ?, ?, 'Pending demo suggestion: retry handler could charge twice on gateway timeout',
               'money', ?, '[]', 'suggested', ?, 'explicit', TRUE, TRUE, 0.91, NULL, ?, NULL, ?, ?, TRUE)`,
      [
        pendingSugId,
        projectKeyByRole.billing,
        issueIdByRefKey['bill-live'] ?? 'bill-live',
        billingAreaId,
        DEFAULT_FV_IDS['retry_idempotency']!,
        DEFAULT_LAYER_IDS['human_review']!,
        actorAccountId,
        nowSql,
        nowSql,
        nowSql,
      ],
    );
    await trackRecord(batchId, 'sql_row', 'close_calls', pendingSugId);
  }

  async function provisionProductsAsUser(params: {
    batchId: string;
    actorAccountId: string;
    input: LoadDemoInput;
  }): Promise<{
    projectKeyByRole: Record<'billing' | 'checkout' | 'refunds' | 'analytics', string>;
    issueIdByRefKey: Record<string, string>;
    confluenceSpaceKey: string | null;
    liveIssueKey: string | null;
  }> {
    const { batchId, actorAccountId, input } = params;
    const projectKeyByRole: Record<'billing' | 'checkout' | 'refunds' | 'analytics', string> = {
      billing: input.existingProjects?.billing ?? 'CCBILL',
      checkout: input.existingProjects?.checkout ?? 'CCCHK',
      refunds: input.existingProjects?.refunds ?? 'CCREF',
      analytics: input.existingProjects?.analytics ?? 'CCANL',
    };
    const issueIdByRefKey: Record<string, string> = {};
    let confluenceSpaceKey: string | null = null;
    let liveIssueKey: string | null = null;

    // Run Jira project creation and Confluence space creation in parallel inside user context (asUser())
    // Allow all in-flight product writes to settle before exposing a failed batch for cleanup.
    const settle = async (tasks: Promise<void>[]) => {
      const results = await Promise.allSettled(tasks);
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error('Could not provision all demo projects and work items. Check permissions and project keys.');
      }
    };
    const jiraWork = settle(
      DEMO_PROJECTS.map(async (proj) => {
        if (input.mode === 'create_new') {
          const created = await provisioner.createJiraProjectAsUser({
            key: proj.key,
            name: proj.name,
            leadAccountId: actorAccountId,
          });
          if (!created) throw new Error('Could not create the demo project.');
          projectKeyByRole[proj.role] = created.key;
          await trackRecord(batchId, 'owned_jira_project', null, JSON.stringify([created.key, created.id]));
        }

        const targetProjKey = projectKeyByRole[proj.role];
        await settle(
          proj.issues.map(async (iss) => {
            const createdIss = await provisioner.createJiraIssueAsUser({
              projectKey: targetProjKey,
              summary: iss.summary,
              description: iss.description,
            });
            if (createdIss) {
              issueIdByRefKey[iss.refKey] = createdIss.id;
              if (iss.refKey === 'bill-live') liveIssueKey = createdIss.key;
              await trackRecord(batchId, 'jira_issue', null, createdIss.id);
              if (iss.initialComment) {
                const cId = await provisioner.addJiraCommentAsUser(
                  createdIss.id,
                  iss.initialComment,
                );
                if (cId) {
                  await trackRecord(batchId, 'jira_comment', null, `${createdIss.id}:${cId}`);
                }
              }
            } else {
              throw new Error('Could not create a demo work item.');
            }
          }),
        );
      }),
    );

    const confluenceWork = (async () => {
      // We have permission to remove an owned space, but no individual page
      // deletion scope. Never add sample pages to a pre-existing space.
      let spaceId: string | null = null;
      if (input.mode === 'create_new' && !spaceId) {
        const sp = await provisioner.createConfluenceSpaceAsUser(DEMO_CONFLUENCE_SPACE);
        if (sp) {
          spaceId = sp.id;
          confluenceSpaceKey = sp.key;
          await trackRecord(batchId, 'owned_confluence_space', null, JSON.stringify([sp.key, sp.id]));
        }
      }
      if (spaceId) {
        await settle(
          DEMO_CONFLUENCE_PAGES.map(async (pg) => {
            const createdPg = await provisioner.createConfluencePageAsUser({
              spaceId: spaceId!,
              title: pg.title,
              bodyHtml: pg.bodyHtml,
            });
            if (createdPg) {
              await trackRecord(batchId, 'confluence_page', null, createdPg.id);
            } else {
              throw new Error('Could not create the sample page.');
            }
          }),
        );
      }
    })();

    await settle([jiraWork, confluenceWork]);
    return { projectKeyByRole, issueIdByRefKey, confluenceSpaceKey, liveIssueKey };
  }

  async function finalizeDemoSqlSeed(params: {
    batchId: string;
    actorAccountId: string;
    projectKeyByRole: Record<'billing' | 'checkout' | 'refunds' | 'analytics', string>;
    issueIdByRefKey: Record<string, string>;
    confluenceSpaceKey: string | null;
    liveIssueKey: string | null;
  }): Promise<void> {
    const {
      batchId,
      actorAccountId,
      projectKeyByRole,
      issueIdByRefKey,
      confluenceSpaceKey,
      liveIssueKey,
    } = params;

    await seedAppDemoRecords({ batchId, actorAccountId, projectKeyByRole, issueIdByRefKey });

    await db.execute(
      `UPDATE demo_batches SET status = 'ready', progress = ?, updated_at = ? WHERE id = ?`,
      [
        JSON.stringify({
          step: 'ready',
          completedSteps: 4,
          totalSteps: 4,
          projectKeyByRole,
          issueIdByRefKey,
          links: {
            billingProjectKey: projectKeyByRole.billing,
            checkoutProjectKey: projectKeyByRole.checkout,
            refundsProjectKey: projectKeyByRole.refunds,
            analyticsProjectKey: projectKeyByRole.analytics,
            liveIssueKey,
            confluenceSpaceKey,
          },
        }),
        nowUtcSql(),
        batchId,
      ],
    );
  }

  async function loadDemo(
    actorAccountId: string,
    input: LoadDemoInput,
    runSync = true,
  ): Promise<DemoStatusResponse> {
    if (input.mode === 'use_existing' && !input.existingProjects) {
      throw new Error('Choose all four demo projects before loading.');
    }
    const active = await db.queryOne<{ id: string; status: string }>(
      "SELECT id, status FROM demo_batches WHERE status <> 'removed' LIMIT 1",
    );
    if (active) {
      return getDemoStatus();
    }

    const batchId = ulid();
    const now = nowUtcSql();
    await db.execute(
      `INSERT INTO demo_batches (id, status, definition_version, created_by, progress, created_at, updated_at)
       VALUES (?, 'loading', ?, ?, ?, ?, ?)`,
      [
        batchId,
        DEMO_DATA_VERSION,
        actorAccountId,
        JSON.stringify({ step: 'provisioning_products', completedSteps: 1, totalSteps: 4, links: {} }),
        now,
        now,
      ],
    );

    await recordAudit(db, {
      actorAccountId,
      action: 'demo.load_start',
      entity: 'demo_batch',
      entityId: batchId,
      details: { mode: input.mode, definitionVersion: DEMO_DATA_VERSION },
    });

    try {
      // Always create Jira projects/issues & Confluence space/pages in resolver user context (asUser())
      // because Forge async queue consumers do not have user context!
      const provisioned = await provisionProductsAsUser({ batchId, actorAccountId, input });

      if (!runSync) {
        await jobs.enqueue('cc-demo', {
          action: 'seed_sql',
          batchId,
          actorAccountId,
          ...provisioned,
        });
        return getDemoStatus();
      }

      await finalizeDemoSqlSeed({ batchId, actorAccountId, ...provisioned });
      return getDemoStatus();
    } catch {
      await markFailed(batchId);
      throw new Error('Demo setup failed. Check project keys and permissions, then remove the partial batch before retrying.');
    }
  }

  async function markFailed(batchId: string) {
    await db.execute("UPDATE demo_batches SET status = 'failed', updated_at = ? WHERE id = ?", [nowUtcSql(), batchId]);
  }

  async function executeDemoLoad(params: {
    action?: string;
    batchId: string;
    actorAccountId: string;
    input?: LoadDemoInput;
    projectKeyByRole?: Record<'billing' | 'checkout' | 'refunds' | 'analytics', string>;
    issueIdByRefKey?: Record<string, string>;
    confluenceSpaceKey?: string | null;
    liveIssueKey?: string | null;
  }): Promise<void> {
    const batch = await db.queryOne<{ status: string }>('SELECT status FROM demo_batches WHERE id = ?', [params.batchId]);
    if (batch?.status !== 'loading') return;
    try {
      if (params.action !== 'seed_sql' || !params.projectKeyByRole || !params.issueIdByRefKey) {
        throw new Error('Missing demo references.');
      }
      await finalizeDemoSqlSeed({
        batchId: params.batchId,
        actorAccountId: params.actorAccountId,
        projectKeyByRole: params.projectKeyByRole,
        issueIdByRefKey: params.issueIdByRefKey,
        confluenceSpaceKey: params.confluenceSpaceKey ?? null,
        liveIssueKey: params.liveIssueKey ?? null,
      });
    } catch {
      await markFailed(params.batchId);
      throw new Error('Demo setup failed. Remove the partial batch before retrying.');
    }
  }

  async function getDemoStatus(): Promise<DemoStatusResponse> {
    const row = await db.queryOne<Record<string, unknown>>(
      "SELECT * FROM demo_batches WHERE status <> 'removed' ORDER BY created_at DESC LIMIT 1",
    );
    if (!row) return { activeBatch: null };

    const prog = parseJsonCol<{
      step?: string;
      completedSteps?: number;
      totalSteps?: number;
      links?: NonNullable<DemoStatusResponse['activeBatch']>['links'];
    }>(row['progress'], {});

    return {
      activeBatch: {
        id: String(row['id']),
        status: String(row['status']) as NonNullable<DemoStatusResponse['activeBatch']>['status'],
        definitionVersion: String(row['definition_version']),
        progress: {
          step: prog.step ?? 'ready',
          completedSteps: prog.completedSteps ?? 4,
          totalSteps: prog.totalSteps ?? 4,
        },
        links: prog.links ?? {
          billingProjectKey: null,
          checkoutProjectKey: null,
          refundsProjectKey: null,
          analyticsProjectKey: null,
          liveIssueKey: null,
          confluenceSpaceKey: null,
        },
        createdAt: toIsoUtc(row['created_at']),
        updatedAt: toIsoUtc(row['updated_at']),
      },
    };
  }

  /**
   * Resets Close Call's records for the demo batch back to its clean starting state (section 13.3).
   * Never touches anything outside the demo batch's projects!
   */
  async function resetDemo(
    actorAccountId: string,
    input: ResetDemoInput,
  ): Promise<DemoStatusResponse> {
    if (input.deleteAddedComments && !input.confirmedDeleteComments) {
      throw new Error('Explicit confirmation is required before deleting added Jira comments.');
    }

    const batch = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM demo_batches WHERE id = ?',
      [input.batchId],
    );
    if (!batch) throw new Error('Demo batch not found.');

    const prog = parseJsonCol<{
      projectKeyByRole?: Record<'billing' | 'checkout' | 'refunds' | 'analytics', string>;
      issueIdByRefKey?: Record<string, string>;
    }>(batch['progress'], {});

    const claimed = await db.execute(
      "UPDATE demo_batches SET status = 'resetting', updated_at = ? WHERE id = ? AND status IN ('ready', 'failed')",
      [nowUtcSql(), input.batchId],
    );
    if (!claimed.affectedRows) throw new Error('Only a ready or failed demo batch can be reset.');

    try {
      await deleteTrackedSqlRows(input.batchId);
      await db.execute("DELETE FROM demo_records WHERE batch_id = ? AND kind IN ('sql_row', 'demo_account')", [input.batchId]);
      if (!prog.projectKeyByRole || !prog.issueIdByRefKey) throw new Error('Missing demo references.');
      await seedAppDemoRecords({
        batchId: input.batchId,
        actorAccountId,
        projectKeyByRole: prog.projectKeyByRole,
        issueIdByRefKey: prog.issueIdByRefKey,
      });
      await db.execute("UPDATE demo_batches SET status = 'ready', updated_at = ? WHERE id = ?", [nowUtcSql(), input.batchId]);
    } catch (err) {
      console.error(`[close-call demo] resetDemo failed: ${err instanceof Error ? err.message : String(err)}`);
      await markFailed(input.batchId);
      throw new Error('Demo reset failed. Remove the partial batch before retrying.');
    }

    await recordAudit(db, {
      actorAccountId,
      action: 'demo.reset',
      entity: 'demo_batch',
      entityId: input.batchId,
      details: { deleteAddedComments: input.deleteAddedComments },
    });

    return getDemoStatus();
  }

  async function deleteTrackedSqlRows(batchId: string): Promise<void> {
    // The batch owns its seeded records and work items, never all rows in a project.
    const tracked = (table: string) =>
      `SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'sql_row' AND table_name = '${table}'`;
    const calls = `SELECT id FROM close_calls WHERE id IN (${tracked('close_calls')}) OR issue_id IN (
      SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'jira_issue'
    )`;
    const holes = `SELECT id FROM holes WHERE close_call_id IN (${calls})`;
    const challenges = `SELECT id FROM challenges WHERE hole_id IN (${holes})`;
    const callbacks = `SELECT id FROM callbacks WHERE source_close_call_id IN (${calls})`;
    const recipients = `SELECT id FROM callback_recipients WHERE callback_id IN (${callbacks})`;
    const checks = `SELECT id FROM exposure_checks WHERE recipient_id IN (${recipients})`;
    const removed = [
      `DELETE FROM citation_refs WHERE owner_kind = 'exposure' AND owner_id IN (${checks})`,
      `DELETE FROM exposure_checks WHERE recipient_id IN (${recipients})`,
      `DELETE FROM contrast_pairs WHERE recipient_id IN (${recipients})`,
      `DELETE FROM callback_recipients WHERE callback_id IN (${callbacks})`,
      `DELETE FROM callbacks WHERE source_close_call_id IN (${calls})`,
      `DELETE FROM team_verifications WHERE challenge_id IN (${challenges})`,
      `DELETE FROM decision_drift_events WHERE challenge_id IN (${challenges})`,
      `DELETE FROM decision_drift_events WHERE hole_id IN (${holes})`,
      `DELETE FROM citation_refs WHERE owner_kind = 'challenge' AND owner_id IN (${challenges})`,
      `DELETE FROM fire_drills WHERE challenge_id IN (${challenges})`,
      `DELETE FROM replays WHERE challenge_id IN (${challenges})`,
      `DELETE FROM challenges WHERE hole_id IN (${holes})`,
      `DELETE FROM evidence WHERE hole_id IN (${holes})`,
      `DELETE FROM safeguard_status WHERE safeguard_id IN (SELECT id FROM safeguards WHERE hole_id IN (${holes}))`,
      `DELETE FROM safeguards WHERE hole_id IN (${holes})`,
      `DELETE FROM rule_checks WHERE guardrail_id IN (SELECT id FROM guardrails WHERE hole_id IN (${holes}))`,
      `DELETE FROM guardrails WHERE hole_id IN (${holes})`,
      `DELETE FROM holes WHERE close_call_id IN (${calls})`,
      `DELETE FROM reports WHERE close_call_id IN (${calls})`,
      `DELETE FROM code_clues WHERE close_call_id IN (${calls})`,
      `DELETE FROM signals WHERE close_call_id IN (${calls})`,
      `DELETE FROM close_calls WHERE id IN (${tracked('close_calls')}) OR issue_id IN (
        SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'jira_issue'
      )`,
    ];
    for (const query of removed) {
      const placeholderCount = (query.match(/\?/g) ?? []).length;
      await db.execute(query, Array<string>(placeholderCount).fill(batchId));
    }
    await db.execute(`DELETE FROM areas WHERE id IN (${tracked('areas')})`, [batchId]);
    const accounts = await db.queryRows<{ record_ref: string }>(
      "SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'demo_account'", [batchId],
    );
    for (const account of accounts) {
      const [id, project] = JSON.parse(account.record_ref) as [string, string];
      await db.execute('DELETE FROM accounts WHERE account_id = ? AND project_id = ?', [id, project]);
    }
  }

  /**
   * Deletes ONLY what this demo batch created, after typed confirmation matching the batch ID/name (section 13.3).
   */
  async function removeDemo(
    actorAccountId: string,
    input: RemoveDemoInput,
  ): Promise<{ batchId: string; status: 'removed'; deletedRecords: number }> {
    const expectedConfirm = `demo-${input.batchId.slice(0, 8)}`;
    if (
      input.confirmBatchName.trim() !== input.batchId &&
      input.confirmBatchName.trim() !== expectedConfirm &&
      input.confirmBatchName.trim() !== 'Close Call demo'
    ) {
      throw new Error(
        `Typed confirmation did not match. Enter "${input.batchId}" or "Close Call demo" to remove.`,
      );
    }

    const claimed = await db.execute(
      "UPDATE demo_batches SET status = 'removing', updated_at = ? WHERE id = ? AND status IN ('ready', 'failed')",
      [nowUtcSql(), input.batchId],
    );
    if (!claimed.affectedRows) throw new Error('Demo batch is unavailable or already busy.');

    const allRecs = await db.queryRows<{ kind: string; record_ref: string }>(
      'SELECT kind, record_ref FROM demo_records WHERE batch_id = ?',
      [input.batchId],
    );

    try {
      await deleteTrackedSqlRows(input.batchId);
      // Earlier builds also tracked pre-existing containers by key. Only new ID-bound records
      // establish ownership. For admin-selected containers remove just the created items.
      const ownsProjects = allRecs.some((r) => r.kind === 'owned_jira_project');
      for (const r of allRecs) {
        if (r.kind === 'owned_jira_project') {
          const [key, id] = JSON.parse(r.record_ref) as [string, string];
          await provisioner.deleteJiraProjectAsUser(key, id);
        } else if (r.kind === 'owned_confluence_space') {
          const [key, id] = JSON.parse(r.record_ref) as [string, string];
          await provisioner.deleteConfluenceSpaceAsUser(key, id);
        } else if (r.kind === 'jira_issue' && !ownsProjects) {
          await provisioner.deleteJiraIssueAsUser?.(r.record_ref);
        }
      }
    } catch (err) {
      console.error(`[close-call demo] removeDemo failed: ${err instanceof Error ? err.message : String(err)}`);
      await markFailed(input.batchId);
      throw new Error('Some demo resources remain. Check permissions and retry removal.');
    }

    await db.execute('DELETE FROM demo_records WHERE batch_id = ?', [input.batchId]);
    await db.execute("UPDATE demo_batches SET status = 'removed', updated_at = ? WHERE id = ?", [
      nowUtcSql(),
      input.batchId,
    ]);

    await recordAudit(db, {
      actorAccountId,
      action: 'demo.remove',
      entity: 'demo_batch',
      entityId: input.batchId,
      details: { deletedRecords: allRecs.length },
    });

    return { batchId: input.batchId, status: 'removed', deletedRecords: allRecs.length };
  }

  function runSampleExercise(rawInput: unknown) {
    return runBuiltInSampleExercise(rawInput);
  }

  async function getRecordedRuns(holeId: string): Promise<RecordedRunsResponse> {
    const ch = await db.queryOne<{ id: string }>(
      'SELECT id FROM challenges WHERE hole_id = ? ORDER BY revision DESC LIMIT 1',
      [holeId],
    );
    if (!ch) return { holeId, runs: [] };

    const rows = await db.queryRows<{ per_version: unknown }>(
      "SELECT per_version FROM replays WHERE challenge_id = ? AND provenance = 'recorded' ORDER BY created_at ASC",
      [ch.id],
    );
    const runs = rows
      .map((r) => parseJsonCol<RecordedRunsResponse['runs'][number] | null>(r.per_version, null))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
    return { holeId, runs };
  }

  return {
    loadDemo,
    executeDemoLoad,
    getDemoStatus,
    resetDemo,
    removeDemo,
    runSampleExercise,
    getRecordedRuns,
  };
}
