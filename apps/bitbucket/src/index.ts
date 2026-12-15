import Resolver from '@forge/resolver';
import { BridgePrCardResponseSchema } from '@close-call/contracts';
import {
  fetchCommitDiffExcerpt,
  fetchLatestMainPipeline,
  fetchPipelineDetails,
  fetchPipelineSteps,
  fetchRecentPipelines,
  fetchChangedFiles,
  fetchRepoRef,
  fetchRepoFileAtCommit,
  fetchStepJunitSummary,
  fetchStepTestCases,
  triggerReplayPipeline,
} from './bitbucketApi';
import {
  listTrackedRepos,
  loadCompanionConfig,
  rememberTrackedRepo,
  saveCompanionConfig,
  sendBridgeMessage,
  type CompanionBridgeConfig,
} from './bridgeClient';


// The PR card and the workspace settings page have separate Forge functions.
// A card invocation cannot dispatch a settings action by changing functionKey.
const settings = new Resolver();
function requirePrincipal(context: Record<string, unknown>): void {
  if (!context['accountId']) throw new Error('Sign in to manage the workspace bridge.');
}

settings.define('getBridgeSettings', async ({ context }) => {
  requirePrincipal(context);
  const cfg = await loadCompanionConfig();
  return {
    configured: Boolean(cfg),
    bridgeUrl: cfg?.bridgeUrl ?? '',
    mainBranch: cfg?.mainBranch ?? 'main',
    replayEnabled: cfg?.replayEnabled ?? true,
  };
});

settings.define('saveBridgeSettings', async ({ payload, context }) => {
  requirePrincipal(context);
  return { saved: await saveCompanionConfig(payload) };
});
export const settingsHandler = settings.getDefinitions();

const resolver = new Resolver();
resolver.define('getPrCardData', async ({ context }) => {
  const unavailable = { state: 'unavailable' };
  if (!context['accountId']) return unavailable;
  const extension = context['extension'];
  const workspace = context['workspaceId'] ?? extension?.workspace?.uuid;
  const repo = extension?.repository?.uuid;
  const prId = String(extension?.pullRequest?.id ?? '');
  if (!workspace || !repo || !/^\d+$/.test(prId)) return unavailable;
  const config = await loadCompanionConfig();
  if (!config) return { state: 'unconfigured' };

  const [repoRef, changedFiles] = await Promise.all([
    fetchRepoRef(workspace, repo, true),
    fetchChangedFiles(workspace, repo, { prId }),
  ]);
  if (!repoRef || !changedFiles) return unavailable;

  const res = await sendBridgeMessage({
    type: 'lookup.pr_card',
    sentAt: new Date().toISOString(),
    payload: { repo: repoRef, changedFiles },
  }, config);
  const parsed = BridgePrCardResponseSchema.safeParse(res.data);
  if (!res.ok || !parsed.success) return unavailable;
  return { state: 'ready', data: parsed.data };
});

export const resolverHandler = resolver.getDefinitions();

async function extractRepoMeta(event: Record<string, unknown>) {
  const repoObj = (event['repository'] ?? {}) as Record<string, unknown>;
  const ws = event['workspace'] as Record<string, unknown> | undefined;
  const fullName = String(repoObj['full_name'] ?? repoObj['fullName'] ?? '');
  const [wsSlug, repoSlug] = fullName.split('/');
  const workspace = String(ws?.['uuid'] ?? ws?.['slug'] ?? wsSlug ?? '');
  const repo = String(repoObj['uuid'] ?? repoObj['slug'] ?? repoSlug ?? '');
  if (!workspace || !repo) return null;
  const repoRef = fullName || await fetchRepoRef(workspace, repo, false);
  if (!repoRef) return null;
  return { workspace, repo, repoRef };
}

function readText(value: unknown): string {
  if (typeof value === 'string') return value;
  const content = value as { value?: string; raw?: string } | undefined;
  return content?.value ?? content?.raw ?? '';
}

