import crypto from 'node:crypto';
import api from '@forge/api';
import { nowUtcSql, parseJsonCol, toIsoUtc, type DbClient } from './db';

export const GRAPH_FALLBACK_NOTICE = "Couldn't check the Teamwork Graph; used Jira data.";

export interface GraphResponsePayload {
  status: number;
  body: {
    data?: Record<string, unknown>;
    errors?: Array<{ message?: string; extensions?: Record<string, unknown> }>;
  };
}

export interface GraphTransport {
  execute(
    query: string,
    variables: Record<string, unknown>,
    operationName: string,
  ): Promise<GraphResponsePayload>;
}

export const forgeGraphTransport: GraphTransport = {
  async execute(query, variables, operationName) {
    const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
    const body = (await res.json().catch(() => ({}))) as GraphResponsePayload['body'];
    return { status: res.status, body };
  },
};

export interface GraphJobResult<T> {
  ok: boolean;
  data: T | null;
  reason: string | null;
  fallbackNotice: string | null;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_PAGES = 10;

function makeCacheKey(viewerAccountId: string, operationName: string, variables: unknown): string {
  return crypto
    .createHash('sha256')
    .update(`${viewerAccountId}:${operationName}:${JSON.stringify(variables)}`)
    .digest('hex');
}

function isRetryableStatus(status: number, errors?: Array<{ message?: string }>): boolean {
  if (status === 429 || status >= 500) return true;
  if (errors?.some((e) => /rate.?limit|429|temporar|timeout/i.test(e.message ?? ''))) return true;
  return false;
}

function unwrapGraphConnection(raw: unknown): {
  edges?: Array<{ node?: Record<string, unknown> }>;
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj['edges'])) {
    return obj as {
      edges?: Array<{ node?: Record<string, unknown> }>;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    };
  }
  for (const wrapperKey of ['data', 'artifacts', 'connection']) {
    const nested = obj[wrapperKey];
    if (nested && typeof nested === 'object' && Array.isArray((nested as Record<string, unknown>)['edges'])) {
      return nested as {
        edges?: Array<{ node?: Record<string, unknown> }>;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      };
    }
  }
  return null;
}

function extractRepoAriFromArtifactNode(node?: Record<string, unknown>): {
  repoAri: string;
  prTitle?: string;
} {
  const repository = node?.['repository'] as { id?: string } | undefined;
  const pullRequest = node?.['pullRequest'] as { title?: string; containerId?: string } | undefined;
  const typename = typeof node?.['__typename'] === 'string' ? node['__typename'] : '';
  const isRepoType = typename === 'ExternalRepository' || typename === 'Repository';
  const repoAri =
    repository?.id ||
    (isRepoType && typeof node?.['id'] === 'string' ? node['id'] : '') ||
    (typeof node?.['containerId'] === 'string' ? node['containerId'] : '') ||
    pullRequest?.containerId ||
    '';
  const prTitle =
    pullRequest?.title ?? (typeof node?.['title'] === 'string' ? node['title'] : undefined);
  return { repoAri, prTitle };
}

