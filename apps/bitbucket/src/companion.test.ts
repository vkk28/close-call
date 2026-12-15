import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchChangedFiles, fetchStepTestCases } from './bitbucketApi';
import { loadCompanionConfig, saveCompanionConfig } from './bridgeClient';
import { onBuildStatus, onDailyScheduled, onPush, resolverHandler, settingsHandler } from './index';

const fakes = vi.hoisted(() => ({
  asViewer: vi.fn(),
  asApp: vi.fn(),
  send: vi.fn(),
  store: new Map<string, unknown>(),
}));
vi.mock('@forge/api', () => ({
  default: {
    asUser: () => ({ requestBitbucket: fakes.asViewer }),
    asApp: () => ({ requestBitbucket: fakes.asApp }),
  },
  fetch: fakes.send,
  route: (parts: TemplateStringsArray, ...values: string[]) => String.raw(parts, ...values),
}));
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: (key: string) => fakes.store.get(key),
    getSecret: (key: string) => fakes.store.get(key),
    setSecret: (key: string, value: unknown) => fakes.store.set(key, value),
  },
}));

const config = {
  bridgeUrl: 'https://sample.webtrigger.atlassian.app/public/test',
  bridgeSecret: 'v'.repeat(43),
  mainBranch: 'main',
  replayEnabled: true,
};
const principal = { principal: { accountId: 'viewer' } };
const context = { workspaceId: '{workspace}', extension: { repository: { uuid: '{repo}' }, pullRequest: { id: 23 } } };
const card = () => resolverHandler({ context, call: { functionKey: 'getPrCardData' } }, principal);
const response = (data: unknown, status = 200) => ({ ok: status === 200, status, json: async () => data });
const sent = () => fakes.send.mock.calls.map(([, options]) => JSON.parse(options.body));
const event = {
  repository: { uuid: '{repo}', slug: 'repo' },
  workspace: { uuid: '{workspace}' },
  buildStatus: { state: 'SUCCESSFUL', refName: 'main', key: 'pipeline', commit: { hash: 'abc1234' } },
};

beforeEach(() => {
  fakes.store.clear();
  vi.resetAllMocks();
});

describe('Bitbucket bridge settings', () => {
  it('isolates admin actions from the PR handler and checks the runtime principal', async () => {
    const request = { context, call: { functionKey: 'saveBridgeSettings', payload: config } };
    await expect(resolverHandler(request, principal)).rejects.toThrow(/no definition/i);
    await expect(settingsHandler(request)).rejects.toThrow(/sign in/i);
    expect(fakes.store.size).toBe(0);
    expect(await settingsHandler(request, principal)).toEqual({ saved: true });
    const result = await settingsHandler({ context, call: { functionKey: 'getBridgeSettings' } }, principal);
    expect(result).toEqual({ configured: true, bridgeUrl: config.bridgeUrl, mainBranch: 'main', replayEnabled: true });
  });

  it('rejects foreign endpoints, missing secrets, invalid branches and implicit secret reuse on URL change', async () => {
    for (const invalid of [
      { bridgeUrl: 'https://example.org/public/test' },
      { bridgeUrl: 'https://sample.webtrigger.atlassian.app.invalid/public/test' },
      { bridgeUrl: 'https://secret@sample.webtrigger.atlassian.app/public/test' },
      { bridgeSecret: '' }, { bridgeSecret: 'short' }, { mainBranch: '  ' },
    ]) {
      expect(await saveCompanionConfig({ ...config, ...invalid })).toBe(false);
    }
    expect(fakes.store.size).toBe(0);
    await saveCompanionConfig(config);
    expect(await saveCompanionConfig({ ...config, bridgeUrl: config.bridgeUrl + '2', bridgeSecret: '' })).toBe(false);
    expect(await saveCompanionConfig({ ...config, bridgeSecret: '', mainBranch: 'release/1' })).toBe(true);
    expect(await loadCompanionConfig()).toEqual({ ...config, mainBranch: 'release/1' });
  });

  it('reads legacy settings and refuses an unsupported legacy target', async () => {
    fakes.store.set('cc.bridge.secret', config.bridgeSecret);
    fakes.store.set('cc.bridge.url', config.bridgeUrl);
    expect(await loadCompanionConfig()).toEqual(config);
    fakes.store.set('cc.bridge.url', 'https://example.org');
    expect(await loadCompanionConfig()).toBeNull();
  });
});