export async function onPrComment(event: Record<string, unknown>) {
  if (event['selfGenerated'] === true) return { ok: true };
  const meta = await extractRepoMeta(event);
  if (!meta) return { ok: false };
  const [workspace, repo] = meta.repoRef.split('/') as [string, string];
  const pr = (event['pullrequest'] ?? {}) as Record<string, unknown>;
  const comment = (event['comment'] ?? {}) as Record<string, unknown>;
  const content = (comment['content'] ?? {}) as Record<string, unknown>;
  const inline = (comment['inline'] ?? {}) as Record<string, unknown>;
  const author = (comment['user'] ?? comment['author'] ?? event['actor'] ?? {}) as Record<string, unknown>;
  const prTitle = readText(pr['title']);
  const issueMatch = prTitle.match(/\b([A-Z][A-Z0-9]+-\d+)\b/);

  const isResolved = event['eventType'] === 'avi:bitbucket:resolved:pullrequest-comment';
  let diffHunk: string | null = null;
  if (isResolved) {
    const commitHash = String(
      ((pr['source'] as Record<string, unknown> | undefined)?.['commit'] as Record<string, unknown> | undefined)
        ?.['hash'] ?? '',
    );
    if (commitHash) {
      diffHunk = await fetchCommitDiffExcerpt(meta.workspace, meta.repo, commitHash);
    }
  }

  await sendBridgeMessage({
    type: 'signal.pr_comment',
    sentAt: new Date().toISOString(),
    payload: {
      workspace,
      repo,
      prId: String(pr['id'] ?? ''),
      commentId: String(comment['id'] ?? ''),
      parentId:
        (comment['parent'] as Record<string, unknown> | undefined)?.['id']
          ? String((comment['parent'] as Record<string, unknown>)['id'])
          : null,
      author: String(author['accountId'] ?? author['account_id'] ?? author['uuid'] ?? 'unknown'),
      createdAt: String(comment['createdOn'] ?? comment['created_on'] ?? new Date().toISOString()),
      text: readText(content).slice(0, 16000),
      inlineFile: typeof inline['path'] === 'string' ? inline['path'] : null,
      inlineLine: typeof inline['to'] === 'number' ? inline['to'] : null,
      resolved: isResolved,
      diffHunk,
      linkedIssueKey: issueMatch?.[1] ?? null,
    },
  });
  return { ok: true };
}

export async function onPullRequest(event: Record<string, unknown>) {
  if (event['selfGenerated'] === true) return { ok: true };
  const meta = await extractRepoMeta(event);
  if (!meta) return { ok: false };
  const [workspace, repo] = meta.repoRef.split('/') as [string, string];
  const pr = (event['pullrequest'] ?? {}) as Record<string, unknown>;
  const eventType = String(event['eventType'] ?? '');

  if (eventType === 'avi:bitbucket:updated:pullrequest-reviewer-status') {
    const reviewer = (event['reviewer'] ?? event['actor'] ?? {}) as Record<string, unknown>;
    const rawStatus = String(event['status'] ?? 'approved').toLowerCase();
    const status =
      rawStatus.includes('change')
        ? 'changes_requested'
        : rawStatus.includes('unapprov')
          ? 'unapproved'
          : 'approved';
    await sendBridgeMessage({
      type: 'signal.reviewer_status',
      sentAt: new Date().toISOString(),
      payload: {
        workspace,
        repo,
        prId: String(pr['id'] ?? ''),
        reviewer: String(reviewer['accountId'] ?? reviewer['account_id'] ?? reviewer['uuid'] ?? 'unknown'),
        status,
        at: new Date().toISOString(),
      },
    });
    return { ok: true };
  }

  if (eventType === 'avi:bitbucket:fulfilled:pullrequest') {
    const title = readText(pr['title']);
    if (/^revert\b/i.test(title)) {
      const commitMatch = (readText(pr['description']) || title).match(/\b([0-9a-f]{7,40})\b/i);
      const issueMatch = title.match(/\b([A-Z][A-Z0-9]+-\d+)\b/);
      await sendBridgeMessage({
        type: 'signal.revert',
        sentAt: new Date().toISOString(),
        payload: {
          workspace,
          repo,
          prId: String(pr['id'] ?? ''),
          revertedCommit: commitMatch?.[1] ?? 'unknown',
          at: new Date().toISOString(),
          linkedIssueKey: issueMatch?.[1] ?? null,
        },
      });
    }
  }

  return { ok: true };
}

