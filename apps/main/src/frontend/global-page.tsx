import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea,
  Textfield,
  useProductContext,
} from '@forge/react';
import { realtime } from '@forge/bridge';
import { invokeResolver } from './bridge';
import type {
  DemoStatusResponse,
  GetSettingsResponse,
  GuardrailItem,
  PreviewClassificationOutput,
  ReadinessResponse,
  RuleCheckResponse,
} from '@close-call/contracts';

function DevConsole() {
  const [resolverName, setResolverName] = useState('getGraphHealth');
  const [jsonInput, setJsonInput] = useState('{}');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);

  const handleRun = async () => {
    setRunning(true);
    try {
      const parsed = jsonInput.trim() ? JSON.parse(jsonInput) : {};
      const res = await invokeResolver('devInvoke', {
        resolver: resolverName.trim(),
        payload: parsed,
      });
      setOutput(JSON.stringify(res, null, 2));
    } catch {
      setOutput('Request failed. Check the resolver, permissions and input.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <Box padding="space.200">
      <Stack space="space.150">
        <Heading as="h4">Developer console (development environment only)</Heading>
        <Label labelFor="cc-dev-resolver">Resolver name</Label>
        <Textfield
          id="cc-dev-resolver"
          value={resolverName}
          onChange={(e) => setResolverName(e.target.value)}
        />
        <Label labelFor="cc-dev-input">JSON input</Label>
        <TextArea
          id="cc-dev-input"
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
        />
        <Button appearance="primary" onClick={handleRun} isDisabled={running}>
          {running ? 'Running...' : 'Run'}
        </Button>
        {output ? <CodeBlock language="json" text={output} /> : null}
      </Stack>
    </Box>
  );
}

type Aggregate = {
  enoughData: boolean;
  totalRecordedCloseCalls: number | null;
  byFaultVector: Array<{ name: string; count: number }>;
  bySaveLayer: Array<{ name: string; count: number }>;
  notice: string;
};
type Usage = {
  today: Record<'small' | 'large', { calls: number; inputTokens: number; outputTokens: number }>;
  caps: Record<'small' | 'large', number>;
};
type Job = { jobId: string; channel?: string; realtimeToken?: string | null };
type BackfillState = {
  status: string;
  progress: {
    processedIssues: number;
    suggestionsCreated: number;
    completed: number;
    total: number;
    budgetStopped: boolean;
  };
};

function readCap(value: string, max: number) {
  return /^\d+$/.test(value.trim()) && Number(value) <= max ? Number(value) : null;
}

export function GlobalSettingsApp() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = React.useRef(false);
  const [confirmRotation, setConfirmRotation] = useState(false);
  const [caseInput, setCaseInput] = useState<Record<string, string>>({});
  const [job, setJob] = useState<Job | null>(null);
  const [delayed, setDelayed] = useState(false);
  const [progress, setProgress] = useState<BackfillState | null>(null);
  const [ruleJob, setRuleJob] = useState<Job | null>(null);
  const ctx = useProductContext();
  const isDev = ctx?.environmentType === 'DEVELOPMENT';

  const [demo, setDemo] = useState<DemoStatusResponse | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState('');
  const [settings, setSettings] = useState<GetSettingsResponse | null>(null);
  const [guardrails, setGuardrails] = useState<GuardrailItem[]>([]);
  const [ruleChecks, setRuleChecks] = useState<Record<string, RuleCheckResponse | null>>({});
  const [bridgeCfg, setBridgeCfg] = useState<{
    webTriggerUrl: string | null;
    secretConfigured: boolean;
  } | null>(null);
  const [rotatedSecret, setRotatedSecret] = useState<string | null>(null);
  const [crossTeam, setCrossTeam] = useState<Aggregate | null>(null);
  const [llmUsage, setLlmUsage] = useState<Usage | null>(null);
  const [graphHealth, setGraphHealth] = useState<
    Array<{ jobKey: string; healthy: boolean; checkedAt: string }>
  >([]);
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);

  // Try box (Classifier preview)
  const [tryText, setTryText] = useState(
    'good catch, this would have refunded every order twice in src/payment-client/retry.ts',
  );
  const [tryResult, setTryResult] = useState<PreviewClassificationOutput | null>(null);

  // Backfill
  const [backfillProjects, setBackfillProjects] = useState('');

  // Settings edit
  const [smallCap, setSmallCap] = useState('500');
  const [largeCap, setLargeCap] = useState('50');
  const [cypherKey, setCypherKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const validBudget = readCap(smallCap, 100000) !== null && readCap(largeCap, 10000) !== null;
  const execute = async (work: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch {
      setNotice(null);
      setError(
        'Could not complete this action. Check your inputs and permissions, then refresh the status before retrying.',
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const loadAll = async () => {
    setError(null);
    try {
      const access = await invokeResolver<{ isAdmin: boolean }>('getAdminAccess');
      setAdmin(access.isAdmin);
      if (!access.isAdmin) return;
      const [d, s, g, b, c, u, h, r] = await Promise.all([
        invokeResolver<DemoStatusResponse>('getDemoStatus'),
        invokeResolver<GetSettingsResponse>('getSettings', { scopeKey: 'site' }),
        invokeResolver<GuardrailItem[]>('getGuardrails', {}),
        invokeResolver<{ webTriggerUrl: string | null; secretConfigured: boolean }>(
          'getBridgeConfig',
        ),
        invokeResolver<Aggregate>('getCrossTeamView'),
        invokeResolver<Usage>('getLlmUsage'),
        invokeResolver<Array<{ jobKey: string; healthy: boolean; checkedAt: string }>>(
          'getGraphHealth',
        ),
        invokeResolver<ReadinessResponse>('getReadinessStatus').catch(() => null),
      ]);
      setDemo(d);
      setSettings(s);
      setSmallCap(String(s.values.llmDailyCallsSmall));
      setLargeCap(String(s.values.llmDailyCallsLarge));
      setCypherKey(s.values.graphSharedRepoQueryKey);
      setGuardrails(g ?? []);
      if (g && g.length > 0) {
        const rcEntries = await Promise.all(
          g.map(async (gr) => {
            const rc = await invokeResolver<RuleCheckResponse | null>('getRuleCheck', {
              guardrailId: gr.id,
            }).catch(() => null);
            return [gr.id, rc] as const;
          }),
        );
        setRuleChecks(Object.fromEntries(rcEntries));
      } else {
        setRuleChecks({});
      }
      setBridgeCfg(b);
      setCrossTeam(c);
      setLlmUsage(u);
      setGraphHealth(h ?? []);
      setReadiness(r ?? null);
    } catch {
      setSettings(null);
      setError(
        'Could not load settings yet. On a new installation, first-time database setup may still be finishing — wait a few seconds and retry, or check your Jira access.',
      );
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleLoadDemo = async () => {
    setNotice('Creating labeled demo projects and work items…');
    const res = await invokeResolver<DemoStatusResponse>('loadDemo', { mode: 'create_new' });
    setDemo(res);
    setNotice(
      res.activeBatch?.status === 'ready' ? 'Demo workspace ready.' : 'Preparing demo history…',
    );
    if (res.activeBatch?.status === 'ready') await loadAll();
  };

  const handleResetDemo = async () => {
    if (!demo?.activeBatch) return;
    await invokeResolver('resetDemo', {
      batchId: demo.activeBatch.id,
      deleteAddedComments: false,
      confirmedDeleteComments: false,
    });
    setNotice('Demo workspace reset to starting state.');
    await loadAll();
  };

  const handleRemoveDemo = async () => {
    if (!demo?.activeBatch) return;
    setError(null);
    try {
      await invokeResolver('removeDemo', {
        batchId: demo.activeBatch.id,
        confirmBatchName: removeConfirm.trim(),
      });
      setRemoveConfirm('');
      setNotice('Demo workspace batch removed.');
      await loadAll();
    } catch {
      await loadAll();
      setError(
        'Could not finish removing the demo. Check the batch status and your permissions before retrying.',
      );
    }
  };

  const handleTryBox = async () => {
    setTryResult(null);
    const res = await invokeResolver<PreviewClassificationOutput>('previewClassification', {
      text: tryText,
    });
    setTryResult(res);
  };

  const handleApproveGuardrail = async (gr: GuardrailItem) => {
    await invokeResolver('approveGuardrail', {
      guardrailId: gr.id,
      expectedTextHash: gr.textHash,
    });
    setNotice(`Approved guardrail ${gr.tag}.`);
    await loadAll();
  };

  const demoStatus = demo?.activeBatch?.status;
  const pendingDemo =
    demoStatus === 'loading' || demoStatus === 'resetting' || demoStatus === 'removing';
  useEffect(() => {
    if (!pendingDemo) return;
    let disposed = false;
    let tick = 0;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const result = await invokeResolver<DemoStatusResponse>('getDemoStatus');
        if (disposed) return;
        setDemo(result);
        if (result.activeBatch?.status !== demoStatus) {
          setNotice(result.activeBatch?.status === 'ready' ? 'Demo workspace ready.' : null);
          await loadAll();
          return;
        }
      } catch {
        /* Retry transient status failures during setup. */
      }
      if (!disposed && ++tick < 40) timer = setTimeout(refresh, 3000);
      else if (!disposed)
        setNotice('Setup is taking longer than expected. Refresh status to check again.');
    };
    timer = setTimeout(refresh, 2000);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [demoStatus]);

  const activeRules = Object.entries(ruleChecks)
    .filter(([, rc]) => rc && (rc.status === 'queued' || rc.status === 'running'))
    .map(([id]) => id)
    .join(',');

  // Signed Realtime events wake up an authoritative read. Polling covers missed
  // notifications and jobs that finish before subscription attaches.
  useEffect(() => {
    if (!job && !activeRules) {
      setDelayed(false);
      return;
    }
    let disposed = false;
    let loading = false;
    const subscriptions: Array<() => Promise<void>> = [];
    const refresh = async () => {
      if (disposed || loading) return;
      loading = true;
      try {
        if (job) {
          const next = await invokeResolver<BackfillState>('getJob', { jobId: job.jobId });
          if (disposed) return;
          if (next) setProgress(next);
          if (next?.status === 'done' || next?.status === 'failed') setJob(null);
        }
        for (const grId of activeRules.split(',').filter(Boolean)) {
          const rc = await invokeResolver<RuleCheckResponse | null>('getRuleCheck', {
            guardrailId: grId,
          });
          if (disposed) return;
          if (rc) setRuleChecks((prev) => ({ ...prev, [grId]: rc }));
        }
        if (!disposed) setDelayed(false);
      } catch {
        if (!disposed) setDelayed(true);
      } finally {
        loading = false;
      }
    };
    for (const stream of [job, activeRules ? ruleJob : null]) {
      if (!stream?.channel || !stream.realtimeToken) continue;
      void realtime
        .subscribeGlobal(stream.channel, () => void refresh(), { token: stream.realtimeToken })
        .then((subscription) => {
          if (disposed) void subscription.unsubscribe().catch(() => undefined);
          else subscriptions.push(() => subscription.unsubscribe());
        })
        .catch(() => undefined);
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      disposed = true;
      clearInterval(timer);
      for (const unsubscribe of subscriptions) void unsubscribe().catch(() => undefined);
    };
  }, [activeRules, job, ruleJob]);

  const handleStartRuleCheck = async (gr: GuardrailItem) => {
    const guardrailId = gr.id;
    let cases: unknown;
    if (!gr.isDemo) {
      try {
        cases = JSON.parse(caseInput[guardrailId] ?? '');
      } catch {
        cases = null;
      }
      if (!Array.isArray(cases) || cases.length < 1 || cases.length > 20) {
        setError('Enter a JSON array with 1 to 20 labeled cases, following the example.');
        return;
      }
    }
    if (!gr.isDemo) await invokeResolver('saveRuleCheckCases', { guardrailId, cases });
    const startRes = await invokeResolver<Job & { ruleCheckId: string }>('startRuleCheck', {
      guardrailId,
      cases,
    });
    setCaseInput((prev) => ({ ...prev, [guardrailId]: '' }));
    setRuleJob(startRes);
    const rc = await invokeResolver<RuleCheckResponse>('getRuleCheck', {
      ruleCheckId: startRes.ruleCheckId,
    });
    setRuleChecks((prev) => ({ ...prev, [guardrailId]: rc }));
    setNotice('Rule check submitted to the reference reviewer.');
  };

  const handleSaveSettings = async () => {
    await invokeResolver('updateSettings', {
      scopeKey: 'site',
      values: {
        llmDailyCallsSmall: readCap(smallCap, 100000),
        llmDailyCallsLarge: readCap(largeCap, 10000),
        graphSharedRepoQueryKey: cypherKey.trim(),
      },
    });
    setNotice('Settings saved.');
    await loadAll();
  };

  const handleRotateSecret = async () => {
    const res = await invokeResolver<{ webTriggerUrl: string | null; secret: string }>(
      'rotateBridgeSecret',
    );
    setConfirmRotation(false);
    setRotatedSecret(res.secret);
    await loadAll();
  };

  const handleStartBackfill = async () => {
    const keys = backfillProjects
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (keys.length === 0) return;
    const res = await invokeResolver<{
      jobId: string;
      channel?: string;
      realtimeToken?: string | null;
    }>('startBackfill', {
      projectKeys: keys,
      windowDays: 90,
    });
    setProgress(null);
    setJob(res);
    setNotice('Backfill queued. You can keep working while Jira is scanned.');
  };

  if (admin === false)
    return (
      <SectionMessage appearance="information" title="Jira administration required">
        <Text>
          Open Close Call in a project to review the defense map, or use the panel on a work item to
          report a close call. Ask a Jira administrator to manage site settings and demo data.
        </Text>
      </SectionMessage>
    );
  if (!settings)
    return error ? (
      <SectionMessage appearance="error">
        <Text>{error}</Text>
        <Button onClick={() => void execute(loadAll)} isDisabled={busy}>
          Retry
        </Button>
      </SectionMessage>
    ) : (
      <Text>Checking access and loading Close Call…</Text>
    );

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Heading as="h2">Close Call — Settings & Admin</Heading>

        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
            <Button isDisabled={busy} onClick={() => void execute(loadAll)}>
              Refresh status
            </Button>
          </SectionMessage>
        ) : null}
        {notice ? (
          <SectionMessage appearance="information">
            <Text>{notice}</Text>
          </SectionMessage>
        ) : null}
        {delayed && (
          <SectionMessage appearance="warning">
            <Text>Progress is temporarily unavailable. Retrying automatically.</Text>
          </SectionMessage>
        )}
        {settings?.llmBudgetExhausted ? (
          <SectionMessage appearance="warning" title="LLM daily budget exhausted">
            <Text>
              At least one tier has reached its daily limit. Detection uses rules only when the
              small tier is exhausted.
            </Text>
          </SectionMessage>
        ) : null}

        <Tabs id="cc-global-tabs">
          <TabList>
            <Tab>Demo workspace</Tab>
            <Tab>Try box</Tab>
            <Tab>Guardrails & rule checks</Tab>
            <Tab>Backfill & cross-team</Tab>
            <Tab>Settings & bridge</Tab>
            {isDev ? <Tab>Developer console</Tab> : null}
          </TabList>

          {/* 1. Demo workspace */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.150">
                <Text>
                  Load labeled sample projects (Billing, Checkout, Refunds, Analytics), Confluence
                  pages, 90-day Billing history, sample callbacks, and recorded replay runs.
                </Text>
                {demo?.activeBatch ? (
                  <Stack space="space.100">
                    <Inline space="space.100">
                      <Lozenge
                        appearance={
                          demoStatus === 'ready'
                            ? 'success'
                            : demoStatus === 'failed'
                              ? 'removed'
                              : 'inprogress'
                        }
                      >
                        {demo.activeBatch.status}
                      </Lozenge>
                      <Lozenge>Demo data v{demo.activeBatch.definitionVersion}</Lozenge>
                    </Inline>
                    <Text>
                      Projects: Billing ({demo.activeBatch.links.billingProjectKey ?? '—'}),
                      Checkout ({demo.activeBatch.links.checkoutProjectKey ?? '—'}), Refunds (
                      {demo.activeBatch.links.refundsProjectKey ?? '—'}), Analytics (
                      {demo.activeBatch.links.analyticsProjectKey ?? '—'})
                      {demo.activeBatch.links.confluenceSpaceKey
                        ? ` · Confluence space: ${demo.activeBatch.links.confluenceSpaceKey}`
                        : ''}
                    </Text>
                    {demoStatus === 'failed' && (
                      <SectionMessage appearance="error" title="Setup or cleanup was incomplete">
                        <Text>
                          Check project key availability and permissions. Remove the partial batch
                          before loading again.
                        </Text>
                      </SectionMessage>
                    )}
                    {demoStatus === 'ready' && (
                      <Text>
                        Start in Billing. Compare runs for the lost safeguard, try the sample
                        exercise, then open Callbacks in Refunds.
                      </Text>
                    )}
                    {demoStatus === 'ready' && !demo.activeBatch.links.confluenceSpaceKey && (
                      <Text>
                        No sample Confluence space was created. The Jira examples are available.
                      </Text>
                    )}
                    {demoStatus === 'ready' && ctx?.siteUrl
                      ? (() => {
                          const extMatch = String(ctx.localId ?? '').match(
                            /extension\/([^/]+)\/([^/]+)\//,
                          );
                          const appProjectUrl = (key: string) =>
                            extMatch?.[1] && extMatch?.[2]
                              ? `${ctx.siteUrl}/jira/software/projects/${key}/apps/${extMatch[1]}/${extMatch[2]}`
                              : `${ctx.siteUrl}/jira/software/projects/${key}/summary`;
                          return (
                            <Inline space="space.150" shouldWrap>
                              {demo.activeBatch.links.billingProjectKey ? (
                                <Link
                                  href={appProjectUrl(demo.activeBatch.links.billingProjectKey)}
                                  openNewTab
                                >
                                  Open Billing Defense Map (
                                  {demo.activeBatch.links.billingProjectKey})
                                </Link>
                              ) : null}
                              {demo.activeBatch.links.refundsProjectKey ? (
                                <Link
                                  href={appProjectUrl(demo.activeBatch.links.refundsProjectKey)}
                                  openNewTab
                                >
                                  Open Refunds Callbacks ({demo.activeBatch.links.refundsProjectKey}
                                  )
                                </Link>
                              ) : null}
                              {demo.activeBatch.links.liveIssueKey ? (
                                <Link
                                  href={`${ctx.siteUrl}/browse/${demo.activeBatch.links.liveIssueKey}`}
                                  openNewTab
                                >
                                  Open live work item ({demo.activeBatch.links.liveIssueKey})
                                </Link>
                              ) : null}
                              {demo.activeBatch.links.confluenceSpaceKey ? (
                                <Link
                                  href={`${ctx.siteUrl}/wiki/spaces/${demo.activeBatch.links.confluenceSpaceKey}`}
                                  openNewTab
                                >
                                  Open Confluence space ({demo.activeBatch.links.confluenceSpaceKey}
                                  )
                                </Link>
                              ) : null}
                            </Inline>
                          );
                        })()
                      : null}
                    <Inline space="space.100">
                      <Button
                        isDisabled={busy || (demoStatus !== 'ready' && demoStatus !== 'failed')}
                        onClick={() => void execute(handleResetDemo)}
                      >
                        Reset demo
                      </Button>
                      <Button isDisabled={busy} onClick={() => void execute(loadAll)}>
                        Refresh status
                      </Button>
                    </Inline>
                    <Label labelFor="cc-rm-confirm">
                      Type &ldquo;Close Call demo&rdquo; to remove all records in this batch
                    </Label>
                    <Inline space="space.100">
                      <Textfield
                        id="cc-rm-confirm"
                        value={removeConfirm}
                        onChange={(e) => setRemoveConfirm(e.target.value)}
                      />
                      <Button
                        appearance="danger"
                        isDisabled={
                          busy || pendingDemo || removeConfirm.trim() !== 'Close Call demo'
                        }
                        onClick={() => void execute(handleRemoveDemo)}
                      >
                        Remove demo
                      </Button>
                    </Inline>
                  </Stack>
                ) : (
                  <Button
                    appearance="primary"
                    isDisabled={busy}
                    onClick={() => void execute(handleLoadDemo)}
                  >
                    Load demo workspace
                  </Button>
                )}
              </Stack>
            </Box>
          </TabPanel>

          {/* 2. Try box */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.150">
                <Text>
                  Test how Close Call classifies a comment or short diff without saving anything.
                </Text>
                <Label labelFor="cc-try-input">Comment or diff text</Label>
                <TextArea
                  id="cc-try-input"
                  value={tryText}
                  onChange={(e) => setTryText(e.target.value)}
                />
                <Button
                  appearance="primary"
                  isDisabled={busy || !tryText.trim()}
                  onClick={() => void execute(handleTryBox)}
                >
                  Preview classification
                </Button>
                {tryResult ? (
                  <Stack space="space.100">
                    <Heading as="h4">
                      {tryResult.wouldSuggest ? 'Would suggest a close call' : 'No suggestion'}
                    </Heading>
                    <Text>
                      {tryResult.rulesOnly
                        ? 'Rules only'
                        : tryResult.classification
                          ? 'Model assessment'
                          : 'Pre-filter only'}
                    </Text>
                    {tryResult.classification ? (
                      <>
                        <Text>{tryResult.classification.consequence}</Text>
                        <Text>
                          {tryResult.classification.faultVectorKey} ·{' '}
                          {tryResult.classification.impactClass}
                        </Text>
                        <Text>{tryResult.classification.reason}</Text>
                      </>
                    ) : (
                      <Text>{tryResult.signals.join(', ') || 'No qualifying signals found.'}</Text>
                    )}
                  </Stack>
                ) : null}
              </Stack>
            </Box>
          </TabPanel>

          {/* 3. Guardrails & Rule checks */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.150">
                <Text>
                  Team-approved review rules for coding agents and AI reviewers. Approval binds to
                  the exact text hash; approving without a rule check grants no Demonstrated or
                  Observed credit.
                </Text>
                {guardrails.length === 0 ? (
                  <Text>No guardrails drafted yet.</Text>
                ) : (
                  guardrails.map((gr) => (
                    <Box key={gr.id} padding="space.150" backgroundColor="elevation.surface.sunken">
                      <Stack space="space.100">
                        <Inline space="space.100">
                          <Lozenge>{gr.tag}</Lozenge>
                          <Lozenge appearance={gr.status === 'approved' ? 'success' : 'moved'}>
                            {gr.status} (r{gr.revision})
                          </Lozenge>
                          {gr.isDemo ? <Lozenge>Demo data</Lozenge> : null}
                        </Inline>
                        <Text>{gr.text}</Text>
                        <Inline space="space.100">
                          {gr.status === 'draft' ? (
                            <Button
                              appearance="primary"
                              isDisabled={busy}
                              onClick={() => void execute(() => handleApproveGuardrail(gr))}
                            >
                              Approve exact text
                            </Button>
                          ) : null}
                          {!gr.isDemo && gr.status !== 'retired' && (
                            <Stack space="space.050">
                              <Label labelFor={'cases-' + gr.id}>
                                Labeled examples (JSON array, 1–20 cases)
                              </Label>
                              <Text>
                                Use de-identified examples only. The background job receives these
                                once. SQL keeps a fingerprint and scores.
                              </Text>
                              <CodeBlock
                                language="json"
                                text={JSON.stringify(
                                  [
                                    {
                                      id: '1',
                                      category: 'valid_retry',
                                      diffExcerpt: '+ retry(operationKey)',
                                      expectedBehavior: 'allow',
                                      labeledBy: 'team',
                                    },
                                  ],
                                  null,
                                  2,
                                )}
                              />
                              <TextArea
                                id={'cases-' + gr.id}
                                value={caseInput[gr.id] ?? ''}
                                onChange={(e) => {
                                  const value = e.target.value;
                                  setCaseInput((prev) => ({ ...prev, [gr.id]: value }));
                                }}
                              />
                            </Stack>
                          )}
                          {gr.status !== 'retired' && (
                            <Button
                              isDisabled={
                                busy ||
                                activeRules.split(',').includes(gr.id) ||
                                (!gr.isDemo && !caseInput[gr.id]?.trim())
                              }
                              onClick={() => void execute(() => handleStartRuleCheck(gr))}
                            >
                              Run rule check
                            </Button>
                          )}
                        </Inline>
                        {ruleChecks[gr.id] ? (
                          <Stack space="space.050">
                            <Inline space="space.100">
                              <Lozenge
                                appearance={
                                  ruleChecks[gr.id]!.verdict === 'improved'
                                    ? 'success'
                                    : ruleChecks[gr.id]!.verdict === 'no_improvement' ||
                                        ruleChecks[gr.id]!.verdict === 'trade_off'
                                      ? 'removed'
                                      : 'inprogress'
                                }
                              >
                                {ruleChecks[gr.id]!.verdict ?? ruleChecks[gr.id]!.status}
                              </Lozenge>
                              <Text>
                                {ruleChecks[gr.id]!.label} ({ruleChecks[gr.id]!.model})
                              </Text>
                              {ruleChecks[gr.id]!.status === 'queued' ||
                              ruleChecks[gr.id]!.status === 'running' ? (
                                <Button isDisabled={busy} onClick={() => void execute(loadAll)}>
                                  Refresh result
                                </Button>
                              ) : null}
                            </Inline>
                            {ruleChecks[gr.id]!.counts ? (
                              <Text>
                                Baseline caught {ruleChecks[gr.id]!.counts!.baseline.catches}/
                                {ruleChecks[gr.id]!.counts!.baseline.catchesTotal} buggy (
                                {ruleChecks[gr.id]!.counts!.baseline.falseAlarms}/
                                {ruleChecks[gr.id]!.counts!.baseline.validTotal} false alarms) ·
                                With rule caught {ruleChecks[gr.id]!.counts!.draft.catches}/
                                {ruleChecks[gr.id]!.counts!.draft.catchesTotal} buggy (
                                {ruleChecks[gr.id]!.counts!.draft.falseAlarms}/
                                {ruleChecks[gr.id]!.counts!.draft.validTotal} false alarms)
                              </Text>
                            ) : null}
                          </Stack>
                        ) : null}
                        {gr.renderedFormats ? (
                          <CodeBlock language="markdown" text={gr.renderedFormats.agentsMd} />
                        ) : null}
                      </Stack>
                    </Box>
                  ))
                )}
              </Stack>
            </Box>
          </TabPanel>

          {/* 4. Backfill & cross-team */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.150">
                <Heading as="h4">90-day backfill</Heading>
                <Label labelFor="cc-bf-proj">Project keys (comma-separated)</Label>
                <Inline space="space.100">
                  <Textfield
                    id="cc-bf-proj"
                    value={backfillProjects}
                    placeholder="BILL, CHK"
                    onChange={(e) => setBackfillProjects(e.target.value)}
                  />
                  <Button
                    appearance="primary"
                    isDisabled={busy || !!job || !backfillProjects.trim()}
                    onClick={() => void execute(handleStartBackfill)}
                  >
                    Start backfill
                  </Button>
                </Inline>
                {progress && (
                  <SectionMessage
                    appearance={
                      progress.status === 'failed'
                        ? 'error'
                        : progress.progress.budgetStopped
                          ? 'warning'
                          : 'information'
                    }
                    title={
                      progress.progress.budgetStopped
                        ? 'Daily budget reached'
                        : progress.status === 'failed'
                          ? 'Scan incomplete'
                          : progress.status === 'done'
                            ? 'Backfill complete'
                            : 'Scanning Jira'
                    }
                  >
                    <Text>
                      {progress.progress.completed} of {progress.progress.total} projects ·{' '}
                      {progress.progress.processedIssues} issues ·{' '}
                      {progress.progress.suggestionsCreated} new suggestions
                    </Text>
                    {progress.progress.budgetStopped && (
                      <Text>
                        Restart the scan after the daily budget resets. Existing suggestions are
                        deduplicated.
                      </Text>
                    )}
                    {progress.status === 'failed' && (
                      <Text>Check project access and restart the scan.</Text>
                    )}
                  </SectionMessage>
                )}

                <Heading as="h4">Cross-team aggregate (non-demo only, no names)</Heading>
                {crossTeam ? (
                  <Stack space="space.100">
                    {crossTeam.enoughData && (
                      <>
                        <Text>{crossTeam.totalRecordedCloseCalls} recorded close calls</Text>
                        <Heading as="h5">By fault vector</Heading>
                        {crossTeam.byFaultVector.length ? (
                          crossTeam.byFaultVector.map((item) => (
                            <Text key={item.name}>
                              {item.name} · {item.count}
                            </Text>
                          ))
                        ) : (
                          <Text>No group meets the privacy threshold.</Text>
                        )}
                        <Heading as="h5">By defense that caught it</Heading>
                        {crossTeam.bySaveLayer.length ? (
                          crossTeam.bySaveLayer.map((item) => (
                            <Text key={item.name}>
                              {item.name} · {item.count}
                            </Text>
                          ))
                        ) : (
                          <Text>No group meets the privacy threshold.</Text>
                        )}
                      </>
                    )}
                    <Text>{crossTeam.notice}</Text>
                  </Stack>
                ) : null}
              </Stack>
            </Box>
          </TabPanel>

          {/* 5. Settings & Bridge */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.150">
                <Label labelFor="cc-cap-small">Daily LLM budget — small tier (Haiku)</Label>
                <Textfield
                  id="cc-cap-small"
                  value={smallCap}
                  onChange={(e) => setSmallCap(e.target.value)}
                />
                <Label labelFor="cc-cap-large">Daily LLM budget — large tier (Sonnet)</Label>
                <Textfield
                  id="cc-cap-large"
                  value={largeCap}
                  onChange={(e) => setLargeCap(e.target.value)}
                />
                <Text>
                  {validBudget
                    ? 'Enter 0 to pause a tier. Limits count attempts, including retries.'
                    : 'Use whole numbers from 0 to 100000 for small, and 0 to 10000 for large.'}
                </Text>
                <Label labelFor="cc-cypher">Teamwork Graph persisted Cypher queryKey</Label>
                <Textfield
                  id="cc-cypher"
                  value={cypherKey}
                  onChange={(e) => setCypherKey(e.target.value)}
                />
                <Button
                  appearance="primary"
                  isDisabled={busy || !validBudget}
                  onClick={() => void execute(handleSaveSettings)}
                >
                  Save settings
                </Button>

                <Heading as="h4">Bitbucket companion bridge</Heading>
                <Text>
                  Web trigger URL: {bridgeCfg?.webTriggerUrl ?? 'Deploy app to generate URL'}
                </Text>
                <Text>Secret configured: {bridgeCfg?.secretConfigured ? 'Yes' : 'No'}</Text>
                {confirmRotation ? (
                  <SectionMessage appearance="warning" title="Replace the bridge secret?">
                    <Text>
                      The current connection will stop working until the Bitbucket workspace is
                      updated.
                    </Text>
                    <Button
                      appearance="danger"
                      isDisabled={busy}
                      onClick={() => void execute(handleRotateSecret)}
                    >
                      Replace secret
                    </Button>
                    <Button isDisabled={busy} onClick={() => setConfirmRotation(false)}>
                      Cancel
                    </Button>
                  </SectionMessage>
                ) : (
                  <Button
                    isDisabled={busy}
                    onClick={() => {
                      setRotatedSecret(null);
                      setConfirmRotation(true);
                    }}
                  >
                    Rotate bridge secret
                  </Button>
                )}
                {rotatedSecret ? (
                  <SectionMessage appearance="warning" title="Copy secret now (shown once)">
                    <CodeBlock language="text" text={rotatedSecret} />
                    <Button onClick={() => setRotatedSecret(null)}>Hide secret</Button>
                  </SectionMessage>
                ) : null}

                <Heading as="h4">Today&apos;s LLM usage & Graph health</Heading>
                {llmUsage &&
                  (['small', 'large'] as const).map((tier) => (
                    <Text key={tier}>
                      {tier === 'small' ? 'Small' : 'Large'} tier · {llmUsage.today[tier].calls} of{' '}
                      {llmUsage.caps[tier]} attempts · {llmUsage.today[tier].inputTokens} input
                      tokens · {llmUsage.today[tier].outputTokens} output tokens
                    </Text>
                  ))}
                {graphHealth.length === 0 ? (
                  <Text>No Teamwork Graph health probes recorded yet.</Text>
                ) : (
                  graphHealth.map((g) => (
                    <Text key={g.jobKey}>
                      • {g.jobKey}: {g.healthy ? 'Healthy' : 'Fallback active'} (checked{' '}
                      {g.checkedAt.slice(0, 16)})
                    </Text>
                  ))
                )}

                {readiness?.capabilities?.length ? (
                  <>
                    <Heading as="h4">Live integration readiness</Heading>
                    {readiness.capabilities.map((cap) => (
                      <Inline key={cap.key} space="space.100" alignBlock="center">
                        <Lozenge
                          appearance={
                            cap.status === 'ready'
                              ? 'success'
                              : cap.status === 'setup_required' || cap.status === 'fallback_active'
                                ? 'moved'
                                : 'default'
                          }
                        >
                          {cap.status.replaceAll('_', ' ')}
                        </Lozenge>
                        <Text>
                          {cap.label}: {cap.explanation}
                        </Text>
                      </Inline>
                    ))}
                  </>
                ) : null}
              </Stack>
            </Box>
          </TabPanel>

          {/* 6. Dev-only console (NEVER renders in staging or production) */}
          {isDev ? (
            <TabPanel>
              <DevConsole />
            </TabPanel>
          ) : null}
        </Tabs>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<GlobalSettingsApp />);