describe('Bitbucket PR card', () => {
  it('uses the viewer on every page and checks both paths of renames', async () => {
    expect(await card()).toEqual({ state: 'unconfigured' });
    await saveCompanionConfig(config);
    fakes.asViewer.mockResolvedValueOnce(response({ full_name: 'ws/repo' }))
      .mockResolvedValueOnce(response({ values: [{ old: { path: 'old.py' }, new: { path: 'new.py' } }], next: '?page=2' }))
      .mockResolvedValueOnce(response({ values: [{ new: { path: 'more.py' } }] }));
    const data = { closeCallCount: 0, openHoleCount: 0, protectionLostCount: 0, matchingChallengeCount: 0 };
    fakes.send.mockResolvedValueOnce(response(data));
    expect(await card()).toEqual({ state: 'ready', data });
    expect(fakes.asViewer.mock.calls[2]?.[0]).toContain('pullrequests/23/diffstat?pagelen=100&page=2');
    expect(fakes.asApp).not.toHaveBeenCalled();
    expect(sent()[0].payload).toEqual({ repo: 'ws/repo', changedFiles: ['new.py', 'old.py', 'more.py'] });
  });

  it('does not send a lookup if the viewer cannot read the PR, or a page is incomplete', async () => {
    await saveCompanionConfig(config);
    fakes.asViewer.mockResolvedValueOnce(response({ full_name: 'ws/repo' })).mockResolvedValueOnce(response({}, 403));
    expect(await card()).toEqual({ state: 'unavailable' });
    expect(fakes.send).not.toHaveBeenCalled();
    fakes.asViewer.mockResolvedValueOnce(response({ values: [], size: 10 }));
    expect(await fetchChangedFiles('w', 'r', { prId: '3' })).toBeNull();
  });

  it('distinguishes setup from invalid, refused and unreachable bridge replies', async () => {
    await saveCompanionConfig(config);
    fakes.asViewer.mockResolvedValue(response({ full_name: 'ws/repo', values: [] }));
    fakes.send.mockResolvedValueOnce(response({ error: 'invalid' }, 401))
      .mockResolvedValueOnce(response({})).mockRejectedValueOnce(new Error('Network error'));
    for (let i = 0; i < 3; i++) expect(await card()).toEqual({ state: 'unavailable' });
  });
});