function parseReplayStepMeta(
  stepName: string,
): { versionKey: 'original' | 'overcorrection' | 'corrected'; path: 'normal' | 'direct' } | null {
  const m = stepName.match(/^Close Call replay(?:\s+(direct))?:\s*(corrected|original|overcorrection)\b/i);
  if (!m?.[2]) return null;
  return {
    path: m[1]?.toLowerCase() === 'direct' ? 'direct' : 'normal',
    versionKey: m[2].toLowerCase() as 'original' | 'overcorrection' | 'corrected',
  };
}

/**
 * Collects all replay variant steps from a completed `close-call-replay` pipeline
 * and sends a signed `report.replay_result` envelope back to the main app (#1 & #17).
 */
export async function collectAndSubmitReplayResults(params: {
  workspace: string;
  repo: string;
  repoRef: string;
  commit: string;
  pipelineUuid: string;
  steps: Array<{ uuid: string; name: string; stateName?: string; resultName?: string }>;
  runIdOverride?: string | null;
  cfg: CompanionBridgeConfig;
}): Promise<{ submitted: boolean; runId: string | null }> {
  const { workspace, repo, repoRef, pipelineUuid, steps, cfg } = params;
  let commit = params.commit;
  let runId = params.runIdOverride ?? null;

  if (!runId || !commit || commit === 'unknown') {
    const details = await fetchPipelineDetails(workspace, repo, pipelineUuid);
    if (details) {
      if (!runId && details.variables['CC_RUN_ID']) {
        runId = details.variables['CC_RUN_ID'];
      }
      if ((!commit || commit === 'unknown') && details.commitSha) {
        commit = details.commitSha;
      }
    }
  }

  // Fallback: ask the main app for pending queued replays matching this pipelineUuid or commit
  if (!runId) {
    const pending = await sendBridgeMessage<{
      pendingReplays?: Array<{
        runId: string;
        challengeId: string;
        commitSha: string | null;
        pipelineUuid: string | null;
      }>;
    }>(
      {
        type: 'lookup.pending_replays',
        sentAt: new Date().toISOString(),
        payload: { repo: repoRef },
      },
      cfg,
    );
    const match = (pending.data?.pendingReplays ?? []).find(
      (r) =>
        (r.pipelineUuid && r.pipelineUuid === pipelineUuid) ||
        (r.commitSha && r.commitSha === commit),
    );
    if (match) runId = match.runId;
  }

  if (!runId || !commit || commit === 'unknown') {
    return { submitted: false, runId: null };
  }

  const collectedSteps: Array<{
    versionKey: 'original' | 'overcorrection' | 'corrected';
    path: 'normal' | 'direct';
    patchDidNotApply: boolean;
    errorOrTimeout: boolean;
    testsSelected: string[];
    failedTests: string[];
  }> = [];

  const matchedSteps: Array<{
    step: { uuid: string; name: string; stateName?: string; resultName?: string };
    parsed: { versionKey: 'original' | 'overcorrection' | 'corrected'; path: 'normal' | 'direct' };
    cases: Array<{ id: string; status: 'passed' | 'failed' | 'skipped' | 'error' }> | null;
  }> = [];

  for (const step of steps) {
    const parsed = parseReplayStepMeta(step.name);
    if (!parsed) continue;
    const cases = await fetchStepTestCases(workspace, repo, pipelineUuid, step.uuid);
    matchedSteps.push({ step, parsed, cases });
  }

  const anyPassedInTestApi = matchedSteps.some((m) =>
    (m.cases ?? []).some((c) => c.status === 'passed'),
  );

  for (const { step, parsed, cases } of matchedSteps) {
    const resultUpper = (step.resultName ?? '').toUpperCase();
    const stepErrored =
      resultUpper === 'ERROR' || resultUpper === 'STOPPED' || resultUpper === 'EXPIRED';

    if (!anyPassedInTestApi) {
      const summary = await fetchStepJunitSummary(workspace, repo, pipelineUuid, step.uuid);
      if (summary) {
        collectedSteps.push({
          versionKey: parsed.versionKey,
          path: parsed.path,
          patchDidNotApply: summary.patchDidNotApply,
          errorOrTimeout: stepErrored,
          testsSelected: summary.testsSelected,
          failedTests: summary.failedTests,
        });
        continue;
      }
    }

    if (cases === null) {
      collectedSteps.push({
        versionKey: parsed.versionKey,
        path: parsed.path,
        patchDidNotApply: false,
        errorOrTimeout: true,
        testsSelected: [],
        failedTests: [],
      });
      continue;
    }

    const errorOrTimeout = stepErrored || cases.some((c) => c.status === 'error');
    const patchDidNotApply =
      parsed.versionKey !== 'corrected' &&
      cases.length === 0 &&
      !errorOrTimeout;

    collectedSteps.push({
      versionKey: parsed.versionKey,
      path: parsed.path,
      patchDidNotApply,
      errorOrTimeout,
      testsSelected: cases.map((c) => c.id),
      failedTests: cases.filter((c) => c.status === 'failed' || c.status === 'error').map((c) => c.id),
    });
  }

  if (collectedSteps.length === 0) {
    return { submitted: false, runId };
  }

  const res = await sendBridgeMessage(
    {
      type: 'report.replay_result',
      sentAt: new Date().toISOString(),
      payload: {
        runId,
        repo: repoRef,
        commit,
        pipelineUuid,
        steps: collectedSteps,
      },
    },
    cfg,
  );
  console.info(
    JSON.stringify({
      event: 'close_call.replay_result',
      repo: repoRef,
      runId,
      pipelineUuid,
      stepCount: collectedSteps.length,
      submitted: res.ok,
    }),
  );
  return { submitted: res.ok, runId };
}

