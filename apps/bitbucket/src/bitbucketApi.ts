import api, { route, type Route } from '@forge/api';

export interface NormalizedTestCase {
  id: string; // classname::name
  status: 'passed' | 'failed' | 'skipped' | 'error';
}

export function normalizeJunitTestId(classname: string | undefined, name: string): string {
  const cleanClass = (classname ?? '').trim();
  const cleanName = name.trim();
  return cleanClass ? `${cleanClass}::${cleanName}` : cleanName;
}


// Never follow a server-provided URL. Paginate the same Forge route and discard
// partial data on errors, malformed responses, unsupported cursors or budget limits.
async function readPages(
  getRoute: (page: number) => Route,
  asViewer: boolean,
  maxPages = 10,
): Promise<Record<string, unknown>[] | null> {
  const results: Record<string, unknown>[] = [];
  const client = asViewer ? api.asUser() : api.asApp();
  const deadline = AbortSignal.timeout(5000);
  try {
    for (let page = 1; page <= maxPages; page++) {
      const res = await client.requestBitbucket(getRoute(page), { signal: deadline });
      if (!res.ok) return null;
      const data = await res.json();
      if (!Array.isArray(data?.values)) return null;
      for (const row of data.values) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
        results.push(row);
      }
      if (!data.next) return data.size > results.length ? null : results;
      if (new URL(data.next, 'https://api.bitbucket.org').searchParams.get('page') !== String(page + 1)) {
        return null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchRepoRef(workspace: string, repo: string, asViewer: boolean) {
  const client = asViewer ? api.asUser() : api.asApp();
  const res = await client.requestBitbucket(
    route`/2.0/repositories/${workspace}/${repo}?fields=full_name`,
    { signal: AbortSignal.timeout(5000) },
  );
  if (!res.ok) return null;
  const { full_name } = await res.json();
  return typeof full_name === 'string' && /^[\w.-]+\/[\w.-]+$/.test(full_name) ? full_name : null;
}

export async function fetchPipelineSteps(
  workspace: string,
  repoSlug: string,
  pipelineUuid: string,
): Promise<Array<{ uuid: string; name: string; stateName?: string; resultName?: string }> | null> {
  const rows = await readPages(
    (page) => route`/2.0/repositories/${workspace}/${repoSlug}/pipelines/${pipelineUuid}/steps/?pagelen=100&page=${page}`,
    false,
  );
  if (!rows?.length || rows.some((s) => typeof s['uuid'] !== 'string' || !s['uuid'])) return null;
  return rows.map((s) => {
    const state = s['state'] as { name?: string; result?: { name?: string } } | undefined;
    return {
      uuid: String(s['uuid']),
      name: String(s['name'] ?? ''),
      stateName: state?.name ? String(state.name) : undefined,
      resultName: state?.result?.name ? String(state.result.name) : undefined,
    };
  });
}

export async function fetchStepTestCases(
  workspace: string,
  repoSlug: string,
  pipelineUuid: string,
  stepUuid: string,
): Promise<NormalizedTestCase[] | null> {
  const rows = await readPages(
    (page) => route`/2.0/repositories/${workspace}/${repoSlug}/pipelines/${pipelineUuid}/steps/${stepUuid}/test_reports/test_cases?pagelen=100&page=${page}`,
    false,
  );
  if (!rows) return null;
  const cases: NormalizedTestCase[] = [];
  for (const row of rows) {
    const name = row['name'];
    const className = row['classname'] ?? row['class_name'];
    if (typeof name !== 'string' || !name.trim()) return null;
    if (className != null && typeof className !== 'string') return null;
    const raw = String(row['status'] ?? row['result'] ?? '').toLowerCase();
    const status = raw === 'failure' ? 'failed' : raw === 'success' ? 'passed' : raw;
    if (status !== 'passed' && status !== 'failed' && status !== 'skipped' && status !== 'error') {
      return null;
    }
    cases.push({ id: normalizeJunitTestId(className ?? undefined, name), status });
  }
  return cases;
}

export async function triggerReplayPipeline(params: {
  workspace: string;
  repoSlug: string;
  branch: string;
  challengeId: string;
  runId: string;
}): Promise<{ pipelineUuid: string | null }> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${params.workspace}/${params.repoSlug}/pipelines/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: {
          type: 'pipeline_ref_target',
          ref_type: 'branch',
          ref_name: params.branch,
          selector: {
            type: 'custom',
            pattern: 'close-call-replay',
          },
        },
        variables: [
          { key: 'CC_CHALLENGE_ID', value: params.challengeId },
          { key: 'CC_RUN_ID', value: params.runId },
        ],
      }),
    });
  if (!res.ok) {
    console.warn(
      JSON.stringify({
        event: 'close_call.triggerReplayPipeline.failed',
        status: res.status,
        branch: params.branch,
        challengeId: params.challengeId,
      }),
    );
    return { pipelineUuid: null };
  }
  const data = (await res.json()) as { uuid?: string };
  console.info(
    JSON.stringify({
      event: 'close_call.triggerReplayPipeline.ok',
      branch: params.branch,
      challengeId: params.challengeId,
      runId: params.runId,
      pipelineUuid: data.uuid ? String(data.uuid) : null,
    }),
  );
  return { pipelineUuid: data.uuid ? String(data.uuid) : null };
}

