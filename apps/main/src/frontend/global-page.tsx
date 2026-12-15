import React, { useEffect, useRef, useState } from 'react';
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
  ReadinessCapability,
  ReadinessResponse,
  RuleCheckResponse,
} from '@close-call/contracts';

function DevConsole() {
  const [resolverName, setResolverName] = useState('getGraphHealth');
  const [jsonInput, setJsonInput] = useState('{}');
  const [output, setOutput] = useState('');
  const [errKind, setErrKind] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const handleRun = async () => {
    setErrKind(null);
    setOutput('');
    let parsed: unknown = {};
    if (jsonInput.trim()) {
      try {
        parsed = JSON.parse(jsonInput);
      } catch {
        setErrKind('Invalid JSON input: check brackets, quotes, and commas before running.');
        return;
      }
    }
    setRunning(true);
    try {
      const res = await invokeResolver('devInvoke', {
        resolver: resolverName.trim(),
        payload: parsed,
      });
      setOutput(JSON.stringify(res, null, 2));
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/admin|permission|forbidden|unauthorized|development/i.test(msg)) {
        setErrKind(
          'Permission denied: requires Jira administrator access in the development environment.',
        );
      } else {
        setErrKind('Resolver call failed: check the resolver name and input schema.');
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <Box padding="space.200">
      <Stack space="space.150">
        <Heading as="h4">Developer console (development environment only)</Heading>
        <Text>
          For development debugging only. Ordinary site configuration belongs in Settings &amp;
          bridge and Setup &amp; privacy.
        </Text>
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
        <Button appearance="primary" onClick={handleRun} isDisabled={running || !resolverName.trim()}>
          {running ? 'Running...' : 'Run'}
        </Button>
        {errKind ? (
          <SectionMessage appearance="error">
            <Text>{errKind}</Text>
          </SectionMessage>
        ) : null}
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
type RuleCheckLoadState = 'absent' | 'unavailable' | 'loaded';

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,31}$/;

function readCap(value: string, max: number) {
  return /^\d+$/.test(value.trim()) && Number(value) <= max ? Number(value) : null;
}

function parseBackfillInput(raw: string): { valid: string[]; invalid: string[] } {
  const parts = raw
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    if (seen.has(p)) continue;
    seen.add(p);
    if (PROJECT_KEY_RE.test(p)) valid.push(p);
    else invalid.push(p);
  }
  return { valid, invalid };
}

function validateLabeledExamples(raw: string): { cases: unknown[] | null; error: string | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      cases: null,
      error: 'Enter a JSON array with 1 to 20 labeled cases, following the example.',
    };
  }
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 20) {
    return {
      cases: null,
      error: 'Enter a JSON array with 1 to 20 labeled cases, following the example.',
    };
  }
  const rowErrors: string[] = [];
  parsed.forEach((item, idx) => {
    const rowNum = idx + 1;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      rowErrors.push(`Row ${rowNum}: must be a JSON object.`);
      return;
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec['id'] !== 'string' || !rec['id'].trim()) {
      rowErrors.push(`Row ${rowNum}: missing string "id".`);
    }
    if (typeof rec['diffExcerpt'] !== 'string' || !rec['diffExcerpt'].trim()) {
      rowErrors.push(`Row ${rowNum}: missing string "diffExcerpt".`);
    }
    if (rec['expectedBehavior'] !== 'allow' && rec['expectedBehavior'] !== 'flag') {
      rowErrors.push(`Row ${rowNum}: "expectedBehavior" must be "allow" or "flag".`);
    }
    if (typeof rec['category'] !== 'string' || !rec['category'].trim()) {
      rowErrors.push(`Row ${rowNum}: missing string "category".`);
    }
    if (typeof rec['labeledBy'] !== 'string' || !rec['labeledBy'].trim()) {
      rowErrors.push(`Row ${rowNum}: missing string "labeledBy".`);
    }
  });
  if (rowErrors.length > 0) {
    return { cases: null, error: rowErrors.slice(0, 3).join(' ') };
  }
  return { cases: parsed, error: null };
}

function isValidRuleCheck(rc: RuleCheckResponse | null | undefined): rc is RuleCheckResponse {
  return Boolean(
    rc &&
      typeof rc.id === 'string' &&
      rc.id.trim().length > 0 &&
      typeof rc.status === 'string' &&
      rc.status.trim().length > 0,
  );
}

function humanizeGraphJob(jobKey: string): { label: string; capability: string } {
  if (jobKey === 'owning_teams') {
    return {
      label: 'Owning teams lookup',
      capability: 'Finds teams owning linked repositories and services',
    };
  }
  if (jobKey === 'teams_sharing_risk') {
    return {
      label: 'Teams sharing risk lookup',
      capability: 'Matches neighboring projects for cross-team requests',
    };
  }
  if (jobKey === 'incident_links' || jobKey === 'trace_incident') {
    return {
      label: 'Incident link lookup',
      capability: 'Connects incidents to earlier close calls',
    };
  }
  if (jobKey === 'project_repositories') {
    return {
      label: 'Project repository lookup',
      capability: 'Maps Jira projects to Bitbucket repositories',
    };
  }
  return {
    label: jobKey.replaceAll('_', ' '),
    capability: 'Organizational relationship check',
  };
}