export async function onBuildStatus(event: Record<string, unknown>) {
  if (event['selfGenerated'] === true) return { ok: true };
  const cfg = await loadCompanionConfig();
  if (!cfg) return { ok: true };

  const meta = await extractRepoMeta(event);
  if (!meta) return { ok: false };
  const { workspace, repo, repoRef } = meta;
  const commitStatus = (event['commit_status'] ?? event['buildStatus'] ?? {}) as Record<string, unknown>;
  const state = String(commitStatus['state'] ?? 'INPROGRESS') as
    | 'INPROGRESS'
    | 'SUCCESSFUL'
    | 'FAILED'
    | 'STOPPED';
  const branch = String(commitStatus['refName'] ?? commitStatus['refname'] ?? '');
  if (!branch) return { ok: true };
  const commit = String(
    (commitStatus['commit'] as Record<string, unknown> | undefined)?.['hash'] ??
      event['commit'] ??
      'unknown',
  );
  const pipelineKey = String(commitStatus['key'] ?? commitStatus['uuid'] ?? '');
  const buildUrl = String(commitStatus['url'] ?? '');
  const buildNumberMatch = buildUrl.match(/\/pipelines\/results\/(\d+)\b/);
  const buildNumber = buildNumberMatch?.[1] ? Number(buildNumberMatch[1]) : null;

  await rememberTrackedRepo({ workspace, repo, repoRef });

  // Only process completed/stopped builds on the configured main branch; never emit
  // ordinary-build signals for unrelated feature branches or unresolved raw build keys
  // before confirming pipeline identity and ruling out custom replay pipelines.
  if (
    branch !== cfg.mainBranch ||
    (state !== 'SUCCESSFUL' && state !== 'FAILED' && state !== 'STOPPED') ||
    (!pipelineKey && buildNumber === null)
  ) {
    return { ok: true };
  }

  let resolvedPipelineUuid = pipelineKey;
  let matchedPipelineCustomPattern: string | null = null;
  let steps = resolvedPipelineUuid
    ? await fetchPipelineSteps(workspace, repo, resolvedPipelineUuid)
    : null;

  // Live Bitbucket build-status events often send a build key (e.g. "-12345") instead of
  // the pipeline UUID; resolve the real pipeline UUID from recent pipelines by build number
  // (or uniquely matching branch+commit) before emitting any bridge status or report.
  if (!steps) {
    const recent = await fetchRecentPipelines(workspace, repo, 15);
    let matched =
      buildNumber !== null ? recent.find((p) => p.buildNumber === buildNumber) : undefined;
    if (!matched) {
      const sameCommit = recent.filter(
        (p) => p.stateName === 'COMPLETED' && p.branch === cfg.mainBranch && p.commitSha === commit,
      );
      matched =
        sameCommit.find((p) => p.customPattern === 'close-call-replay') ??
        (sameCommit.length === 1 ? sameCommit[0] : undefined);
    }
    if (matched) {
      resolvedPipelineUuid = matched.uuid;
      matchedPipelineCustomPattern = matched.customPattern;
      steps = await fetchPipelineSteps(workspace, repo, resolvedPipelineUuid);
    }
  }

  if (!steps || !resolvedPipelineUuid) return { ok: true };

  const isReplayPipeline =
    matchedPipelineCustomPattern === 'close-call-replay' ||
    steps.some((s) => /^Close Call replay/i.test(s.name));

  // Custom `close-call-replay` pipeline: never emit as ordinary build_status; collect variant steps instead.
  if (isReplayPipeline) {
    if (state === 'SUCCESSFUL' || state === 'FAILED') {
      await collectAndSubmitReplayResults({
        workspace,
        repo,
        repoRef,
        commit,
        pipelineUuid: resolvedPipelineUuid,
        steps,
        cfg,
      });
    }
    return { ok: true };
  }

  // Confirmed ordinary build on the configured main branch with resolved pipeline UUID.
  await sendBridgeMessage(
    {
      type: 'signal.build_status',
      sentAt: new Date().toISOString(),
      payload: {
        repo: repoRef,
        branch,
        commit,
        state,
        pipelineUuid: resolvedPipelineUuid,
        isConfiguredMainBranch: true,
        isReplayPipeline: false,
      },
    },
    cfg,
  );

  // Test-report watch on completed/stopped main-branch ordinary builds (section 7.3 + #1/#17)
  const lookup = await sendBridgeMessage<{ tests?: Array<{ identifier: string }> }>(
    {
      type: 'lookup.safeguards',
      sentAt: new Date().toISOString(),
      payload: { repo: repoRef },
    },
    cfg,
  );
  const watchedIds = new Set((lookup.data?.tests ?? []).map((t) => t.identifier));
  if (watchedIds.size > 0) {
    let totalCases = 0;
    let passedCases = 0;
    let skippedCases = 0;
    let unwatchedFailureCount = 0;
    const matchingCases: Array<{ id: string; status: 'passed' | 'failed' | 'skipped' | 'error' }> = [];

    for (const step of steps) {
      const cases = await fetchStepTestCases(workspace, repo, resolvedPipelineUuid, step.uuid);
      if (cases === null) return { ok: true };
      totalCases += cases.length;
      for (const c of cases) {
        if (c.status === 'passed') passedCases += 1;
        else if (c.status === 'skipped') skippedCases += 1;
        if (watchedIds.has(c.id)) {
          matchingCases.push(c);
        } else if (c.status === 'failed' || c.status === 'error') {
          unwatchedFailureCount += 1;
        }
      }
    }

    // Bitbucket's test_reports/test_cases API omits passed tests (while returning failed/skipped);
    // when no passed or skipped cases appeared from that endpoint, check each step's structured
    // CLOSE_CALL_JUNIT_SUMMARY line.
    if (passedCases === 0 && skippedCases === 0) {
      let logTotal = 0;
      let logPassed = 0;
      let logUnwatchedFailures = 0;
      const logMatching: Array<{ id: string; status: 'passed' | 'failed' | 'skipped' | 'error' }> = [];
      for (const step of steps) {
        const summary = await fetchStepJunitSummary(workspace, repo, resolvedPipelineUuid, step.uuid);
        if (!summary) continue;
        const failSet = new Set(summary.failedTests);
        logTotal += summary.testsSelected.length;
        for (const id of summary.testsSelected) {
          const failed = failSet.has(id);
          if (!failed) logPassed += 1;
          if (watchedIds.has(id)) {
            logMatching.push({ id, status: failed ? 'failed' : 'passed' });
          } else if (failed) {
            logUnwatchedFailures += 1;
          }
        }
      }
      if (logTotal > 0) {
        totalCases = logTotal;
        passedCases = logPassed;
        skippedCases = 0;
        unwatchedFailureCount = logUnwatchedFailures;
        matchingCases.length = 0;
        matchingCases.push(...logMatching);
      }
    }

    console.info(
      JSON.stringify({
        event: 'close_call.onBuildStatus.test_report',
        repo: repoRef,
        branch,
        pipelineUuid: resolvedPipelineUuid,
        totalCases,
        passedCases,
        skippedCases,
        matchedCount: matchingCases.length,
        unwatchedFailureCount,
        buildState: state,
      }),
    );

    const reported = await sendBridgeMessage(
      {
        type: 'report.test_report',
        sentAt: new Date().toISOString(),
        payload: {
          repo: repoRef,
          branch,
          commit,
          pipelineUuid: resolvedPipelineUuid,
          totalCases,
          cases: matchingCases,
          passedCases,
          skippedCases,
          unwatchedFailureCount,
          buildState: state,
          isConfiguredMainBranch: true,
        },
      },
      cfg,
    );
    if (reported.ok) {
      await rememberTrackedRepo({
        workspace,
        repo,
        repoRef,
        lastReportedMainPipeline: resolvedPipelineUuid,
      });
    }
  }

  return { ok: true };
}