export async function fetchRepoFileAtCommit(
  workspace: string,
  repoSlug: string,
  commitSha: string,
  filePath: string,
): Promise<string | null> {
  const res = await api
    .asApp()
    .requestBitbucket(
      route`/2.0/repositories/${workspace}/${repoSlug}/src/${commitSha}/${filePath}`,
    );
  if (res.status === 404) return '';
  if (!res.ok) return null;
  return res.text();
}


export async function fetchChangedFiles(
  workspace: string,
  repo: string,
  source: { prId: string } | { revision: string },
): Promise<string[] | null> {
  const isPr = 'prId' in source;
  const rows = await readPages(
    (page) => isPr
      ? route`/2.0/repositories/${workspace}/${repo}/pullrequests/${source.prId}/diffstat?pagelen=100&page=${page}`
      : route`/2.0/repositories/${workspace}/${repo}/diffstat/${source.revision}?pagelen=100&page=${page}`,
    isPr,
    isPr ? 2 : 5,
  );
  if (!rows) return null;
  const changed = new Set<string>();
  for (const row of rows) {
    for (const side of [row['new'], row['old']]) {
      if (side == null) continue;
      const path = (side as { path?: unknown }).path;
      if (typeof path !== 'string' || !path || path.length > 255) return null;
      changed.add(path);
    }
  }
  return changed.size > (isPr ? 200 : 500) ? null : [...changed];
}

export async function fetchCommitDiffExcerpt(
  workspace: string,
  repoSlug: string,
  commitSha: string,
): Promise<string | null> {
  const res = await api
    .asApp()
    .requestBitbucket(route`/2.0/repositories/${workspace}/${repoSlug}/diff/${commitSha}`);
  if (!res.ok) return null;
  const text = await res.text();
  return text.slice(0, 8192);
}

export interface PipelineSummary {
  uuid: string;
  buildNumber: number | null;
  commitSha: string;
  branch: string;
  stateName: string;
  resultName?: string | null;
  customPattern: string | null;
  variables: Record<string, string>;
}

export async function fetchPipelineDetails(
  workspace: string,
  repoSlug: string,
  pipelineUuid: string,
): Promise<PipelineSummary | null> {
  try {
    const res = await api
      .asApp()
      .requestBitbucket(
        route`/2.0/repositories/${workspace}/${repoSlug}/pipelines/${pipelineUuid}`,
        { signal: AbortSignal.timeout(5000) },
      );
    if (!res.ok) return null;
    const p = (await res.json()) as {
      uuid?: string;
      build_number?: number;
      target?: {
        ref_name?: string;
        commit?: { hash?: string };
        selector?: { type?: string; pattern?: string };
      };
      state?: { name?: string; result?: { name?: string } };
      variables?: Array<{ key?: string; value?: string }>;
    };
    if (!p?.uuid) return null;
    const vars: Record<string, string> = {};
    for (const v of p.variables ?? []) {
      if (typeof v.key === 'string' && typeof v.value === 'string') {
        vars[v.key] = v.value;
      }
    }
    return {
      uuid: String(p.uuid),
      buildNumber: typeof p.build_number === 'number' ? p.build_number : null,
      commitSha: String(p.target?.commit?.hash ?? ''),
      branch: String(p.target?.ref_name ?? ''),
      stateName: String(p.state?.name ?? ''),
      resultName: typeof p.state?.result?.name === 'string' ? p.state.result.name : null,
      customPattern:
        p.target?.selector?.type === 'custom' && p.target.selector.pattern
          ? String(p.target.selector.pattern)
          : null,
      variables: vars,
    };
  } catch {
    return null;
  }
}

