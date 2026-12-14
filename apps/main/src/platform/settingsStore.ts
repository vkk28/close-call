import {
  SettingsValuesSchema,
  type AccountMapping,
  type AreaConfig,
  type FaultVectorConfig,
  type LayerConfig,
  type SettingsValues,
} from '@close-call/contracts';
import { nowUtcSql, parseJsonCol, toIsoUtcNullable, type DbClient } from './db';

const KEY_TO_PROP: Record<string, keyof SettingsValues> = {
  'llm.dailyCalls.small': 'llmDailyCallsSmall',
  'llm.dailyCalls.large': 'llmDailyCallsLarge',
  'detection.minConfidence': 'detectionMinConfidence',
  'map.windowDays': 'mapWindowDays',
  'map.minCellCount': 'mapMinCellCount',
  'map.minMapCount': 'mapMinMapCount',
  'map.concentrationThreshold': 'mapConcentrationThreshold',
  'crossTeam.minGroupSize': 'crossTeamMinGroupSize',
  'team.definition': 'teamDefinition',
  'callbacks.requireLeadApproval': 'callbacksRequireLeadApproval',
  'callbacks.deliverAsWorkItem': 'callbacksDeliverAsWorkItem',
  'replay.dailyCapPerRepo': 'replayDailyCapPerRepo',
  'graph.sharedRepoQueryKey': 'graphSharedRepoQueryKey',
  'monthly.confluenceSpaceId': 'monthlyConfluenceSpaceId',
  'area.subscriptions': 'areaSubscriptions',
};

const PROP_TO_KEY: Record<keyof SettingsValues, string> = Object.fromEntries(
  Object.entries(KEY_TO_PROP).map(([k, v]) => [v, k]),
) as Record<keyof SettingsValues, string>;

export async function getScopedSettings(
  db: DbClient,
  scopeKey = 'site',
): Promise<SettingsValues> {
  const scopes = scopeKey === 'site' ? ['site'] : ['site', scopeKey];
  const merged: Record<string, unknown> = {};

  for (const s of scopes) {
    const rows = await db.queryRows<{ key_name: string; value: unknown }>(
      'SELECT key_name, value FROM settings WHERE scope_key = ?',
      [s],
    );
    for (const row of rows) {
      const prop = KEY_TO_PROP[row.key_name];
      if (prop) {
        merged[prop] = parseJsonCol(row.value, undefined);
      }
    }
  }

  // Older installations allowed a lower threshold. Enforce the privacy
  // floor on read so those settings cannot disable every resolver.
  const minimum = merged['crossTeamMinGroupSize'];
  if (typeof minimum === 'number' && minimum < 5) merged['crossTeamMinGroupSize'] = 5;
  return SettingsValuesSchema.parse(merged);
}

export async function getSiteSettings(db: DbClient): Promise<SettingsValues> {
  return getScopedSettings(db, 'site');
}

export async function saveScopedSettings(
  db: DbClient,
  scopeKey: string,
  partial: Partial<SettingsValues>,
  updatedBy: string | null,
): Promise<string[]> {
  const now = nowUtcSql();
  const changedKeys: string[] = [];

  for (const [prop, val] of Object.entries(partial)) {
    if (val === undefined) continue;
    const keyName = PROP_TO_KEY[prop as keyof SettingsValues];
    if (!keyName) continue;
    changedKeys.push(keyName);
    await db.execute(
      `INSERT INTO settings (scope_key, key_name, value, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
      [scopeKey, keyName, JSON.stringify(val), updatedBy, now],
    );
  }
  return changedKeys;
}

export async function getLayersForProject(
  db: DbClient,
  projectId: string,
): Promise<LayerConfig[]> {
  const projectRows = await db.queryRows<{
    id: string;
    project_id: string;
    key_name: string;
    name: string;
    ordinal: number;
    kind: LayerConfig['kind'];
    active: boolean | number;
  }>(
    'SELECT id, project_id, key_name, name, ordinal, kind, active FROM layers WHERE project_id = ? ORDER BY ordinal ASC',
    [projectId],
  );

  const rows =
    projectRows.length > 0
      ? projectRows
      : await db.queryRows<{
          id: string;
          project_id: string;
          key_name: string;
          name: string;
          ordinal: number;
          kind: LayerConfig['kind'];
          active: boolean | number;
        }>(
          "SELECT id, project_id, key_name, name, ordinal, kind, active FROM layers WHERE project_id = '' ORDER BY ordinal ASC",
        );

  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    keyName: r.key_name,
    name: r.name,
    ordinal: Number(r.ordinal),
    kind: r.kind,
    active: Boolean(r.active),
  }));
}

export async function getFaultVectorsForProject(
  db: DbClient,
  projectId: string,
): Promise<FaultVectorConfig[]> {
  const projectRows = await db.queryRows<{
    id: string;
    project_id: string;
    key_name: string;
    name: string;
    ordinal: number;
    active: boolean | number;
  }>(
    'SELECT id, project_id, key_name, name, ordinal, active FROM fault_vectors WHERE project_id = ? ORDER BY ordinal ASC',
    [projectId],
  );

  const rows =
    projectRows.length > 0
      ? projectRows
      : await db.queryRows<{
          id: string;
          project_id: string;
          key_name: string;
          name: string;
          ordinal: number;
          active: boolean | number;
        }>(
          "SELECT id, project_id, key_name, name, ordinal, active FROM fault_vectors WHERE project_id = '' ORDER BY ordinal ASC",
        );

  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    keyName: r.key_name,
    name: r.name,
    ordinal: Number(r.ordinal),
    active: Boolean(r.active),
  }));
}

export async function getAreasForProject(
  db: DbClient,
  projectId: string,
): Promise<AreaConfig[]> {
  const rows = await db.queryRows<{
    id: string;
    project_id: string;
    name: string;
    jira_component_id: string | null;
    paths: unknown;
  }>(
    projectId
      ? 'SELECT id, project_id, name, jira_component_id, paths FROM areas WHERE project_id = ? ORDER BY name ASC'
      : 'SELECT id, project_id, name, jira_component_id, paths FROM areas ORDER BY project_id ASC, name ASC',
    projectId ? [projectId] : [],
  );

  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    name: r.name,
    jiraComponentId: r.jira_component_id,
    paths: parseJsonCol<string[]>(r.paths, []),
  }));
}

export async function getAccountsForProject(
  db: DbClient,
  projectId: string,
): Promise<AccountMapping[]> {
  const rows = await db.queryRows<{
    account_id: string;
    project_id: string;
    role: AccountMapping['role'];
    state: AccountMapping['state'];
    confirmed_by: string | null;
    confirmed_at: unknown;
  }>(
    projectId
      ? "SELECT account_id, project_id, role, state, confirmed_by, confirmed_at FROM accounts WHERE project_id = ? OR project_id = ''"
      : 'SELECT account_id, project_id, role, state, confirmed_by, confirmed_at FROM accounts',
    projectId ? [projectId] : [],
  );

  return rows.map((r) => ({
    accountId: r.account_id,
    projectId: r.project_id,
    role: r.role,
    state: r.state,
    confirmedBy: r.confirmed_by,
    confirmedAt: toIsoUtcNullable(r.confirmed_at),
  }));
}