describe('Bitbucket report integrity', () => {
  beforeEach(async () => {
    await saveCompanionConfig(config);
    fakes.asApp.mockResolvedValueOnce(response({ full_name: 'ws/repo' }));
    fakes.send.mockResolvedValue(response({ tests: [{ identifier: 'class::watched' }] }));
  });

  it('reads all steps and test pages, forwards only watched test identifiers, and preserves ordinary build state and unwatched failure counts', async () => {
    fakes.asApp.mockResolvedValueOnce(response({ values: [{ uuid: 'step1' }], next: '?page=2' }))
      .mockResolvedValueOnce(response({ values: [{ uuid: 'step2' }] }))
      .mockResolvedValueOnce(response({ values: [] }))
      .mockResolvedValueOnce(response({ values: [{ name: 'other', status: 'FAILED' }], next: '?page=2' }))
      .mockResolvedValueOnce(response({ values: [{ name: 'watched', class_name: 'class', result: 'PASSED' }] }));
    await onBuildStatus({ ...event, buildStatus: { ...event.buildStatus, state: 'FAILED' } });
    expect(sent().at(-1)).toMatchObject({
      type: 'report.test_report',
      payload: {
        repo: 'ws/repo',
        totalCases: 2,
        cases: [{ id: 'class::watched', status: 'passed' }],
        passedCases: 1,
        skippedCases: 0,
        unwatchedFailureCount: 1,
        buildState: 'FAILED',
        isConfiguredMainBranch: true,
      },
    });
  });

  it('never issues a partial report and never infers main from a missing branch', async () => {
    fakes.asApp.mockResolvedValueOnce(response({ values: [{ uuid: 's1' }, { uuid: 's2' }] }))
      .mockResolvedValueOnce(response({ values: [{ name: 'other', status: 'FAILED' }] }))
      .mockResolvedValueOnce(response({}, 403));
    await onBuildStatus(event);
    expect(sent().map((e) => e.type)).toEqual(['signal.build_status', 'lookup.safeguards']);
    fakes.asApp.mockResolvedValueOnce(response({ full_name: 'ws/repo' }));
    await onBuildStatus({ ...event, buildStatus: { ...event.buildStatus, refName: undefined } });
    expect(fakes.send).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed, partial, cyclic and unknown test results', async () => {
    fakes.asApp.mockReset();
    for (const data of [
      {}, { values: [{ name: 'test' }] }, { values: [{ name: 'test', status: 'UNKNOWN' }] },
      { values: [], next: '?page=1' }, { values: [null] },
    ]) {
      fakes.asApp.mockResolvedValueOnce(response(data));
      expect(await fetchStepTestCases('w','r','p','s')).toBeNull();
    }
  });

  it('uses Forge push metadata, sends both changed paths and ignores non-main pushes', async () => {
    fakes.asApp.mockResolvedValueOnce(response({ values: [{ new: { path: 'new.py' }, old: { path: 'old.py' } }] }));
    await onPush({ ...event, push: { mainbranch: true, ref: 'main', before: 'abcd', after: 'defg' } });
    expect(sent().at(-1)).toMatchObject({ type: 'lookup.relevance', payload: { repo: 'ws/repo', commit: 'defg', changedPaths: ['new.py', 'old.py'] } });
    expect(fakes.asApp.mock.calls[1]?.[0]).toContain('/diffstat/defg..abcd');
    fakes.asApp.mockResolvedValueOnce(response({ full_name: 'ws/repo' }));
    await onPush({ ...event, push: { mainbranch: false, ref: 'feature', after: 'defg' } });
    expect(fakes.send).toHaveBeenCalledTimes(2);
  });

  it('collects custom close-call-replay steps onBuildStatus and sends signed report.replay_result', async () => {
    // Pipeline steps for close-call-replay custom pipeline
    fakes.asApp
      .mockResolvedValueOnce(
        response({
          values: [
            { uuid: 'st-corr', name: 'Close Call replay: corrected', state: { result: { name: 'SUCCESSFUL' } } },
            { uuid: 'st-orig', name: 'Close Call replay: original', state: { result: { name: 'FAILED' } } },
            { uuid: 'st-over', name: 'Close Call replay: overcorrection', state: { result: { name: 'FAILED' } } },
          ],
        }),
      )
      // Pipeline details (variables with CC_RUN_ID)
      .mockResolvedValueOnce(
        response({
          uuid: 'pipeline',
          target: { commit: { hash: 'abc1234' }, selector: { pattern: 'close-call-replay' } },
          variables: [{ key: 'CC_RUN_ID', value: '01RUN_REPLAY_1' }],
        }),
      )
      // Step test cases: corrected passes, original fails, overcorrection fails
      .mockResolvedValueOnce(
        response({ values: [{ name: 'test_retry', class_name: 'Ops', status: 'PASSED' }] }),
      )
      .mockResolvedValueOnce(
        response({ values: [{ name: 'test_retry', class_name: 'Ops', status: 'FAILED' }] }),
      )
      .mockResolvedValueOnce(
        response({ values: [] }), // patchDidNotApply detection when non-corrected step has 0 test cases
      );

    await onBuildStatus(event);
    expect(sent().some((m) => m.type === 'signal.build_status')).toBe(false);
    const replayMsg = sent().find((m) => m.type === 'report.replay_result');
    expect(replayMsg).toBeDefined();
    expect(replayMsg.payload).toMatchObject({
      runId: '01RUN_REPLAY_1',
      repo: 'ws/repo',
      commit: 'abc1234',
      pipelineUuid: 'pipeline',
    });
    expect(replayMsg.payload.steps).toEqual([
      {
        versionKey: 'corrected',
        path: 'normal',
        patchDidNotApply: false,
        errorOrTimeout: false,
        testsSelected: ['Ops::test_retry'],
        failedTests: [],
      },
      {
        versionKey: 'original',
        path: 'normal',
        patchDidNotApply: false,
        errorOrTimeout: false,
        testsSelected: ['Ops::test_retry'],
        failedTests: ['Ops::test_retry'],
      },
      {
        versionKey: 'overcorrection',
        path: 'normal',
        patchDidNotApply: true,
        errorOrTimeout: false,
        testsSelected: [],
        failedTests: [],
      },
    ]);
  });

  it('reports report.replay_started after triggering a replay pipeline on push and recovers missed pipelines onDailyScheduled', async () => {
    // 1. onPush triggers replay and reports report.replay_started
    fakes.send.mockReset();
    fakes.send
      .mockResolvedValueOnce(response({ files: [] })) // lookup.guardrail_files
      .mockResolvedValueOnce(
        response({ challengesToReplay: [{ challengeId: 'CH1', runId: 'RUN_PUSH_1' }] }),
      ) // lookup.relevance
      .mockResolvedValueOnce(response({ accepted: true })); // report.replay_started

    fakes.asApp
      .mockResolvedValueOnce(response({ values: [{ new: { path: 'ledger.py' } }] })) // diffstat
      .mockResolvedValueOnce(response({ uuid: '{triggered-pipe-1}' })); // triggerReplayPipeline POST

    await onPush({ ...event, push: { mainbranch: true, ref: 'main', before: 'a111', after: 'b222' } });
    expect(sent().map((m) => m.type)).toEqual([
      'lookup.guardrail_files',
      'lookup.relevance',
      'report.replay_started',
    ]);
    expect(sent()[2].payload).toMatchObject({
      runId: 'RUN_PUSH_1',
      repo: 'ws/repo',
      commit: 'b222',
      pipelineUuid: '{triggered-pipe-1}',
    });

    // 2. onDailyScheduled recovers BOTH a missed pending custom replay AND a missed main-branch test report
    fakes.store.set('cc.bridge.trackedRepos.v1', [
      { workspace: '{workspace}', repo: '{repo}', repoRef: 'ws/repo', lastReportedMainPipeline: '{old-main}' },
    ]);
    fakes.send.mockReset();
    fakes.send
      .mockResolvedValueOnce(
        response({
          pendingReplays: [
            {
              runId: 'RUN_RECOVER_1',
              challengeId: 'CH1',
              commitSha: 'c333',
              pipelineUuid: '{pipe-rec-1}',
            },
          ],
        }),
      ) // lookup.pending_replays
      .mockResolvedValueOnce(response({ accepted: true })) // report.replay_result
      .mockResolvedValueOnce(response({ tests: [{ identifier: 'Ops::test_retry' }] })) // lookup.safeguards
      .mockResolvedValueOnce(response({ accepted: true })); // report.test_report

    fakes.asApp.mockReset();
    fakes.asApp
      // fetchRecentPipelines for replay recovery
      .mockResolvedValueOnce(
        response({
          values: [
            {
              uuid: '{pipe-rec-1}',
              state: { name: 'COMPLETED' },
              target: { commit: { hash: 'c333' }, selector: { pattern: 'close-call-replay' } },
              variables: [{ key: 'CC_RUN_ID', value: 'RUN_RECOVER_1' }],
            },
          ],
        }),
      )
      // fetchPipelineSteps for {pipe-rec-1}
      .mockResolvedValueOnce(
        response({
          values: [
            { uuid: 'rs1', name: 'Close Call replay: corrected', state: { result: { name: 'SUCCESSFUL' } } },
          ],
        }),
      )
      // fetchStepTestCases for rs1
      .mockResolvedValueOnce(
        response({ values: [{ name: 'test_retry', class_name: 'Ops', status: 'PASSED' }] }),
      )
      // fetchLatestMainPipeline for normal-build recovery
      .mockResolvedValueOnce(
        response({
          values: [
            {
              uuid: '{pipe-main-new}',
              state: { name: 'COMPLETED' },
              target: { ref_name: 'main', commit: { hash: 'd444' } },
            },
          ],
        }),
      )
      // fetchPipelineSteps for {pipe-main-new}
      .mockResolvedValueOnce(response({ values: [{ uuid: 'ms1', name: 'Run pytest' }] }))
      // fetchStepTestCases for ms1
      .mockResolvedValueOnce(
        response({ values: [{ name: 'test_retry', class_name: 'Ops', status: 'PASSED' }] }),
      );

    const summary = await onDailyScheduled();
    expect(summary).toEqual({ ok: true, recoveredReplays: 1, recoveredBuilds: 1 });
    expect(sent().map((m) => m.type)).toEqual([
      'lookup.pending_replays',
      'report.replay_result',
      'lookup.safeguards',
      'report.test_report',
    ]);
  });

  it('resolves real pipeline UUID from buildStatus.url / recent pipelines when buildStatus.key is not a UUID', async () => {
    fakes.asApp
      // Initial fetchPipelineSteps(key="-98765") returns 404 (not a UUID)
      .mockResolvedValueOnce(response({}, 404))
      // fetchRecentPipelines matches build_number 7 -> {real-pipe-uuid-7}
      .mockResolvedValueOnce(
        response({
          values: [
            {
              uuid: '{real-pipe-uuid-7}',
              build_number: 7,
              state: { name: 'COMPLETED' },
              target: {
                ref_name: 'main',
                commit: { hash: 'abc1234' },
                selector: { type: 'custom', pattern: 'close-call-replay' },
              },
              variables: [{ key: 'CC_RUN_ID', value: '01RUN_LIVE_7' }],
            },
          ],
        }),
      )
      // fetchPipelineSteps for {real-pipe-uuid-7}
      .mockResolvedValueOnce(
        response({
          values: [
            { uuid: 'st-corr', name: 'Close Call replay: corrected', state: { result: { name: 'SUCCESSFUL' } } },
          ],
        }),
      )
      // fetchPipelineDetails for {real-pipe-uuid-7}
      .mockResolvedValueOnce(
        response({
          uuid: '{real-pipe-uuid-7}',
          build_number: 7,
          target: { commit: { hash: 'abc1234' }, selector: { type: 'custom', pattern: 'close-call-replay' } },
          variables: [{ key: 'CC_RUN_ID', value: '01RUN_LIVE_7' }],
        }),
      )
      // fetchStepTestCases for st-corr
      .mockResolvedValueOnce(
        response({ values: [{ name: 'test_retry', class_name: 'Ops', status: 'PASSED' }] }),
      );

    await onBuildStatus({
      ...event,
      buildStatus: {
        state: 'SUCCESSFUL',
        refName: 'main',
        key: '-98765',
        url: 'https://bitbucket.org/ws/repo/pipelines/results/7',
        commit: { hash: 'abc1234' },
      },
    });

    // Replay pipeline resolved from raw key "-98765" must NEVER emit an ordinary signal.build_status
    expect(sent().some((m) => m.type === 'signal.build_status')).toBe(false);
    const replayMsg = sent().find((m) => m.type === 'report.replay_result');
    expect(replayMsg).toBeDefined();
    expect(replayMsg.payload).toMatchObject({
      runId: '01RUN_LIVE_7',
      repo: 'ws/repo',
      commit: 'abc1234',
      pipelineUuid: '{real-pipe-uuid-7}',
    });
  });

  it('falls back to CLOSE_CALL_JUNIT_SUMMARY in step logs when Bitbucket test_reports/test_cases omits passed tests', async () => {
    // Normal main-branch build where all 4 tests pass so Bitbucket test_reports/test_cases returns []
    fakes.asApp
      .mockResolvedValueOnce(response({ values: [{ uuid: 'step-main-1', name: 'Run tests with JUnit report' }] }))
      .mockResolvedValueOnce(response({ values: [] })) // Bitbucket omits passed test cases
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          'pytest output...\nCLOSE_CALL_JUNIT_SUMMARY={"testsSelected":["class::watched","class::other"],"failedTests":[],"patchDidNotApply":false}\n',
      });

    await onBuildStatus(event);
    expect(sent().at(-1)).toMatchObject({
      type: 'report.test_report',
      payload: {
        repo: 'ws/repo',
        totalCases: 2,
        cases: [{ id: 'class::watched', status: 'passed' }],
      },
    });
  });

  it('extracts commit hashes when Forge push before/after fields are commit objects', async () => {
    fakes.asApp.mockResolvedValueOnce(response({ values: [{ new: { path: 'tests/test_operations.py' } }] }));
    await onPush({
      ...event,
      push: {
        mainbranch: true,
        ref: 'main',
        before: { hash: '1111aaaa' },
        after: { hash: '2222bbbb' },
        closed: false,
      },
    });
    expect(fakes.asApp.mock.calls[1]?.[0]).toContain('/diffstat/2222bbbb..1111aaaa');
    expect(sent().at(-1)).toMatchObject({
      type: 'lookup.relevance',
      payload: { repo: 'ws/repo', commit: '2222bbbb', changedPaths: ['tests/test_operations.py'] },
    });
  });

  it('Pre-freeze #2: suppresses unresolved raw keys and feature branches, preserves STOPPED and skipped counts in both event delivery and scheduled recovery', async () => {
    // 1. Unresolved raw build key "-12345" emits ZERO bridge status/reports
    fakes.asApp
      .mockResolvedValueOnce(response({}, 404)) // fetchPipelineSteps('-12345') fails
      .mockResolvedValueOnce(response({ values: [] })); // fetchRecentPipelines empty
    await onBuildStatus({
      ...event,
      buildStatus: { state: 'SUCCESSFUL', refName: 'main', key: '-12345', commit: { hash: 'sha_raw' } },
    });
    expect(sent()).toEqual([]);

    // 2. Feature branch on the same commit emits ZERO bridge status/reports
    fakes.asApp.mockResolvedValueOnce(response({ full_name: 'ws/repo' }));
    await onBuildStatus({
      ...event,
      buildStatus: { state: 'SUCCESSFUL', refName: 'feature/retry', key: '{pipe-feat}', commit: { hash: 'sha_raw' } },
    });
    expect(sent()).toEqual([]);

    // 3. Stopped ordinary main-branch pipeline with 1 passing test sends buildState: 'STOPPED'
    fakes.asApp
      .mockResolvedValueOnce(response({ full_name: 'ws/repo' }))
      .mockResolvedValueOnce(response({ values: [{ uuid: 'st-stop', name: 'Run tests' }] }))
      .mockResolvedValueOnce(
        response({ values: [{ name: 'watched', class_name: 'class', status: 'PASSED' }] }),
      );
    await onBuildStatus({
      ...event,
      buildStatus: { state: 'STOPPED', refName: 'main', key: '{pipe-stop}', commit: { hash: 'sha_stop' } },
    });
    expect(sent().at(-1)).toMatchObject({
      type: 'report.test_report',
      payload: {
        pipelineUuid: '{pipe-stop}',
        totalCases: 1,
        passedCases: 1,
        skippedCases: 0,
        buildState: 'STOPPED',
        isConfiguredMainBranch: true,
      },
    });

    // 4. Successful ordinary main-branch pipeline with 1 skipped test reports skippedCases: 1, passedCases: 0
    fakes.send.mockClear();
    fakes.asApp
      .mockResolvedValueOnce(response({ full_name: 'ws/repo' }))
      .mockResolvedValueOnce(response({ values: [{ uuid: 'st-skip', name: 'Run tests' }] }))
      .mockResolvedValueOnce(
        response({ values: [{ name: 'watched', class_name: 'class', status: 'SKIPPED' }] }),
      );
    await onBuildStatus({
      ...event,
      buildStatus: { state: 'SUCCESSFUL', refName: 'main', key: '{pipe-skip}', commit: { hash: 'sha_skip' } },
    });
    expect(sent().at(-1)).toMatchObject({
      type: 'report.test_report',
      payload: {
        pipelineUuid: '{pipe-skip}',
        totalCases: 1,
        passedCases: 0,
        skippedCases: 1,
        cases: [{ id: 'class::watched', status: 'skipped' }],
        buildState: 'SUCCESSFUL',
        isConfiguredMainBranch: true,
      },
    });

    // 5. Scheduled recovery also preserves STOPPED and skipped counts separately
    fakes.store.set('cc.bridge.trackedRepos.v1', [
      { workspace: '{workspace}', repo: '{repo}', repoRef: 'ws/repo', lastReportedMainPipeline: '{old}' },
    ]);
    fakes.send.mockReset();
    fakes.send
      .mockResolvedValueOnce(response({ pendingReplays: [] }))
      .mockResolvedValueOnce(response({ tests: [{ identifier: 'class::watched' }] }))
      .mockResolvedValueOnce(response({ accepted: true }));
    fakes.asApp.mockReset();
    fakes.asApp
      .mockResolvedValueOnce(
        response({
          values: [
            {
              uuid: '{pipe-rec-skip}',
              state: { name: 'COMPLETED', result: { name: 'SUCCESSFUL' } },
              target: { ref_name: 'main', commit: { hash: 'sha_rec_skip' } },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(response({ values: [{ uuid: 's-rec-1', name: 'Run pytest' }] }))
      .mockResolvedValueOnce(
        response({ values: [{ name: 'watched', class_name: 'class', status: 'SKIPPED' }] }),
      );

    const recSkip = await onDailyScheduled();
    expect(recSkip).toEqual({ ok: true, recoveredReplays: 0, recoveredBuilds: 1 });
    expect(sent().at(-1)).toMatchObject({
      type: 'report.test_report',
      payload: {
        pipelineUuid: '{pipe-rec-skip}',
        totalCases: 1,
        passedCases: 0,
        skippedCases: 1,
        buildState: 'SUCCESSFUL',
        isConfiguredMainBranch: true,
      },
    });

    // Scheduled recovery for STOPPED pipeline with 1 passing test
    fakes.send.mockReset();
    fakes.send
      .mockResolvedValueOnce(response({ pendingReplays: [] }))
      .mockResolvedValueOnce(response({ tests: [{ identifier: 'class::watched' }] }))
      .mockResolvedValueOnce(response({ accepted: true }));
    fakes.asApp.mockReset();
    fakes.asApp
      .mockResolvedValueOnce(
        response({
          values: [
            {
              uuid: '{pipe-rec-stop}',
              state: { name: 'COMPLETED', result: { name: 'STOPPED' } },
              target: { ref_name: 'main', commit: { hash: 'sha_rec_stop' } },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(response({ values: [{ uuid: 's-rec-2', name: 'Run pytest' }] }))
      .mockResolvedValueOnce(
        response({ values: [{ name: 'watched', class_name: 'class', status: 'PASSED' }] }),
      );

    const recStop = await onDailyScheduled();
    expect(recStop).toEqual({ ok: true, recoveredReplays: 0, recoveredBuilds: 1 });
    expect(sent().at(-1)).toMatchObject({
      type: 'report.test_report',
      payload: {
        pipelineUuid: '{pipe-rec-stop}',
        totalCases: 1,
        passedCases: 1,
        skippedCases: 0,
        buildState: 'STOPPED',
        isConfiguredMainBranch: true,
      },
    });
  });
});