function readCommitHash(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec['hash'] === 'string') return rec['hash'].trim();
    const target = rec['target'] as Record<string, unknown> | undefined;
    if (typeof target?.['hash'] === 'string') return target['hash'].trim();
  }
  return '';
}

export async function onPush(event: Record<string, unknown>) {
  if (event['selfGenerated'] === true) return { ok: true };
  const cfg = await loadCompanionConfig();
  if (!cfg) return { ok: true };

  const meta = await extractRepoMeta(event);
  if (!meta) return { ok: false };
  const { workspace, repo, repoRef } = meta;
  const push = (event['push'] ?? {}) as Record<string, unknown>;
  const changes = Array.isArray(push['changes'])
    ? (push['changes'] as Array<Record<string, unknown>>)
    : Array.isArray(event['changes'])
      ? (event['changes'] as Array<Record<string, unknown>>)
      : [];
  const firstChange = changes[0];
  const target = firstChange?.['new'] as Record<string, unknown> | undefined;
  const rawRef = String(push['ref'] ?? target?.['name'] ?? '');
  const ref = rawRef.replace(/^refs\/heads\//, '');
  const isClosed = Boolean(push['closed'] || firstChange?.['closed']);
  const explicitNonMain = push['mainbranch'] === false;
  if (ref !== cfg.mainBranch || explicitNonMain || isClosed) {
    return { ok: true };
  }
  const latestCommit =
    readCommitHash(push['after']) ||
    readCommitHash(firstChange?.['new']) ||
    (Array.isArray(push['commits']) ? readCommitHash(push['commits'][0]) : '');
  if (!latestCommit) return { ok: true };

  const prevCommit =
    readCommitHash(push['before']) || readCommitHash(firstChange?.['old']);

  // Bitbucket Cloud REST API v2.0 /diffstat/{spec} uses head..base (new..old) order
  // (opposite of git diff base..head) to return forward changes introduced in latestCommit.
  let changedPaths = Array.isArray(event['changedPaths'])
    ? (event['changedPaths'] as string[])
    : await fetchChangedFiles(workspace, repo, {
      revision: prevCommit ? `${latestCommit}..${prevCommit}` : latestCommit,
    });
  if (!changedPaths && prevCommit && !Array.isArray(event['changedPaths'])) {
    changedPaths = await fetchChangedFiles(workspace, repo, { revision: latestCommit });
  }
  if (!changedPaths) {
    console.warn(
      JSON.stringify({
        event: 'close_call.onPush.diffstat_failed',
        repo: repoRef,
        commit: latestCommit.slice(0, 12),
        prev: prevCommit.slice(0, 12),
      }),
    );
    return { ok: false };
  }
  console.info(
    JSON.stringify({
      event: 'close_call.onPush',
      repo: repoRef,
      branch: String(ref),
      commit: latestCommit.slice(0, 12),
      changedCount: changedPaths.length,
    }),
  );

  // 1. Guardrail file check (section 7.6)
  const grLookup = await sendBridgeMessage<{ files?: string[]; approvedTags?: string[] }>(
    {
      type: 'lookup.guardrail_files',
      sentAt: new Date().toISOString(),
      payload: { repo: repoRef },
    },
    cfg,
  );
  const filesToCheck = grLookup.data?.files ?? [];
  const scan = filesToCheck.some((file) => changedPaths.includes(file));
  const tagsByFile: Record<string, string[]> = {};
  let complete = scan;
  for (const fp of scan ? filesToCheck : []) {
    const content = await fetchRepoFileAtCommit(workspace, repo, latestCommit, fp);
    if (content === null) { complete = false; break; }
    if (!content) continue;
    const found = Array.from(content.matchAll(/\[(CC-R\d+)\]/g))
      .map((m) => m[1])
      .filter((v): v is string => Boolean(v));
    if (found.length > 0) {
      tagsByFile[fp] = Array.from(new Set(found));
    }
  }
  if (complete) {
    await sendBridgeMessage(
      {
        type: 'report.guardrail_files',
        sentAt: new Date().toISOString(),
        payload: { repo: repoRef, commit: latestCommit, tagsByFile },
      },
      cfg,
    );
  }

  // 2. Replay relevance check & custom pipeline trigger (section 7.4)
  if (cfg.replayEnabled) {
    const rel = await sendBridgeMessage<{
      challengesToReplay?: Array<{ challengeId: string; runId: string }>;
    }>(
      {
        type: 'lookup.relevance',
        sentAt: new Date().toISOString(),
        payload: { repo: repoRef, commit: latestCommit, changedPaths },
      },
      cfg,
    );
    for (const item of rel.data?.challengesToReplay ?? []) {
      const triggered = await triggerReplayPipeline({
        workspace,
        repoSlug: repo,
        branch: cfg.mainBranch,
        challengeId: item.challengeId,
        runId: item.runId,
      });
      if (triggered.pipelineUuid) {
        await sendBridgeMessage(
          {
            type: 'report.replay_started',
            sentAt: new Date().toISOString(),
            payload: {
              runId: item.runId,
              repo: repoRef,
              commit: latestCommit,
              pipelineUuid: triggered.pipelineUuid,
            },
          },
          cfg,
        );
      }
    }
  }
  await rememberTrackedRepo({ workspace, repo, repoRef });

  return { ok: true };
}

export async function onDeployment(event: Record<string, unknown>) {
  if (event['selfGenerated'] === true) return { ok: true };
  const meta = await extractRepoMeta(event);
  if (!meta) return { ok: false };
  const { repoRef } = meta;
  const deploy = (event['deployment'] ?? {}) as Record<string, unknown>;
  const env = (deploy['environment'] ?? {}) as Record<string, unknown>;
  const release = (deploy['release'] ?? {}) as Record<string, unknown>;
  const eventType = String(event['eventType'] ?? '');

  await sendBridgeMessage({
    type: 'signal.deployment',
    sentAt: new Date().toISOString(),
    payload: {
      repo: repoRef,
      environmentType: String(env['environment_type'] ?? env['type'] ?? 'staging'),
      environmentName: String(env['name'] ?? 'staging'),
      commit: String(release['commit'] ?? 'unknown'),
      state: eventType.includes('started') ? 'STARTED' : 'COMPLETED',
      at: new Date().toISOString(),
    },
  });
  return { ok: true };
}

export async function onDailyScheduled() {
  // Recovery polling for missed normal-branch builds and missed custom replay completions (#1 & #17)
  const cfg = await loadCompanionConfig();
  if (!cfg) return { ok: true, recoveredReplays: 0, recoveredBuilds: 0 };

  const repos = await listTrackedRepos();
  let recoveredReplays = 0;
  let recoveredBuilds = 0;

  for (const r of repos) {
    // 1. Recover pending queued replay pipelines
    const pendingRes = await sendBridgeMessage<{
      pendingReplays?: Array<{
        runId: string;
        challengeId: string;
        commitSha: string | null;
        pipelineUuid: string | null;
      }>;
    }>(
      {
        type: 'lookup.pending_replays',
        sentAt: new Date().toISOString(),
        payload: { repo: r.repoRef },
      },
      cfg,
    );
    const pending = pendingRes.data?.pendingReplays ?? [];
    if (pending.length > 0) {
      const recent = await fetchRecentPipelines(r.workspace, r.repo, 15);
      for (const item of pending) {
        const pipe = recent.find(
          (p) =>
            p.stateName === 'COMPLETED' &&
            ((item.pipelineUuid && p.uuid === item.pipelineUuid) ||
              (p.customPattern === 'close-call-replay' &&
                (p.variables['CC_RUN_ID'] === item.runId ||
                  (item.commitSha && p.commitSha === item.commitSha)))),
        );
        if (!pipe) continue;
        const steps = await fetchPipelineSteps(r.workspace, r.repo, pipe.uuid);
        if (!steps) continue;
        const collected = await collectAndSubmitReplayResults({
          workspace: r.workspace,
          repo: r.repo,
          repoRef: r.repoRef,
          commit: item.commitSha ?? pipe.commitSha,
          pipelineUuid: pipe.uuid,
          steps,
          runIdOverride: item.runId,
          cfg,
        });
        if (collected.submitted) recoveredReplays += 1;
      }
    }

    // 2. Recover missed normal main-branch test reports
    const latestMain = await fetchLatestMainPipeline(r.workspace, r.repo, cfg.mainBranch);
    if (latestMain && latestMain.uuid !== r.lastReportedMainPipeline) {
      const lookup = await sendBridgeMessage<{ tests?: Array<{ identifier: string }> }>(
        {
          type: 'lookup.safeguards',
          sentAt: new Date().toISOString(),
          payload: { repo: r.repoRef },
        },
        cfg,
      );
      const watchedIds = new Set((lookup.data?.tests ?? []).map((t) => t.identifier));
      if (watchedIds.size > 0) {
        const steps = await fetchPipelineSteps(r.workspace, r.repo, latestMain.uuid);
        if (steps && !steps.some((s) => /^Close Call replay/i.test(s.name))) {
          let totalCases = 0;
          let passedCases = 0;
          let skippedCases = 0;
          let unwatchedFailureCount = 0;
          let complete = true;
          const matchingCases: Array<{
            id: string;
            status: 'passed' | 'failed' | 'skipped' | 'error';
          }> = [];
          for (const step of steps) {
            const cases = await fetchStepTestCases(r.workspace, r.repo, latestMain.uuid, step.uuid);
            if (cases === null) {
              complete = false;
              break;
            }
            totalCases += cases.length;
            for (const c of cases) {
              if (c.status === 'passed') passedCases += 1;
              else if (c.status === 'skipped') skippedCases += 1;
              if (watchedIds.has(c.id)) {
                matchingCases.push(c);
              } else if (c.status === 'failed' || c.status === 'error') {
                unwatchedFailureCount += 1;
              }
            }
          }
          if (complete && passedCases === 0 && skippedCases === 0) {
            let logTotal = 0;
            let logPassed = 0;
            let logUnwatchedFailures = 0;
            const logMatching: Array<{
              id: string;
              status: 'passed' | 'failed' | 'skipped' | 'error';
            }> = [];
            for (const step of steps) {
              const summary = await fetchStepJunitSummary(r.workspace, r.repo, latestMain.uuid, step.uuid);
              if (!summary) continue;
              const failSet = new Set(summary.failedTests);
              logTotal += summary.testsSelected.length;
              for (const id of summary.testsSelected) {
                const failed = failSet.has(id);
                if (!failed) logPassed += 1;
                if (watchedIds.has(id)) {
                  logMatching.push({ id, status: failed ? 'failed' : 'passed' });
                } else if (failed) {
                  logUnwatchedFailures += 1;
                }
              }
            }
            if (logTotal > 0) {
              totalCases = logTotal;
              passedCases = logPassed;
              skippedCases = 0;
              unwatchedFailureCount = logUnwatchedFailures;
              matchingCases.length = 0;
              matchingCases.push(...logMatching);
            }
          }
          if (complete) {
            const recoveredBuildState =
              latestMain.resultName === 'SUCCESSFUL' ||
              latestMain.resultName === 'FAILED' ||
              latestMain.resultName === 'STOPPED'
                ? latestMain.resultName
                : undefined;
            const res = await sendBridgeMessage(
              {
                type: 'report.test_report',
                sentAt: new Date().toISOString(),
                payload: {
                  repo: r.repoRef,
                  branch: cfg.mainBranch,
                  commit: latestMain.commitSha || 'unknown',
                  pipelineUuid: latestMain.uuid,
                  totalCases,
                  cases: matchingCases,
                  passedCases,
                  skippedCases,
                  unwatchedFailureCount,
                  isConfiguredMainBranch: true,
                  ...(recoveredBuildState ? { buildState: recoveredBuildState } : {}),
                },
              },
              cfg,
            );
            if (res.ok) {
              recoveredBuilds += 1;
              await rememberTrackedRepo({
                ...r,
                lastReportedMainPipeline: latestMain.uuid,
              });
            }
          }
        }
      }
    }
  }

  return { ok: true, recoveredReplays, recoveredBuilds };
}