function readinessDisplay(status: ReadinessCapability['status']): {
  label: string;
  appearance: 'success' | 'inprogress' | 'moved' | 'default';
} {
  if (status === 'verified') return { label: 'Verified', appearance: 'success' };
  if (status === 'ready') return { label: 'Ready', appearance: 'success' };
  if (status === 'configured') return { label: 'Configured', appearance: 'inprogress' };
  if (status === 'fallback_active') return { label: 'Using Jira fallback', appearance: 'moved' };
  if (status === 'setup_required') return { label: 'Needs setup', appearance: 'moved' };
  if (status === 'unknown') return { label: 'Unknown', appearance: 'default' };
  if (status === 'available') return { label: 'Available', appearance: 'inprogress' };
  return { label: 'Optional', appearance: 'default' };
}

export function GlobalSettingsApp() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const loadGenRef = useRef(0);
  const [confirmRotation, setConfirmRotation] = useState(false);
  const [caseInput, setCaseInput] = useState<Record<string, string>>({});
  const [caseErrors, setCaseErrors] = useState<Record<string, string>>({});
  const [expandedRuleText, setExpandedRuleText] = useState<Record<string, boolean>>({});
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
  const [ruleCheckState, setRuleCheckState] = useState<Record<string, RuleCheckLoadState>>({});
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
  const [sectionErrors, setSectionErrors] = useState<Record<string, string | null>>({});

  // Try box (Preview a comment or code change)
  const [tryText, setTryText] = useState(
    'good catch, this would have refunded every order twice in src/payment-client/retry.ts',
  );
  const [tryResult, setTryResult] = useState<PreviewClassificationOutput | null>(null);

  // Backfill
  const [backfillProjects, setBackfillProjects] = useState('');

  // Settings edit (protected from background refresh overwrite while dirty)
  const [smallCap, setSmallCap] = useState('500');
  const [largeCap, setLargeCap] = useState('50');
  const [cypherKey, setCypherKey] = useState('');
  const settingsDirtyRef = useRef(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [refreshWarning, setRefreshWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const validBudget = readCap(smallCap, 100000) !== null && readCap(largeCap, 10000) !== null;
  const parsedBackfill = parseBackfillInput(backfillProjects);
  const backfillHasInput = backfillProjects.trim().length > 0;
  const backfillValid = parsedBackfill.valid.length > 0 && parsedBackfill.invalid.length === 0;

  // Clear one-time secret on unmount so it never persists unexpectedly.
  useEffect(() => () => setRotatedSecret(null), []);

  const execute = async (work: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    setRefreshWarning(null);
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

  // Scoped per-section loading: a failed aggregate or optional probe never blanks unrelated settings.
  const loadAll = async (options?: { forceResetSettingsForm?: boolean; isPostSave?: boolean }) => {
    const gen = ++loadGenRef.current;
    if (!options?.isPostSave) {
      setError(null);
      setRefreshWarning(null);
    }
    try {
      const access = await invokeResolver<{ isAdmin: boolean }>('getAdminAccess');
      if (gen !== loadGenRef.current) return;
      setAdmin(access.isAdmin);
      if (!access.isAdmin) return;
    } catch {
      if (gen === loadGenRef.current) {
        if (options?.isPostSave) {
          setRefreshWarning('Saved successfully, but refreshing status failed. Try Refresh status.');
        } else {
          setSettings(null);
          setError(
            'Could not load settings yet. On a new installation, first-time database setup may still be finishing — wait a few seconds and retry, or check your Jira access.',
          );
        }
      }
      return;
    }

    const [dRes, sRes, gRes, bRes, cRes, uRes, hRes, rRes] = await Promise.allSettled([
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
      invokeResolver<ReadinessResponse>('getReadinessStatus'),
    ]);
    if (gen !== loadGenRef.current) return;

    const nextSectionErrors: Record<string, string | null> = {};

    if (sRes.status === 'fulfilled' && sRes.value) {
      setSettings(sRes.value);
      if (options?.forceResetSettingsForm || !settingsDirtyRef.current) {
        setSmallCap(String(sRes.value.values.llmDailyCallsSmall));
        setLargeCap(String(sRes.value.values.llmDailyCallsLarge));
        setCypherKey(sRes.value.values.graphSharedRepoQueryKey);
        settingsDirtyRef.current = false;
      }
      nextSectionErrors['settings'] = null;
    } else if (options?.isPostSave) {
      setRefreshWarning('Action succeeded, but refreshing site settings failed.');
    } else if (!settings) {
      setError(
        'Could not load settings yet. On a new installation, first-time database setup may still be finishing — wait a few seconds and retry, or check your Jira access.',
      );
      return;
    } else {
      nextSectionErrors['settings'] = 'Could not refresh site settings.';
    }

    if (dRes.status === 'fulfilled') {
      setDemo(dRes.value ?? null);
      nextSectionErrors['demo'] = null;
    } else {
      nextSectionErrors['demo'] = 'Could not load demo workspace status.';
    }

    if (bRes.status === 'fulfilled') {
      setBridgeCfg(bRes.value ?? null);
      nextSectionErrors['bridge'] = null;
    } else {
      nextSectionErrors['bridge'] = 'Could not load bridge configuration.';
    }

    if (cRes.status === 'fulfilled') {
      setCrossTeam(cRes.value ?? null);
      nextSectionErrors['crossTeam'] = null;
    } else {
      nextSectionErrors['crossTeam'] = 'Could not load cross-team aggregate.';
    }

    if (uRes.status === 'fulfilled') {
      setLlmUsage(uRes.value ?? null);
      nextSectionErrors['usage'] = null;
    } else {
      nextSectionErrors['usage'] = 'Could not load today’s LLM usage.';
    }

    if (hRes.status === 'fulfilled') {
      setGraphHealth(hRes.value ?? []);
      nextSectionErrors['graph'] = null;
    } else {
      nextSectionErrors['graph'] = 'Could not load Teamwork Graph health probes.';
    }

    if (rRes.status === 'fulfilled') {
      setReadiness(rRes.value ?? null);
      nextSectionErrors['readiness'] = null;
    } else {
      nextSectionErrors['readiness'] = 'Could not check integration readiness.';
    }

    if (gRes.status === 'fulfilled') {
      const list = gRes.value ?? [];
      setGuardrails(list);
      nextSectionErrors['guardrails'] = null;
      if (list.length > 0) {
        const rcSettled = await Promise.all(
          list.map(async (gr) => {
            try {
              const rawRc = await invokeResolver<RuleCheckResponse | null>('getRuleCheck', {
                guardrailId: gr.id,
              });
              const rc = isValidRuleCheck(rawRc) ? rawRc : null;
              return [gr.id, rc, rc ? ('loaded' as const) : ('absent' as const)] as const;
            } catch {
              return [gr.id, null, 'unavailable' as const] as const;
            }
          }),
        );
        if (gen !== loadGenRef.current) return;
        setRuleChecks(Object.fromEntries(rcSettled.map(([id, rc]) => [id, rc])));
        setRuleCheckState(Object.fromEntries(rcSettled.map(([id, , st]) => [id, st])));
      } else {
        setRuleChecks({});
        setRuleCheckState({});
      }
    } else {
      nextSectionErrors['guardrails'] = 'Could not load guardrails.';
    }

    setSectionErrors(nextSectionErrors);
  };

  useEffect(() => {
    void loadAll();
    return () => {
      loadGenRef.current += 1;
    };
  }, []);

  const handleLoadDemo = async () => {
    setNotice('Creating labeled demo projects and work items…');
    const res = await invokeResolver<DemoStatusResponse>('loadDemo', { mode: 'create_new' });
    setDemo(res);
    setNotice(
      res.activeBatch?.status === 'ready' ? 'Demo workspace ready.' : 'Preparing demo history…',
    );
    if (res.activeBatch?.status === 'ready') await loadAll({ isPostSave: true });
  };

  const handleResetDemo = async () => {
    if (!demo?.activeBatch) return;
    await invokeResolver('resetDemo', {
      batchId: demo.activeBatch.id,
      deleteAddedComments: false,
      confirmedDeleteComments: false,
    });
    setNotice('Demo workspace reset to starting state.');
    await loadAll({ isPostSave: true });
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
      await loadAll({ isPostSave: true });
    } catch {
      await loadAll({ isPostSave: true });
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
    await loadAll({ isPostSave: true });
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
          await loadAll({ isPostSave: true });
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
          const rawRc = await invokeResolver<RuleCheckResponse | null>('getRuleCheck', {
            guardrailId: grId,
          });
          if (disposed) return;
          if (isValidRuleCheck(rawRc)) {
            setRuleChecks((prev) => ({ ...prev, [grId]: rawRc }));
            setRuleCheckState((prev) => ({ ...prev, [grId]: 'loaded' }));
          }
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
      const validation = validateLabeledExamples(caseInput[guardrailId] ?? '');
      if (validation.error || !validation.cases) {
        setCaseErrors((prev) => ({ ...prev, [guardrailId]: validation.error! }));
        setError(validation.error);
        return;
      }
      setCaseErrors((prev) => {
        const next = { ...prev };
        delete next[guardrailId];
        return next;
      });
      cases = validation.cases;
    }
    if (!gr.isDemo) await invokeResolver('saveRuleCheckCases', { guardrailId, cases });
    const startRes = await invokeResolver<Job & { ruleCheckId: string }>('startRuleCheck', {
      guardrailId,
      cases,
    });
    setCaseInput((prev) => ({ ...prev, [guardrailId]: '' }));
    setRuleJob(startRes);
    const rawRc = await invokeResolver<RuleCheckResponse | null>('getRuleCheck', {
      ruleCheckId: startRes.ruleCheckId,
    });
    const rc = isValidRuleCheck(rawRc) ? rawRc : null;
    setRuleChecks((prev) => ({ ...prev, [guardrailId]: rc }));
    setRuleCheckState((prev) => ({ ...prev, [guardrailId]: rc ? 'loaded' : 'absent' }));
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
    settingsDirtyRef.current = false;
    setNotice('Settings saved.');
    await loadAll({ forceResetSettingsForm: true, isPostSave: true });
  };

  const handleRotateSecret = async () => {
    const res = await invokeResolver<{ webTriggerUrl: string | null; secret: string }>(
      'rotateBridgeSecret',
    );
    setConfirmRotation(false);
    setRotatedSecret(res.secret);
    setNotice('Bridge secret rotated. Copy it once below and update Bitbucket workspace settings.');
    await loadAll({ isPostSave: true });
  };

  const handleStartBackfill = async () => {
    if (!backfillValid) {
      setError('Enter one or more valid comma-separated Jira project keys (e.g. PAY, BILL).');
      return;
    }
    const res = await invokeResolver<{
      jobId: string;
      channel?: string;
      realtimeToken?: string | null;
    }>('startBackfill', {
      projectKeys: parsedBackfill.valid,
      windowDays: 90,
    });
    setProgress(null);
    setJob(res);
    setNotice(
      `Backfill queued for ${parsedBackfill.valid.join(', ')} (last 90 days). You can keep working while Jira is scanned.`,
    );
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
        <Button onClick={() => void execute(() => loadAll())} isDisabled={busy}>
          Retry
        </Button>
      </SectionMessage>
    ) : (
      <Text>Checking access and loading Close Call…</Text>
    );

  const bitbucketReadiness = readiness?.capabilities?.find(
    (c) => c.key === 'bitbucket_verification',
  );

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Heading as="h2">Close Call — Settings &amp; Admin</Heading>

        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
            <Button isDisabled={busy} onClick={() => void execute(() => loadAll())}>
              Refresh status
            </Button>
          </SectionMessage>
        ) : null}
        {notice ? (
          <SectionMessage appearance="information">
            <Text>{notice}</Text>
          </SectionMessage>
        ) : null}
        {refreshWarning ? (
          <SectionMessage appearance="warning">
            <Text>{refreshWarning}</Text>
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

        <Tabs
          id="cc-global-tabs"
          onChange={() => {
            // Clear any one-time revealed secret immediately when leaving Settings & bridge.
            setRotatedSecret(null);
            setConfirmRotation(false);
          }}
        >
          <TabList>
            <Tab>Demo workspace</Tab>
            <Tab>Preview a comment or code change</Tab>
            <Tab>Guardrails &amp; rule checks</Tab>
            <Tab>Backfill &amp; cross-team</Tab>
            <Tab>Settings &amp; bridge</Tab>
            {isDev ? <Tab>Developer console</Tab> : null}
          </TabList>

          {/* 1. Demo workspace */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.200">
                <SectionMessage
                  appearance="information"
                  title="Recommended: try the read-only example first (no site changes)"
                >
                  <Text>
                    Any Jira viewer can open any project → Close Call → Explore a complete example
                    without creating projects, work items, or Confluence spaces.
                  </Text>
                </SectionMessage>

                {sectionErrors['demo'] ? (
                  <SectionMessage appearance="error">
                    <Text>{sectionErrors['demo']}</Text>
                  </SectionMessage>
                ) : null}

                {demo?.activeBatch ? (
                  <Stack space="space.200">
                    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                      <Stack space="space.100">
                        <Inline space="space.100" alignBlock="center" shouldWrap>
                          <Heading as="h4">Provisioned demo workspace</Heading>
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
                        {pendingDemo ? (
                          <Text>
                            Operation in progress ({demoStatus})… Status refreshes automatically.
                          </Text>
                        ) : null}
                        {demoStatus === 'failed' && (
                          <SectionMessage appearance="error" title="Setup or cleanup was incomplete">
                            <Text>
                              Check project key availability and permissions. Remove the partial
                              batch before loading again.
                            </Text>
                          </SectionMessage>
                        )}
                        {demoStatus === 'ready' && (
                          <Text>
                            Walkthrough order: open Billing → Compare runs, try the exercise, then
                            open Refunds and switch to the Team requests tab.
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
                                      Open Refunds in Close Call — then select Team requests (
                                      {demo.activeBatch.links.refundsProjectKey})
                                    </Link>
                                  ) : null}
                                  {demo.activeBatch.links.liveIssueKey ? (
                                    <Link
                                      href={`${ctx.siteUrl}/browse/${demo.activeBatch.links.liveIssueKey}`}
                                      openNewTab
                                    >
                                      Open sample work item ({demo.activeBatch.links.liveIssueKey})
                                    </Link>
                                  ) : null}
                                  {demo.activeBatch.links.confluenceSpaceKey ? (
                                    <Link
                                      href={`${ctx.siteUrl}/wiki/spaces/${demo.activeBatch.links.confluenceSpaceKey}`}
                                      openNewTab
                                    >
                                      Open Confluence space (
                                      {demo.activeBatch.links.confluenceSpaceKey})
                                    </Link>
                                  ) : null}
                                </Inline>
                              );
                            })()
                          : null}
                      </Stack>
                    </Box>

                    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                      <Stack space="space.100">
                        <Heading as="h4">Reset demo workspace</Heading>
                        <Text>
                          Restores the demo Close Call records, safeguards, and callbacks back to
                          their initial walkthrough state while keeping the demo Jira projects.
                        </Text>
                        <Inline space="space.100">
                          <Button
                            isDisabled={busy || (demoStatus !== 'ready' && demoStatus !== 'failed')}
                            onClick={() => void execute(handleResetDemo)}
                          >
                            Reset demo
                          </Button>
                          <Button isDisabled={busy} onClick={() => void execute(() => loadAll())}>
                            Refresh status
                          </Button>
                        </Inline>
                      </Stack>
                    </Box>

                    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                      <Stack space="space.100">
                        <Heading as="h4">Remove demo workspace</Heading>
                        <Text>
                          Permanently removes this demo batch&apos;s Close Call records and attempts
                          to clean up its labeled demo projects. Real project data is untouched.
                        </Text>
                        <Label labelFor="cc-rm-confirm">
                          Type &ldquo;Close Call demo&rdquo; to confirm removal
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
                    </Box>
                  </Stack>
                ) : (
                  <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                    <Stack space="space.100">
                      <Heading as="h4">Provision labeled demo projects (optional)</Heading>
                      <Text>
                        Creates four labeled Jira projects (Billing, Checkout, Refunds, Analytics),
                        a sample Confluence space, 90-day Billing history, sample team requests, and
                        recorded replay runs on this site.
                      </Text>
                      <Button
                        appearance="primary"
                        isDisabled={busy}
                        onClick={() => void execute(handleLoadDemo)}
                      >
                        Load demo workspace
                      </Button>
                    </Stack>
                  </Box>
                )}
              </Stack>
            </Box>
          </TabPanel>

          {/* 2. Preview a comment or code change */}
          <TabPanel>
            <Box padding="space.150">
              <Stack space="space.150">
                <Heading as="h4">Preview a comment or code change</Heading>
                <Text>
                  Test how Close Call classifies a comment or short diff before relying on it in a
                  project. Public installs run in rules-only mode inside Atlassian (zero external
                  provider requests). When optional external Gemini screening is explicitly enabled
                  in an eligible environment, previewing sends the pasted text transiently to Google
                  and counts each outbound generation request (including retries or failover)
                  against your daily small-tier cap. No Close Call record is created.
                </Text>
                <Label labelFor="cc-try-input">Comment or diff text</Label>
                <TextArea
                  id="cc-try-input"
                  value={tryText}
                  onChange={(e) => {
                    setTryText(e.target.value);
                    // Clear stale preview results immediately whenever the input changes.
                    setTryResult(null);
                  }}
                />
                <Inline space="space.100" alignBlock="center">
                  <Button
                    appearance="primary"
                    isDisabled={busy || !tryText.trim()}
                    onClick={() => void execute(handleTryBox)}
                  >
                    Preview classification
                  </Button>
                  <Lozenge>No Close Call record created</Lozenge>
                </Inline>
                {tryResult ? (
                  <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                    <Stack space="space.100">
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Heading as="h4">
                          {tryResult.wouldSuggest ? 'Would suggest a close call' : 'No suggestion'}
                        </Heading>
                        <Lozenge>
                          {tryResult.rulesOnly
                            ? 'Rules only'
                            : tryResult.classification
                              ? 'Model assessment'
                              : 'Pre-filter only'}
                        </Lozenge>
                        <Lozenge appearance="success">No Close Call record created</Lozenge>
                      </Inline>
                      {tryResult.classification ? (
                        <Stack space="space.050">
                          <Text>
                            Suggested consequence: {tryResult.classification.consequence}
                          </Text>
                          <Text>
                            Suggested classification: {tryResult.classification.faultVectorKey} ·
                            impact: {tryResult.classification.impactClass}
                          </Text>
                          <Text>Why it matched: {tryResult.classification.reason}</Text>
                        </Stack>
                      ) : (
                        <Text>
                          Why it matched:{' '}
                          {tryResult.signals.join(', ') || 'No qualifying close-call signals found.'}
                        </Text>
                      )}
                    </Stack>
                  </Box>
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
                  the exact text hash; approving without a passing rule check grants no Demonstrated
                  or Observed credit.
                </Text>
                {sectionErrors['guardrails'] ? (
                  <SectionMessage appearance="error">
                    <Text>{sectionErrors['guardrails']}</Text>
                  </SectionMessage>
                ) : guardrails.length === 0 ? (
                  <Text>No guardrails drafted yet.</Text>
                ) : (
                  guardrails.map((gr) => {
                    const rc = ruleChecks[gr.id] ?? null;
                    const rcLoadState = ruleCheckState[gr.id] ?? 'absent';
                    const isRunning = rc?.status === 'queued' || rc?.status === 'running';
                    const isExpanded = Boolean(expandedRuleText[gr.id]);

                    return (
                      <Box key={gr.id} padding="space.150" backgroundColor="elevation.surface.sunken">
                        <Stack space="space.150">
                          <Inline space="space.100" alignBlock="center" shouldWrap>
                            <Lozenge>{gr.tag}</Lozenge>
                            <Lozenge appearance={gr.status === 'approved' ? 'success' : 'moved'}>
                              {gr.status} (r{gr.revision})
                            </Lozenge>
                            {gr.isDemo ? <Lozenge>Demo data</Lozenge> : null}
                          </Inline>

                          {/* 1. Rule summary first */}
                          <Text>{gr.text}</Text>

                          {/* 2. Baseline, new result & false alarms BEFORE approval */}
                          {rcLoadState === 'unavailable' ? (
                            <SectionMessage appearance="warning">
                              <Text>
                                Rule check status is currently unavailable. Refresh to try again.
                              </Text>
                            </SectionMessage>
                          ) : rc ? (
                            <Box padding="space.100" backgroundColor="elevation.surface">
                              <Stack space="space.075">
                                <Inline space="space.100" alignBlock="center" shouldWrap>
                                  {rc.verdict?.trim() || rc.status?.trim() ? (
                                    <Lozenge
                                      appearance={
                                        rc.verdict === 'improved'
                                          ? 'success'
                                          : rc.verdict === 'no_improvement' ||
                                              rc.verdict === 'trade_off'
                                            ? 'removed'
                                            : 'inprogress'
                                      }
                                    >
                                      {(rc.verdict?.trim() || rc.status).replaceAll('_', ' ')}
                                    </Lozenge>
                                  ) : null}
                                  {rc.label ? <Text>{rc.label}</Text> : null}
                                  {rc.model?.trim() ? <Text>Model: {rc.model}</Text> : null}
                                  {isRunning ? (
                                    <Button
                                      isDisabled={busy}
                                      onClick={() => void execute(() => loadAll())}
                                    >
                                      Refresh result
                                    </Button>
                                  ) : null}
                                </Inline>
                                {rc.counts ? (
                                  <Stack space="space.050">
                                    <Text>
                                      Baseline (without rule): caught {rc.counts.baseline.catches}/
                                      {rc.counts.baseline.catchesTotal} buggy ·{' '}
                                      {rc.counts.baseline.falseAlarms}/
                                      {rc.counts.baseline.validTotal} false alarms
                                    </Text>
                                    <Text>
                                      With this rule: caught {rc.counts.draft.catches}/
                                      {rc.counts.draft.catchesTotal} buggy ·{' '}
                                      {rc.counts.draft.falseAlarms}/{rc.counts.draft.validTotal}{' '}
                                      false alarms
                                    </Text>
                                  </Stack>
                                ) : isRunning ? (
                                  <Text>Rule check is currently running…</Text>
                                ) : null}
                              </Stack>
                            </Box>
                          ) : (
                            <Inline space="space.100" alignBlock="center">
                              <Lozenge>No check run yet</Lozenge>
                              <Text>
                                Run a labeled check below to compare catches and false alarms before
                                approving.
                              </Text>
                            </Inline>
                          )}

                          {/* 3. Collapsed rendered rule text */}
                          {gr.renderedFormats ? (
                            <Stack space="space.050">
                              <Inline space="space.100">
                                <Button
                                  appearance="subtle"
                                  onClick={() =>
                                    setExpandedRuleText((prev) => ({
                                      ...prev,
                                      [gr.id]: !prev[gr.id],
                                    }))
                                  }
                                >
                                  {isExpanded
                                    ? 'Hide rendered agent rule'
                                    : 'Show rendered agent rule'}
                                </Button>
                              </Inline>
                              {isExpanded ? (
                                <CodeBlock language="markdown" text={gr.renderedFormats.agentsMd} />
                              ) : null}
                            </Stack>
                          ) : null}

                          {/* 4. Approval & rule check controls */}
                          {!gr.isDemo && gr.status !== 'retired' ? (
                            <Stack space="space.050">
                              <Label labelFor={'cases-' + gr.id}>
                                Labeled examples (JSON array, 1–20 cases)
                              </Label>
                              <Text>
                                Use de-identified examples only. The background job receives these
                                once; SQL keeps only a fingerprint and scores.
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
                                  setCaseErrors((prev) => {
                                    const next = { ...prev };
                                    delete next[gr.id];
                                    return next;
                                  });
                                }}
                              />
                              {caseErrors[gr.id] ? (
                                <SectionMessage appearance="error">
                                  <Text>{caseErrors[gr.id]}</Text>
                                </SectionMessage>
                              ) : null}
                            </Stack>
                          ) : null}

                          <Inline space="space.100" shouldWrap>
                            {gr.status === 'draft' ? (
                              <Button
                                appearance="primary"
                                isDisabled={busy}
                                onClick={() => void execute(() => handleApproveGuardrail(gr))}
                              >
                                Approve exact text
                              </Button>
                            ) : null}
                            {gr.status !== 'retired' ? (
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
                            ) : null}
                          </Inline>
                        </Stack>
                      </Box>
                    );
                  })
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
                    isDisabled={busy || !!job || !backfillValid}
                    onClick={() => void execute(handleStartBackfill)}
                  >
                    Start backfill
                  </Button>
                </Inline>

                {backfillHasInput ? (
                  backfillValid ? (
                    <Text>
                      Ready to scan {parsedBackfill.valid.length} project(s) (
                      {parsedBackfill.valid.join(', ')}) over the last 90 days. Creates private
                      suggestions only — nothing is confirmed automatically.
                    </Text>
                  ) : (
                    <SectionMessage appearance="warning">
                      <Text>
                        {parsedBackfill.invalid.length > 0
                          ? `Invalid project key(s): ${parsedBackfill.invalid.join(', ')}. Use Jira keys like PAY, BILL.`
                          : 'Enter at least one Jira project key (comma-only input cannot be scanned).'}
                      </Text>
                    </SectionMessage>
                  )
                ) : (
                  <Text>
                    Scans the last 90 days of comments and pre-release bugs in the listed projects
                    and creates private suggestions for likely catchers.
                  </Text>
                )}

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

                <Heading as="h4">Cross-team aggregate (non-demo only, minimum group size 5)</Heading>
                {sectionErrors['crossTeam'] ? (
                  <SectionMessage appearance="error">
                    <Text>{sectionErrors['crossTeam']}</Text>
                  </SectionMessage>
                ) : crossTeam ? (
                  <Stack space="space.100">
                    {crossTeam.enoughData && (
                      <>
                        <Text>{crossTeam.totalRecordedCloseCalls} recorded close calls</Text>
                        <Heading as="h5">By risk type (fault vector)</Heading>
                        {crossTeam.byFaultVector.length ? (
                          crossTeam.byFaultVector.map((item) => (
                            <Text key={item.name}>
                              {item.name} · {item.count}
                            </Text>
                          ))
                        ) : (
                          <Text>No group meets the privacy threshold (minimum 5).</Text>
                        )}
                        <Heading as="h5">By defense that caught it</Heading>
                        {crossTeam.bySaveLayer.length ? (
                          crossTeam.bySaveLayer.map((item) => (
                            <Text key={item.name}>
                              {item.name} · {item.count}
                            </Text>
                          ))
                        ) : (
                          <Text>No group meets the privacy threshold (minimum 5).</Text>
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
              <Stack space="space.200">
                {/* Daily LLM limits grouped together with today's usage */}
                <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                  <Stack space="space.100">
                    <Heading as="h4">Daily LLM limits &amp; today&apos;s usage</Heading>
                    {sectionErrors['usage'] ? (
                      <SectionMessage appearance="warning">
                        <Text>{sectionErrors['usage']}</Text>
                      </SectionMessage>
                    ) : null}
                    <Label labelFor="cc-cap-small">
                      Small tier daily cap (Gemini Flash-Lite)
                      {llmUsage
                        ? ` — used today: ${llmUsage.today.small.calls} of ${llmUsage.caps.small} attempts (${llmUsage.today.small.inputTokens} in / ${llmUsage.today.small.outputTokens} out tokens)`
                        : ''}
                    </Label>
                    <Textfield
                      id="cc-cap-small"
                      value={smallCap}
                      onChange={(e) => {
                        settingsDirtyRef.current = true;
                        setSmallCap(e.target.value);
                      }}
                    />
                    <Label labelFor="cc-cap-large">
                      Large tier daily cap (Gemini Flash)
                      {llmUsage
                        ? ` — used today: ${llmUsage.today.large.calls} of ${llmUsage.caps.large} attempts (${llmUsage.today.large.inputTokens} in / ${llmUsage.today.large.outputTokens} out tokens)`
                        : ''}
                    </Label>
                    <Textfield
                      id="cc-cap-large"
                      value={largeCap}
                      onChange={(e) => {
                        settingsDirtyRef.current = true;
                        setLargeCap(e.target.value);
                      }}
                    />
                    <Text>
                      {validBudget
                        ? 'Public installs default to 0 (rules-only inside Atlassian; zero external AI requests). Optional external Gemini API processing requires explicit environment opt-in and counts every outbound generation request, including failover and JSON repair retries. Manual reports and Stage 1 rules never require Gemini.'
                        : 'Use whole numbers from 0 to 100000 for small, and 0 to 10000 for large.'}
                    </Text>

                    <Label labelFor="cc-cypher">Teamwork Graph persisted Cypher queryKey</Label>
                    <Textfield
                      id="cc-cypher"
                      value={cypherKey}
                      onChange={(e) => {
                        settingsDirtyRef.current = true;
                        setCypherKey(e.target.value);
                      }}
                    />
                    <Inline space="space.100">
                      <Button
                        appearance="primary"
                        isDisabled={busy || !validBudget}
                        onClick={() => void execute(handleSaveSettings)}
                      >
                        Save settings
                      </Button>
                    </Inline>
                  </Stack>
                </Box>

                {/* Bitbucket companion bridge — separates saving, pairing, and replay evidence, and isolates rotation */}
                <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                  <Stack space="space.100">
                    <Heading as="h4">Bitbucket companion bridge</Heading>
                    {sectionErrors['bridge'] ? (
                      <SectionMessage appearance="error">
                        <Text>{sectionErrors['bridge']}</Text>
                      </SectionMessage>
                    ) : null}
                    <Text>
                      1. Saved in Jira — Web trigger URL:{' '}
                      {bridgeCfg?.webTriggerUrl ?? 'Deploy app to generate URL'} · Secret
                      configured: {bridgeCfg?.secretConfigured ? 'Yes' : 'No'}
                    </Text>
                    <Text>
                      2. Bitbucket workspace pairing — Paste the URL and secret into Bitbucket
                      workspace settings and configure watched branches, repository binding,
                      patches, and test reports per snippets/README.md (custom repository binding
                      currently uses the development setup path).
                    </Text>
                    <Text>
                      3. Replay verification evidence:{' '}
                      {bitbucketReadiness
                        ? `${readinessDisplay(bitbucketReadiness.status).label} — ${bitbucketReadiness.explanation}`
                        : 'Unknown (refresh readiness status to check).'}
                    </Text>

                    {confirmRotation ? (
                      <SectionMessage appearance="warning" title="Replace the bridge secret?">
                        <Text>
                          The existing Bitbucket connection will stop authenticating until you paste
                          the new secret into Bitbucket workspace settings.
                        </Text>
                        <Inline space="space.100">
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
                        </Inline>
                      </SectionMessage>
                    ) : (
                      <Inline space="space.100">
                        <Button
                          isDisabled={busy}
                          onClick={() => {
                            setRotatedSecret(null);
                            setConfirmRotation(true);
                          }}
                        >
                          Rotate bridge secret
                        </Button>
                      </Inline>
                    )}
                    {rotatedSecret ? (
                      <SectionMessage appearance="warning" title="Copy secret now (shown once)">
                        <Text>
                          This secret clears automatically if you hide it or switch tabs.
                        </Text>
                        <CodeBlock language="text" text={rotatedSecret} />
                        <Button onClick={() => setRotatedSecret(null)}>Hide secret</Button>
                      </SectionMessage>
                    ) : null}
                  </Stack>
                </Box>

                {/* Teamwork Graph probes translated to plain language */}
                <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                  <Stack space="space.100">
                    <Heading as="h4">Teamwork Graph checks</Heading>
                    {sectionErrors['graph'] ? (
                      <SectionMessage appearance="error">
                        <Text>{sectionErrors['graph']}</Text>
                      </SectionMessage>
                    ) : graphHealth.length === 0 ? (
                      <Text>
                        No Teamwork Graph health probes recorded yet. Jira area and code-clue
                        fallback runs automatically until verified.
                      </Text>
                    ) : (
                      graphHealth.map((g) => {
                        const info = humanizeGraphJob(g.jobKey);
                        return (
                          <Stack key={g.jobKey} space="space.025">
                            <Inline space="space.100" alignBlock="center" shouldWrap>
                              <Lozenge appearance={g.healthy ? 'success' : 'moved'}>
                                {g.healthy ? 'Verified' : 'Using Jira fallback'}
                              </Lozenge>
                              <Text>
                                {info.label} — last checked {g.checkedAt.slice(0, 16)}
                              </Text>
                            </Inline>
                            <Text>
                              Capability: {info.capability}.
                              {!g.healthy
                                ? ' Recovery: verify org-admin Graph access and persisted query key above.'
                                : ''}
                            </Text>
                          </Stack>
                        );
                      })
                    )}
                  </Stack>
                </Box>

                {/* Live integration readiness */}
                <Box padding="space.150" backgroundColor="elevation.surface.sunken">
                  <Stack space="space.100">
                    <Heading as="h4">Live integration readiness</Heading>
                    {sectionErrors['readiness'] ? (
                      <SectionMessage appearance="warning">
                        <Text>{sectionErrors['readiness']}</Text>
                      </SectionMessage>
                    ) : readiness?.capabilities?.length ? (
                      readiness.capabilities.map((cap) => {
                        const badge = readinessDisplay(cap.status);
                        return (
                          <Stack key={cap.key} space="space.025">
                            <Inline space="space.100" alignBlock="center" shouldWrap>
                              <Lozenge appearance={badge.appearance}>{badge.label}</Lozenge>
                              <Text>
                                {cap.label}
                                {cap.owner ? ` (Owner: ${cap.owner})` : ''}
                              </Text>
                            </Inline>
                            <Text>{cap.explanation}</Text>
                            {cap.recoveryAction ? (
                              <Text>Next step: {cap.recoveryAction}</Text>
                            ) : null}
                          </Stack>
                        );
                      })
                    ) : (
                      <Text>Readiness status not loaded yet.</Text>
                    )}
                  </Stack>
                </Box>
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