export async function fetchRecentPipelines(
  workspace: string,
  repoSlug: string,
  limit = 15,
): Promise<PipelineSummary[]> {
  try {
    const res = await api
      .asApp()
      .requestBitbucket(
        route`/2.0/repositories/${workspace}/${repoSlug}/pipelines/?sort=-created_on&pagelen=${limit}`,
        { signal: AbortSignal.timeout(5000) },
      );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      values?: Array<{
        uuid?: string;
        build_number?: number;
        target?: {
          ref_name?: string;
          commit?: { hash?: string };
          selector?: { type?: string; pattern?: string };
        };
        state?: { name?: string; result?: { name?: string } };
        variables?: Array<{ key?: string; value?: string }>;
      }>;
    };
    return (data.values ?? [])
      .filter((p): p is NonNullable<typeof p> & { uuid: string } => Boolean(p?.uuid))
      .map((p) => {
        const vars: Record<string, string> = {};
        for (const v of p.variables ?? []) {
          if (typeof v.key === 'string' && typeof v.value === 'string') {
            vars[v.key] = v.value;
          }
        }
        return {
          uuid: String(p.uuid),
          buildNumber: typeof p.build_number === 'number' ? p.build_number : null,
          commitSha: String(p.target?.commit?.hash ?? ''),
          branch: String(p.target?.ref_name ?? ''),
          stateName: String(p.state?.name ?? ''),
          resultName: typeof p.state?.result?.name === 'string' ? p.state.result.name : null,
          customPattern:
            p.target?.selector?.type === 'custom' && p.target.selector.pattern
              ? String(p.target.selector.pattern)
              : null,
          variables: vars,
        };
      });
  } catch {
    return [];
  }
}

export interface StepJunitSummary {
  testsSelected: string[];
  failedTests: string[];
  patchDidNotApply: boolean;
}

/**
 * Parses the compact, source-free `CLOSE_CALL_JUNIT_SUMMARY={...}` line emitted by
 * `close-call-replay` / JUnit pipeline steps via `read:pipeline:bitbucket`.
 * Bitbucket Cloud's `test_reports/test_cases` API omits passed test cases, so this
 * structured summary supplies full selected-test parity without storing logs or code.
 */
export async function fetchStepJunitSummary(
  workspace: string,
  repoSlug: string,
  pipelineUuid: string,
  stepUuid: string,
): Promise<StepJunitSummary | null> {
  try {
    const res = await api
      .asApp()
      .requestBitbucket(
        route`/2.0/repositories/${workspace}/${repoSlug}/pipelines/${pipelineUuid}/steps/${stepUuid}/log`,
        { signal: AbortSignal.timeout(5000) },
      );
    if (!res.ok || typeof res.text !== 'function') return null;
    const text = await res.text();
    let lastJson: string | null = null;
    for (const rawLine of text.split(/\r?\n/)) {
      const idx = rawLine.indexOf('CLOSE_CALL_JUNIT_SUMMARY=');
      if (idx !== -1) {
        lastJson = rawLine.slice(idx + 'CLOSE_CALL_JUNIT_SUMMARY='.length).trim();
      }
    }
    if (!lastJson) return null;
    const parsed = JSON.parse(lastJson) as Record<string, unknown>;
    if (!Array.isArray(parsed['testsSelected']) || !Array.isArray(parsed['failedTests'])) {
      return null;
    }
    const testsSelected = parsed['testsSelected'].filter(
      (x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 300,
    );
    const failedTests = parsed['failedTests'].filter(
      (x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 300,
    );
    if (testsSelected.length > 500 || failedTests.length > 500) return null;
    return {
      testsSelected,
      failedTests,
      patchDidNotApply: Boolean(parsed['patchDidNotApply']),
    };
  } catch {
    return null;
  }
}

export async function fetchLatestMainPipeline(
  workspace: string,
  repoSlug: string,
  branch: string,
): Promise<{ uuid: string; commitSha: string; resultName?: string | null } | null> {
  const recent = await fetchRecentPipelines(workspace, repoSlug, 10);
  const match = recent.find(
    (p) => p.branch === branch && p.stateName === 'COMPLETED' && p.customPattern === null,
  );
  if (!match) return null;
  return { uuid: match.uuid, commitSha: match.commitSha, resultName: match.resultName ?? null };
}