export function createTeamworkGraphClient(
  db: DbClient,
  transport: GraphTransport = forgeGraphTransport,
) {
  async function recordHealth(
    jobKey: string,
    healthy: boolean,
    details: Record<string, unknown>,
  ): Promise<void> {
    await db.execute(
      `INSERT INTO graph_health (job_key, healthy, checked_at, details)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE healthy = VALUES(healthy), checked_at = VALUES(checked_at), details = VALUES(details)`,
      [jobKey, healthy, nowUtcSql(), JSON.stringify(details)],
    );
  }

  async function readCache<T>(viewerAccountId: string, cacheKey: string): Promise<T | null> {
    const row = await db.queryOne<{ value: unknown; expires_at: unknown }>(
      'SELECT value, expires_at FROM graph_cache WHERE cache_key = ? AND computed_for = ?',
      [cacheKey, viewerAccountId],
    );
    if (!row) return null;
    if (Date.parse(toIsoUtc(row.expires_at)) <= Date.now()) {
      return null;
    }
    return parseJsonCol<T | null>(row.value, null);
  }

  async function writeCache(
    viewerAccountId: string,
    cacheKey: string,
    value: unknown,
  ): Promise<void> {
    const expiresAt = nowUtcSql(new Date(Date.now() + CACHE_TTL_MS));
    await db.execute(
      `INSERT INTO graph_cache (cache_key, computed_for, value, expires_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value), expires_at = VALUES(expires_at)`,
      [cacheKey, viewerAccountId, JSON.stringify(value), expiresAt],
    );
  }

  /**
   * Executes one named Teamwork Graph query (`closecall_<operation>`) with retries & strict data validation.
   * HTTP 200 alone is NEVER counted as success (section 5.3).
   */
  async function runSingleQuery(
    operation: string,
    query: string,
    variables: Record<string, unknown>,
    maxRetries = 3,
  ): Promise<{ ok: boolean; data: Record<string, unknown> | null; reason: string | null }> {
    const operationName = operation.startsWith('closecall_')
      ? operation
      : `closecall_${operation}`;

    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      try {
        const res = await transport.execute(query, variables, operationName);
        const hasErrors = Array.isArray(res.body.errors) && res.body.errors.length > 0;

        if (isRetryableStatus(res.status, res.body.errors) && attempt < maxRetries - 1) {
          const jitter = Math.floor(Math.random() * 60);
          await new Promise((r) => setTimeout(r, 80 * (attempt + 1) + jitter));
          continue;
        }

        if (res.status < 200 || res.status >= 300 || hasErrors || !res.body.data) {
          const errMsg = hasErrors
            ? 'Teamwork Graph returned errors'
            : `HTTP ${res.status} without valid data`;
          return { ok: false, data: null, reason: errMsg };
        }

        return { ok: true, data: res.body.data, reason: null };
      } catch {
        if (attempt < maxRetries - 1) {
          await new Promise((r) => setTimeout(r, 80 * (attempt + 1)));
          continue;
        }
        return {
          ok: false,
          data: null,
          reason: 'Teamwork Graph request failed',
        };
      }
    }

    return { ok: false, data: null, reason: 'Retries exhausted' };
  }

  async function runPagedQuery<TNode>(params: {
    operation: string;
    query: string;
    variables: Record<string, unknown>;
    extractConnection: (data: Record<string, unknown>) => {
      nodes: TNode[];
      hasNextPage: boolean;
      endCursor: string | null;
    } | null;
  }): Promise<{ ok: boolean; nodes: TNode[]; reason: string | null }> {
    const allNodes: TNode[] = [];
    let after: string | null = null;
    const cursors = new Set<string>();

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await runSingleQuery(params.operation, params.query, {
        ...params.variables,
        after,
      });
      if (!res.ok || !res.data) {
        return { ok: false, nodes: [], reason: res.reason };
      }
      const conn = params.extractConnection(res.data);
      if (!conn) {
        return { ok: false, nodes: [], reason: 'Graph connection missing' };
      }
      allNodes.push(...conn.nodes);
      if (!conn.hasNextPage) return { ok: true, nodes: allNodes, reason: null };
      if (!conn.endCursor || cursors.has(conn.endCursor)) {
        return { ok: false, nodes: [], reason: 'Graph pagination stalled' };
      }
      cursors.add(conn.endCursor);
      after = conn.endCursor;
    }

    return { ok: false, nodes: [], reason: 'Graph page limit reached' };
  }

  /**
   * Health probe before trusting an empty graph result (section 5.3).
   * If a probe on a known object also comes back empty or fails, mark unhealthy and trigger fallback.
   */
  async function probeJobHealth(
    jobKey: string,
    knownProbeObjectAri: string | null,
  ): Promise<boolean> {
    if (!knownProbeObjectAri) {
      // Without a known object to probe, inspect prior health record or run lightweight viewer/dev probe
      const prev = await db.queryOne<{ healthy: number | boolean; checked_at: unknown }>(
        'SELECT healthy, checked_at FROM graph_health WHERE job_key = ?',
        [jobKey],
      );
      if (prev && Date.now() - Date.parse(toIsoUtc(prev.checked_at)) < CACHE_TTL_MS) {
        return Boolean(prev.healthy);
      }
    }

    const probeAri = knownProbeObjectAri ?? 'ari:cloud:jira::issue/probe';
    const probeQuery = `
      query closecall_health_probe($id: ID!) {
        jiraWorkItemDevelopmentArtifacts(id: $id, first: 1) {
          edges { node { __typename } }
        }
      }
    `;
    const res = await runSingleQuery('health_probe', probeQuery, { id: probeAri }, 1);
    const conn = unwrapGraphConnection(res.data?.['jiraWorkItemDevelopmentArtifacts']);
    const healthy = Boolean(res.ok && conn && Array.isArray(conn.edges) && conn.edges.length > 0);
    await recordHealth(jobKey, healthy, {
      probed: true,
      ok: res.ok,
      reason: res.reason ?? (healthy ? 'probe returned edges' : 'probe returned empty result'),
    });
    return healthy;
  }

  // Job 1: Team that owns an area
  async function findOwningTeams(
    viewerAccountId: string,
    spaceAri: string,
    probeAri?: string | null,
  ): Promise<GraphJobResult<Array<{ teamId: string; name: string; memberAccountIds: string[] }>>> {
    const jobKey = 'owning_team';
    const cacheKey = makeCacheKey(viewerAccountId, jobKey, { spaceAri });
    const cached =
      await readCache<Array<{ teamId: string; name: string; memberAccountIds: string[] }>>(
        viewerAccountId,
        cacheKey,
      );
    if (cached) return { ok: true, data: cached, reason: null, fallbackNotice: null };

    const teamsQuery = `
      query closecall_owning_teams($spaceId: ID!, $after: String) {
        atlassianTeamsBySpace(id: $spaceId, first: 25, after: $after) {
          edges { node { id displayName } }
          pageInfo { hasNextPage endCursor }
        }
      }
    `;
    const paged = await runPagedQuery<{ id: string; displayName: string }>({
      operation: 'owning_teams',
      query: teamsQuery,
      variables: { spaceId: spaceAri },
      extractConnection: (data) => {
        const c = data['atlassianTeamsBySpace'] as
          | {
              edges?: Array<{ node?: { id?: string; displayName?: string } }>;
              pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
            }
          | undefined;
        if (!c) return null;
        return {
          nodes: (c.edges ?? [])
            .map((e) => e.node)
            .filter((n): n is { id: string; displayName: string } => Boolean(n?.id)),
          hasNextPage: Boolean(c.pageInfo?.hasNextPage),
          endCursor: c.pageInfo?.endCursor ?? null,
        };
      },
    });

    if (!paged.ok) {
      await recordHealth(jobKey, false, { reason: paged.reason });
      return { ok: false, data: null, reason: paged.reason, fallbackNotice: GRAPH_FALLBACK_NOTICE };
    }

    if (paged.nodes.length === 0) {
      const healthy = await probeJobHealth(jobKey, probeAri ?? null);
      if (!healthy) {
        return {
          ok: false,
          data: null,
          reason: 'Empty result failed health probe (missing scope or unavailable)',
          fallbackNotice: GRAPH_FALLBACK_NOTICE,
        };
      }
    } else {
      await recordHealth(jobKey, true, { count: paged.nodes.length });
    }

    const teams: Array<{ teamId: string; name: string; memberAccountIds: string[] }> = [];
    for (const t of paged.nodes.slice(0, 5)) {
      const membersRes = await runPagedQuery<string>({
        operation: 'team_members',
        query: `
          query closecall_team_members($teamId: ID!, $after: String) {
            atlassianTeamMembers(id: $teamId, first: 25, after: $after) {
              edges { node { accountId } }
              pageInfo { hasNextPage endCursor }
            }
          }
        `,
        variables: { teamId: t.id },
        extractConnection: (data) => {
          const c = data['atlassianTeamMembers'] as
            | {
                edges?: Array<{ node?: { accountId?: string } }>;
                pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
              }
            | undefined;
          if (!c) return null;
          return {
            nodes: (c.edges ?? [])
              .map((e) => e.node?.accountId)
              .filter((v): v is string => Boolean(v)),
            hasNextPage: Boolean(c.pageInfo?.hasNextPage),
            endCursor: c.pageInfo?.endCursor ?? null,
          };
        },
      });
      teams.push({
        teamId: t.id,
        name: t.displayName ?? t.id,
        memberAccountIds: membersRes.ok ? membersRes.nodes : [],
      });
    }

    await writeCache(viewerAccountId, cacheKey, teams);
    return { ok: true, data: teams, reason: null, fallbackNotice: null };
  }

  // Job 2: Teams sharing the risk (development artifacts -> persisted Cypher query)
  async function findTeamsSharingRisk(params: {
    viewerAccountId: string;
    issueAri: string;
    sourceProjectKey: string;
    persistedQueryKey: string;
    probeAri?: string | null;
    canAccessProject?: (projectKey: string) => Promise<boolean>;
  }): Promise<
    GraphJobResult<Array<{ projectKey: string; repoAri: string; issueAri: string }>>
  > {
    const jobKey = 'teams_sharing_risk';
    const cacheKey = makeCacheKey(params.viewerAccountId, jobKey, {
      issueAri: params.issueAri,
      sourceProjectKey: params.sourceProjectKey,
    });
    const cached = await readCache<
      Array<{ projectKey: string; repoAri: string; issueAri: string }>
    >(params.viewerAccountId, cacheKey);
    if (cached) {
      const visibleCached: Array<{ projectKey: string; repoAri: string; issueAri: string }> = [];
      for (const item of cached) {
        if (item.projectKey === params.sourceProjectKey) continue;
        if (params.canAccessProject && !(await params.canAccessProject(item.projectKey))) {
          continue;
        }
        visibleCached.push(item);
      }
      return { ok: true, data: visibleCached, reason: null, fallbackNotice: null };
    }

    const devArtifacts = await runPagedQuery<{ repoAri: string; prTitle?: string }>({
      operation: 'work_item_dev_artifacts',
      query: `
        query closecall_work_item_dev_artifacts($issueId: ID!, $after: String) {
          jiraWorkItemDevelopmentArtifacts(id: $issueId, first: 25, after: $after) {
            edges {
              node {
                __typename
                ... on ExternalPullRequest { id title containerId }
                ... on ExternalRepository { id name }
              }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      `,
      variables: { issueId: params.issueAri },
      extractConnection: (data) => {
        const c = unwrapGraphConnection(data['jiraWorkItemDevelopmentArtifacts']);
        if (!c) return null;
        return {
          nodes: (c.edges ?? [])
            .map((e) => extractRepoAriFromArtifactNode(e.node))
            .filter((n) => Boolean(n.repoAri)),
          hasNextPage: Boolean(c.pageInfo?.hasNextPage),
          endCursor: c.pageInfo?.endCursor ?? null,
        };
      },
    });

    if (!devArtifacts.ok) {
      await recordHealth(jobKey, false, { reason: devArtifacts.reason });
      return {
        ok: false,
        data: null,
        reason: devArtifacts.reason,
        fallbackNotice: GRAPH_FALLBACK_NOTICE,
      };
    }

    if (devArtifacts.nodes.length === 0) {
      const healthy = await probeJobHealth(jobKey, params.probeAri ?? null);
      if (!healthy) {
        return {
          ok: false,
          data: null,
          reason: 'No development artifacts returned and health probe failed',
          fallbackNotice: GRAPH_FALLBACK_NOTICE,
        };
      }
      await writeCache(params.viewerAccountId, cacheKey, []);
      return { ok: true, data: [], reason: null, fallbackNotice: null };
    }

    if (!params.persistedQueryKey) {
      await recordHealth(jobKey, false, { reason: 'Persisted Cypher queryKey not configured' });
      return {
        ok: false,
        data: null,
        reason: 'Persisted Cypher query not registered yet',
        fallbackNotice: GRAPH_FALLBACK_NOTICE,
      };
    }

    const repoAris = Array.from(new Set(devArtifacts.nodes.map((n) => n.repoAri)));
    const matches: Array<{ projectKey: string; repoAri: string; issueAri: string }> = [];

    for (const repoAri of repoAris.slice(0, 5)) {
      const res = await runSingleQuery(
        'shared_repo_persisted',
        `
          query closecall_shared_repo_persisted($queryKey: String!, $params: JSON) {
            teamworkGraphPersistedQuery(queryKey: $queryKey, params: $params) {
              rows
            }
          }
        `,
        {
          queryKey: params.persistedQueryKey,
          params: { repoAri, sourceProjectKey: params.sourceProjectKey },
        },
      );
      if (!res.ok || !res.data) {
        await recordHealth(jobKey, false, { reason: res.reason });
        return {
          ok: false,
          data: null,
          reason: res.reason,
          fallbackNotice: GRAPH_FALLBACK_NOTICE,
        };
      }
      const persisted = res.data['teamworkGraphPersistedQuery'] as
        | { rows?: Array<Record<string, unknown>> }
        | undefined;
      const custom = res.data['customQuery'] as
        | { rows?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> }
        | undefined;
      const rows = persisted?.rows ?? custom?.rows ?? custom?.data ?? [];
      for (const r of rows) {
        if (typeof r['projectKey'] === 'string' && r['projectKey'] !== params.sourceProjectKey) {
          if (params.canAccessProject && !(await params.canAccessProject(r['projectKey']))) {
            continue;
          }
          matches.push({
            projectKey: r['projectKey'],
            repoAri: String(r['repoAri'] ?? repoAri),
            issueAri: String(r['issueAri'] ?? ''),
          });
        }
      }
    }

    await recordHealth(jobKey, true, { repos: repoAris.length, matches: matches.length });
    await writeCache(params.viewerAccountId, cacheKey, matches);
    return { ok: true, data: matches, reason: null, fallbackNotice: null };
  }

  // Job 3: Trace an incident to linked deployments, PRs, and related work items
  async function traceIncident(
    viewerAccountId: string,
    incidentIssueAri: string,
    probeAri?: string | null,
  ): Promise<
    GraphJobResult<{
      deploymentIds: string[];
      repoAris: string[];
      relatedIssueIds: string[];
    }>
  > {
    const jobKey = 'trace_incident';
    const cacheKey = makeCacheKey(viewerAccountId, jobKey, { incidentIssueAri });
    const cached = await readCache<{
      deploymentIds: string[];
      repoAris: string[];
      relatedIssueIds: string[];
    }>(viewerAccountId, cacheKey);
    if (cached) return { ok: true, data: cached, reason: null, fallbackNotice: null };

    const res = await runSingleQuery(
      'trace_incident',
      `
        query closecall_trace_incident($issueId: ID!) {
          jiraWorkItemLinkedExternalDeployments(id: $issueId, first: 25) {
            edges {
              node {
                __typename
                ... on ExternalDeployment { id }
              }
            }
          }
          jiraWorkItemDevelopmentArtifacts(id: $issueId, first: 25) {
            edges {
              node {
                __typename
                ... on ExternalPullRequest { id containerId }
                ... on ExternalRepository { id }
              }
            }
          }
          jiraWorkItemHierarchy(id: $issueId, first: 25) {
            edges {
              node {
                __typename
                ... on JiraWorkItem { id key }
              }
            }
          }
        }
      `,
      { issueId: incidentIssueAri },
    );

    if (!res.ok || !res.data) {
      await recordHealth(jobKey, false, { reason: res.reason });
      return { ok: false, data: null, reason: res.reason, fallbackNotice: GRAPH_FALLBACK_NOTICE };
    }

    const depEdges =
      ((res.data['jiraWorkItemLinkedExternalDeployments'] as { edges?: Array<{ node?: { id?: string } }> } | undefined)
        ?.edges ?? []);
    const devEdges =
      ((res.data['jiraWorkItemDevelopmentArtifacts'] as {
        edges?: Array<{ node?: { __typename?: string; id?: string; containerId?: string; repository?: { id?: string } } }>;
      } | undefined)
        ?.edges ?? []);
    const hierEdges =
      ((res.data['jiraWorkItemHierarchy'] as { edges?: Array<{ node?: { id?: string; key?: string } }> } | undefined)
        ?.edges ?? []);

    const out = {
      deploymentIds: depEdges.map((e) => e.node?.id).filter((v): v is string => Boolean(v)),
      repoAris: devEdges
        .map(
          (e) =>
            e.node?.repository?.id ??
            (e.node?.__typename === 'ExternalRepository' ? e.node.id : e.node?.containerId),
        )
        .filter((v): v is string => Boolean(v)),
      relatedIssueIds: hierEdges
        .map((e) => e.node?.id ?? e.node?.key)
        .filter((v): v is string => Boolean(v)),
    };

    if (
      out.deploymentIds.length === 0 &&
      out.repoAris.length === 0 &&
      out.relatedIssueIds.length === 0
    ) {
      const healthy = await probeJobHealth(jobKey, probeAri ?? null);
      if (!healthy) {
        return {
          ok: false,
          data: null,
          reason: 'Empty incident trace failed health probe',
          fallbackNotice: GRAPH_FALLBACK_NOTICE,
        };
      }
    } else {
      await recordHealth(jobKey, true, {
        deployments: out.deploymentIds.length,
        repos: out.repoAris.length,
      });
    }

    await writeCache(viewerAccountId, cacheKey, out);
    return { ok: true, data: out, reason: null, fallbackNotice: null };
  }

  async function getGraphHealth(): Promise<
    Array<{ jobKey: string; healthy: boolean; checkedAt: string; details: Record<string, unknown> }>
  > {
    const rows = await db.queryRows<{
      job_key: string;
      healthy: number | boolean;
      checked_at: unknown;
      details: unknown;
    }>('SELECT job_key, healthy, checked_at, details FROM graph_health ORDER BY job_key ASC');
    return rows.map((r) => ({
      jobKey: r.job_key,
      healthy: Boolean(r.healthy),
      checkedAt: toIsoUtc(r.checked_at),
      details: parseJsonCol<Record<string, unknown>>(r.details, {}),
    }));
  }

  return {
    findOwningTeams,
    findTeamsSharingRisk,
    traceIncident,
    probeJobHealth,
    getGraphHealth,
  };
}
