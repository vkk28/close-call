import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Checkbox,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invokeResolver } from './bridge';
import type {
  Advisory,
  CloseCallSummary,
  ConfirmCloseCallResponse,
  GetIssueCloseCallsResponse,
  GetSettingsResponse,
  ImpactClass,
  ProtectionStatus,
  SuggestionCard,
} from '@close-call/contracts';

type Choices = Pick<GetSettingsResponse, 'layers' | 'faultVectors' | 'areas'>;

const CREATE_AREA_VALUE = '__create__';
const INITIAL_RECORDS_SHOWN = 3;
const CONSEQUENCE_MAX = 280;
const AREA_NAME_MAX = 80;
const PROPOSED_FIX_MAX = 600;
const DISALLOWED_TEXT_RE =
  /@|\[~|\b(?:authorization|password|secret|api[_-]?key|token)\s*[:=]\s*\S+|\bbearer\s+[\w.~-]{8,}|-----BEGIN .*PRIVATE KEY|\b[\w-]{40,}\b|\x60{3}|^@@ /im;

interface SaveOutcome {
  savedLine: string;
  createdRefs: string[];
  createdComponent: string | null;
  unsentDrafts: string[];
  partialFailures: string[];
  graphFallbackNotice: string | null;
}

function buildSaveOutcome(result: ConfirmCloseCallResponse): SaveOutcome {
  return {
    savedLine: 'Close call recorded on this work item.',
    createdRefs: result.createdArtifactRefs ?? [],
    createdComponent: result.createdComponentName ?? null,
    unsentDrafts: result.unsentDrafts ?? [],
    partialFailures: result.partialFailures ?? [],
    graphFallbackNotice: result.graphFallbackNotice ?? null,
  };
}

function statusBadge(status: ProtectionStatus): {
  label: string;
  appearance: 'removed' | 'success' | 'moved' | 'default';
} {
  if (status === 'protection_lost') return { label: 'Protection lost', appearance: 'removed' };
  if (status === 'protected') return { label: 'Protected', appearance: 'success' };
  if (status === 'needs_recheck') return { label: 'Needs recheck', appearance: 'moved' };
  if (status === 'inconclusive') return { label: 'Inconclusive', appearance: 'moved' };
  return { label: 'Unverified', appearance: 'default' };
}

function validateSummaryField(text: string, max: number, label: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > max) {
    return `${label} exceeds the ${max}-character limit (${trimmed.length}/${max}).`;
  }
  if (trimmed && DISALLOWED_TEXT_RE.test(trimmed)) {
    return `${label} cannot include @mentions, credentials, long tokens, or code blocks.`;
  }
  return null;
}

const IMPACT_OPTIONS = [
  { label: 'Customer-visible', value: 'customer' },
  { label: 'Money / billing', value: 'money' },
  { label: 'Data loss / corruption', value: 'data' },
  { label: 'Security / tenant', value: 'security' },
  { label: 'Outage / availability', value: 'outage' },
  { label: 'Minor (kept off map)', value: 'minor' },
];

const DISMISS_OPTIONS: { label: string; value: 'not_a_close_call' | 'trivial' | 'duplicate' }[] = [
  { label: 'Not a close call', value: 'not_a_close_call' },
  { label: 'Trivial', value: 'trivial' },
  { label: 'Duplicate', value: 'duplicate' },
];

function EffectsPreview({
  confidential,
  catcherHidden,
  impactClass,
  creatingAreaName,
  createJiraComponent,
  shouldHaveLayerIds,
  caughtByLayerId,
  settings,
  hasProposedFix,
  verb,
}: {
  confidential: boolean;
  catcherHidden: boolean;
  impactClass: ImpactClass;
  creatingAreaName: string;
  createJiraComponent: boolean;
  shouldHaveLayerIds: string[];
  caughtByLayerId: string;
  settings: Choices | null;
  hasProposedFix: boolean;
  verb: 'confirm' | 'save';
}) {
  const activeLayers = settings?.layers ?? [];
  const gapLayers = shouldHaveLayerIds
    .filter((id) => id !== caughtByLayerId)
    .map((id) => activeLayers.find((l) => l.id === id))
    .filter((l): l is NonNullable<typeof l> => Boolean(l));

  const workItemLayers = gapLayers.filter(
    (l) => l.keyName !== 'ai_review' && l.keyName !== 'design_review',
  );
  const hasGuardrail = gapLayers.some((l) => l.keyName === 'ai_review');
  const hasChecklist = gapLayers.some((l) => l.keyName === 'design_review');

  const effects: string[] = [];
  if (confidential) {
    effects.push(
      'Saves a confidential close call record on this work item (no reporter or catcher identity stored).',
    );
    if (creatingAreaName) {
      effects.push(
        `Creates Close Call area "${creatingAreaName}" (no Jira component is created in confidential mode).`,
      );
    }
    if (gapLayers.length > 0) {
      effects.push(
        `Records ${gapLayers.length} missing defense gap(s) internally — skips Jira work items, Confluence drafts, AI guardrail drafts, and team request drafts.`,
      );
    }
  } else {
    effects.push(
      catcherHidden
        ? 'Saves a confirmed close call record visible to this project (your name is hidden on team views).'
        : 'Saves a confirmed close call record visible to members with access to this project.',
    );
    if (creatingAreaName) {
      effects.push(
        createJiraComponent
          ? `Creates Close Call area "${creatingAreaName}" and a matching Jira component.`
          : `Creates Close Call area "${creatingAreaName}" (stored in Close Call only).`,
      );
    }
    if (workItemLayers.length > 0) {
      effects.push(
        `Creates ${workItemLayers.length} linked Jira follow-up work item(s) for: ${workItemLayers.map((l) => l.name).join(', ')}.`,
      );
    }
    if (hasChecklist) {
      effects.push(
        'Prepares a de-identified Confluence design review checklist draft (if a Confluence space is configured).',
      );
    }
    if (hasGuardrail) {
      effects.push('Prepares an AI review guardrail draft for admin review before activation.');
    }
    if (impactClass !== 'minor') {
      effects.push(
        hasProposedFix
          ? 'Prepares an unsent team request draft (lesson kept separate from your proposed fix; nothing is sent until a lead approves it).'
          : 'Prepares an unsent team request draft if related teams exist (nothing is sent until a lead approves it).',
      );
    }
  }

  return (
    <SectionMessage appearance="information" title={`What happens when you ${verb}`}>
      <Stack space="space.050">
        {effects.map((line, i) => (
          <Text key={i}>• {line}</Text>
        ))}
        <Text>
          Privacy: original comments keep their existing Jira permissions and are never copied into
          shared drafts.
        </Text>
      </Stack>
    </SectionMessage>
  );
}

function SuggestionCardPanel({
  suggestion,
  settings,
  onDone,
}: {
  suggestion: SuggestionCard;
  settings: Choices | null;
  onDone: (outcome: SaveOutcome | string) => void;
}) {
  const [consequence, setConsequence] = useState(suggestion.consequence);
  const [impactClass, setImpactClass] = useState<ImpactClass>(suggestion.impactClass);
  const [areaChoice, setAreaChoice] = useState<string>(suggestion.areaId ?? '');
  const [newAreaName, setNewAreaName] = useState('');
  const [createJiraComponent, setCreateJiraComponent] = useState(false);
  const [faultVectorId, setFaultVectorId] = useState(
    suggestion.faultVectorId ?? settings?.faultVectors[0]?.id ?? '',
  );
  const [caughtByLayerId, setCaughtByLayerId] = useState(
    suggestion.caughtByLayerId ?? settings?.layers[4]?.id ?? settings?.layers[0]?.id ?? '',
  );
  const [shouldHaveIds, setShouldHaveIds] = useState<string[]>(suggestion.shouldHaveLayerIds);
  const [confidential, setConfidential] = useState(false);
  const [catcherHidden, setCatcherHidden] = useState(false);
  const [proposedFix, setProposedFix] = useState('');
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissReason, setDismissReason] = useState<'not_a_close_call' | 'trivial' | 'duplicate'>(
    'not_a_close_call',
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const toggleShouldHave = (layerId: string) => {
    setShouldHaveIds((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId],
    );
  };

  const handleConfidentialChange = (checked: boolean) => {
    setConfidential(checked);
    if (checked) {
      // Clear stale external choices immediately so confidential payloads never carry them.
      setCreateJiraComponent(false);
      setProposedFix('');
      setCatcherHidden(false);
    }
  };

  const creatingNewArea = areaChoice === CREATE_AREA_VALUE;
  const consError = validateSummaryField(consequence, CONSEQUENCE_MAX, 'Consequence summary');
  const areaError = creatingNewArea
    ? validateSummaryField(newAreaName, AREA_NAME_MAX, 'New area name')
    : null;
  const fixError = !confidential
    ? validateSummaryField(proposedFix, PROPOSED_FIX_MAX, 'Proposed fix')
    : null;

  const disabledReason = (() => {
    if (busy) return 'Saving in progress…';
    if (!consequence.trim()) return 'Enter what would have happened (1–280 characters) to confirm.';
    if (consError) return consError;
    if (creatingNewArea && !newAreaName.trim())
      return 'Enter a new area name (1–80 characters) or switch Area to Unassigned.';
    if (areaError) return areaError;
    if (fixError) return fixError;
    if (!faultVectorId) return 'Select a risk type before confirming.';
    if (!caughtByLayerId) return 'Select what caught this issue before confirming.';
    return null;
  })();

  const handleConfirm = async () => {
    if (disabledReason || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const result = await invokeResolver<ConfirmCloseCallResponse>('confirmCloseCall', {
        closeCallId: suggestion.id,
        consequence: consequence.trim(),
        impactClass,
        areaId: areaChoice && areaChoice !== CREATE_AREA_VALUE ? areaChoice : null,
        newAreaName: creatingNewArea && newAreaName.trim() ? newAreaName.trim() : undefined,
        createJiraComponent:
          !confidential && creatingNewArea && suggestion.canCreateJiraComponent
            ? createJiraComponent
            : false,
        faultVectorId,
        caughtByLayerId,
        shouldHaveLayerIds: shouldHaveIds,
        catcherHidden: confidential ? false : catcherHidden,
        confidential,
        proposedFix: confidential ? null : proposedFix.trim() || null,
      });
      onDone(buildSaveOutcome(result));
    } catch {
      // Draft fields stay intact for correction and retry.
      setErr('Could not confirm the close call. Your edits were kept — review fields and try again.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const handleDismiss = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      await invokeResolver('dismissSuggestion', {
        closeCallId: suggestion.id,
        reason: dismissReason,
      });
      onDone('Suggestion dismissed.');
    } catch {
      setErr('Could not dismiss the suggestion. Refresh to check its status.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const areaOptions = [
    { label: 'Unassigned', value: '' },
    ...(settings?.areas ?? []).map((a) => ({ label: a.name, value: a.id })),
    { label: 'Create new area…', value: CREATE_AREA_VALUE },
  ];

  return (
    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading as="h4">Suggested close call</Heading>
          <Lozenge appearance="inprogress">Visible only to you until confirmed</Lozenge>
          {suggestion.isDemo ? <Lozenge>Demo data</Lozenge> : null}
          {suggestion.rulesOnlyNotice ? (
            <Lozenge appearance="moved">Rules-only detector</Lozenge>
          ) : null}
        </Inline>

        {suggestion.needsCatcherInput ? (
          <SectionMessage appearance="warning">
            <Text>
              Merged signals disagreed on who caught this or which layer stopped it. Check the
              fields below before confirming.
            </Text>
          </SectionMessage>
        ) : null}

        {err ? (
          <SectionMessage appearance="error">
            <Text>{err}</Text>
          </SectionMessage>
        ) : null}

        <Text>Summarize the consequence without names, pasted comments, or secrets.</Text>
        <Label labelFor={`cc-cons-${suggestion.id}`}>
          What would have happened ({consequence.trim().length} / {CONSEQUENCE_MAX})
        </Label>
        <Textfield
          id={`cc-cons-${suggestion.id}`}
          value={consequence}
          onChange={(e) => setConsequence(e.target.value)}
        />
        {consError ? <Text>{consError}</Text> : null}

        <Label labelFor={`cc-impact-${suggestion.id}`}>Impact class</Label>
        <Select
          inputId={`cc-impact-${suggestion.id}`}
          options={IMPACT_OPTIONS}
          value={IMPACT_OPTIONS.find((o) => o.value === impactClass)}
          onChange={(opt) => {
            if (opt && !Array.isArray(opt)) setImpactClass(opt.value as ImpactClass);
          }}
        />

        <Label labelFor={`cc-area-${suggestion.id}`}>
          Area {suggestion.areaReason ? `(${suggestion.areaReason})` : ''}
        </Label>
        <Select
          inputId={`cc-area-${suggestion.id}`}
          options={areaOptions}
          value={areaOptions.find((o) => o.value === areaChoice) ?? areaOptions[0]}
          onChange={(opt) => {
            if (opt && !Array.isArray(opt)) {
              const nextVal = String(opt.value);
              setAreaChoice(nextVal);
              if (nextVal !== CREATE_AREA_VALUE) {
                setNewAreaName('');
                setCreateJiraComponent(false);
              }
            }
          }}
        />

        {creatingNewArea ? (
          <Stack space="space.100">
            <Label labelFor={`cc-new-area-${suggestion.id}`}>
              New area name ({newAreaName.trim().length} / {AREA_NAME_MAX})
            </Label>
            <Textfield
              id={`cc-new-area-${suggestion.id}`}
              placeholder="New area name (e.g. payment-client)"
              value={newAreaName}
              onChange={(e) => setNewAreaName(e.target.value)}
            />
            {areaError ? <Text>{areaError}</Text> : null}
            {!confidential && suggestion.canCreateJiraComponent ? (
              <Checkbox
                label="Also create matching Jira component"
                isChecked={createJiraComponent}
                onChange={(e) => setCreateJiraComponent(Boolean(e.target.checked))}
              />
            ) : null}
          </Stack>
        ) : null}

        {settings ? (
          <>
            <Label labelFor={`cc-fv-${suggestion.id}`}>Risk type (fault vector)</Label>
            <Select
              inputId={`cc-fv-${suggestion.id}`}
              options={settings.faultVectors.map((v) => ({ label: v.name, value: v.id }))}
              value={settings.faultVectors
                .map((v) => ({ label: v.name, value: v.id }))
                .find((o) => o.value === faultVectorId)}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) setFaultVectorId(String(opt.value));
              }}
            />

            <Label labelFor={`cc-caught-${suggestion.id}`}>What caught it</Label>
            <Select
              inputId={`cc-caught-${suggestion.id}`}
              options={settings.layers.map((l) => ({ label: l.name, value: l.id }))}
              value={settings.layers
                .map((l) => ({ label: l.name, value: l.id }))
                .find((o) => o.value === caughtByLayerId)}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) setCaughtByLayerId(String(opt.value));
              }}
            />

            <Text>What should have caught it earlier?</Text>
            <Inline space="space.100" shouldWrap>
              {settings.layers
                .filter((l) => l.active && l.id !== caughtByLayerId)
                .map((l) => (
                  <Checkbox
                    key={l.id}
                    label={l.name}
                    isChecked={shouldHaveIds.includes(l.id)}
                    onChange={() => toggleShouldHave(l.id)}
                  />
                ))}
            </Inline>
          </>
        ) : null}

        {!confidential ? (
          <Stack space="space.050">
            <Label labelFor={`cc-fix-${suggestion.id}`}>
              Optional proposed fix for shared teams — kept separate from the lesson (
              {proposedFix.trim().length} / {PROPOSED_FIX_MAX})
            </Label>
            <Textfield
              id={`cc-fix-${suggestion.id}`}
              value={proposedFix}
              onChange={(e) => setProposedFix(e.target.value)}
            />
            {fixError ? <Text>{fixError}</Text> : null}
          </Stack>
        ) : null}

        <Inline space="space.150" shouldWrap>
          <Checkbox
            label="File confidentially (stores no reporter or catcher identity)"
            isChecked={confidential}
            onChange={(e) => handleConfidentialChange(Boolean(e.target.checked))}
          />
          {!confidential ? (
            <Checkbox
              label="Hide my name on team views"
              isChecked={catcherHidden}
              onChange={(e) => setCatcherHidden(Boolean(e.target.checked))}
            />
          ) : null}
        </Inline>

        <EffectsPreview
          confidential={confidential}
          catcherHidden={catcherHidden}
          impactClass={impactClass}
          creatingAreaName={creatingNewArea ? newAreaName.trim() : ''}
          createJiraComponent={createJiraComponent}
          shouldHaveLayerIds={shouldHaveIds}
          caughtByLayerId={caughtByLayerId}
          settings={settings}
          hasProposedFix={Boolean(proposedFix.trim())}
          verb="confirm"
        />

        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Button appearance="primary" isDisabled={Boolean(disabledReason)} onClick={handleConfirm}>
            {busy ? 'Confirming…' : 'Confirm close call'}
          </Button>
          <Button isDisabled={busy} onClick={() => setDismissOpen((v) => !v)}>
            {dismissOpen ? 'Cancel dismiss' : 'Dismiss suggestion'}
          </Button>
        </Inline>
        {disabledReason && !busy ? <Text>{disabledReason}</Text> : null}

        {dismissOpen ? (
          <Box padding="space.100" backgroundColor="elevation.surface">
            <Stack space="space.100">
              <Label labelFor={`cc-dismiss-reason-${suggestion.id}`}>Reason for dismissing</Label>
              <Select
                inputId={`cc-dismiss-reason-${suggestion.id}`}
                options={DISMISS_OPTIONS}
                value={DISMISS_OPTIONS.find((o) => o.value === dismissReason)}
                onChange={(opt) => {
                  if (opt && !Array.isArray(opt)) {
                    setDismissReason(opt.value as 'not_a_close_call' | 'trivial' | 'duplicate');
                  }
                }}
              />
              <Inline space="space.100">
                <Button isDisabled={busy} onClick={handleDismiss}>
                  Confirm dismiss
                </Button>
              </Inline>
            </Stack>
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
}

function RecordedItemCard({ cc }: { cc: CloseCallSummary }) {
  const [expanded, setExpanded] = useState(false);
  const badge = statusBadge(cc.protectionStatus);

  return (
    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
      <Stack space="space.075">
        <Heading as="h5">{cc.consequence}</Heading>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={badge.appearance}>{badge.label}</Lozenge>
          <Text>{cc.occurredAt.slice(0, 10)}</Text>
          {cc.isDemo ? <Lozenge>Demo data</Lozenge> : null}
          <Button appearance="subtle" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Hide details' : 'Show details'}
          </Button>
        </Inline>
        {expanded ? (
          <Stack space="space.050">
            <Text>
              Area: {cc.areaName ?? 'Unassigned'} · Risk type:{' '}
              {cc.faultVectorName ?? 'Uncategorized'}
            </Text>
            <Text>
              Stopped by: {cc.saveLayerName ?? 'Unknown'} · First spotted by: {cc.catcherDisplay} ·
              Open protection gaps: {cc.openHoleCount}
            </Text>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}

function groupAdvisoriesByArea(advisories: Advisory[]): [string, Advisory[]][] {
  const groups = new Map<string, Advisory[]>();
  for (const adv of advisories) {
    const key = adv.areaName || 'General';
    const arr = groups.get(key) ?? [];
    arr.push(adv);
    groups.set(key, arr);
  }
  return [...groups.entries()];
}

export function IssuePanelApp() {
  const ctx = useProductContext();
  const ext = (ctx?.extension ?? {}) as Record<string, unknown>;
  const issue = (ext['issue'] ?? {}) as { id?: string; key?: string };
  const project = (ext['project'] ?? {}) as { id?: string; key?: string };
  const issueId = String(issue.id ?? '');
  const projectId = String(project.key ?? project.id ?? '');

  if (!ctx) return <Text>Loading work item…</Text>;
  if (!issueId || !projectId) return <Text>Open a Jira work item to review its close calls.</Text>;
  return <IssuePanel key={projectId + ':' + issueId} issueId={issueId} projectId={projectId} />;
}

function IssuePanel({ issueId, projectId }: { issueId: string; projectId: string }) {
  const [data, setData] = useState<GetIssueCloseCallsResponse | null>(null);
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  const [plainNotice, setPlainNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [manualArea, setManualArea] = useState('');
  const [manualNewArea, setManualNewArea] = useState('');
  const [testGap, setTestGap] = useState(false);
  const [settings, setSettings] = useState<Choices | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [showPrivacyInfo, setShowPrivacyInfo] = useState(false);
  const [showOtherRisks, setShowOtherRisks] = useState(false);
  const [showAllRecords, setShowAllRecords] = useState(false);
  const [showRouteHint, setShowRouteHint] = useState(false);

  const [manualConsequence, setManualConsequence] = useState('');
  const [manualImpact, setManualImpact] = useState<ImpactClass>('customer');
  const [manualFv, setManualFv] = useState('');
  const [manualLayer, setManualLayer] = useState('');
  const [manualConfidential, setManualConfidential] = useState(false);

  const savingRef = useRef(false);
  const generation = useRef(0);

  const reload = async (nextFeedback?: SaveOutcome | string) => {
    const current = ++generation.current;
    if (typeof nextFeedback === 'string') {
      setOutcome(null);
      setPlainNotice(nextFeedback);
    } else if (nextFeedback) {
      setOutcome(nextFeedback);
      setPlainNotice('');
    }
    if (!issueId || !projectId) return;
    setLoading(true);
    setError(null);
    try {
      const [res, setRes] = await Promise.all([
        invokeResolver<GetIssueCloseCallsResponse>('getIssueCloseCalls', {
          issueId,
          projectId,
        }),
        invokeResolver<Choices>('getSettings', { scopeKey: `project:${projectId}` }),
      ]);
      if (current !== generation.current) return;
      setData(res);
      setSettings(setRes);
      setManualFv(
        (prev) => prev || setRes.faultVectors.find((v) => v.active && v.keyName === 'other')?.id || '',
      );
      setManualLayer(
        (prev) =>
          prev || setRes.layers.find((l) => l.active && l.keyName === 'human_review')?.id || '',
      );
    } catch {
      if (current === generation.current) {
        setData(null);
        setError('Could not load Close Call. Check your access to this work item and try again.');
      }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
    return () => {
      generation.current++;
    };
  }, [issueId, projectId]);

  const testLayer = settings?.layers.find((l) => l.active && l.keyName === 'tests');
  const creatingManualArea = manualArea === CREATE_AREA_VALUE;
  const manualConsError = validateSummaryField(
    manualConsequence,
    CONSEQUENCE_MAX,
    'Consequence summary',
  );
  const manualAreaError = creatingManualArea
    ? validateSummaryField(manualNewArea, AREA_NAME_MAX, 'New area name')
    : null;

  const manualDisabledReason = (() => {
    if (saving) return 'Saving in progress…';
    if (!manualConsequence.trim())
      return 'Enter what would have happened (1–280 characters) to enable saving.';
    if (manualConsError) return manualConsError;
    if (creatingManualArea && !manualNewArea.trim())
      return 'Enter a new area name (1–80 characters) or select Unassigned.';
    if (manualAreaError) return manualAreaError;
    if (!manualFv) return 'Select a risk type to enable saving.';
    if (!manualLayer) return 'Select what caught this issue to enable saving.';
    return null;
  })();

  const handleManualReport = async () => {
    if (manualDisabledReason || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        projectId,
        issueId,
        consequence: manualConsequence.trim(),
        impactClass: manualImpact,
        areaId: manualArea && manualArea !== CREATE_AREA_VALUE ? manualArea : null,
        faultVectorId: manualFv,
        caughtByLayerId: manualLayer,
        shouldHaveLayerIds:
          testLayer && testLayer.id !== manualLayer && testGap ? [testLayer.id] : [],
        confidential: manualConfidential,
        catcherHidden: false,
      };
      if (creatingManualArea && manualNewArea.trim()) {
        payload['newAreaName'] = manualNewArea.trim();
      }
      const result = await invokeResolver<ConfirmCloseCallResponse>('reportCloseCall', payload);
      setManualConsequence('');
      setShowManual(false);
      setManualArea('');
      setManualNewArea('');
      setManualConfidential(false);
      setManualImpact('customer');
      setTestGap(false);
      await reload(buildSaveOutcome(result));
    } catch {
      // Preserve draft edits so the user can recover without retyping.
      setError('Could not save the close call. Your draft was kept — check fields and try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const options = (items: { id: string; name: string; active?: boolean }[] = []) =>
    items.filter((i) => i.active !== false).map((i) => ({ value: i.id, label: i.name }));
  const areaOptions = [
    { value: '', label: 'Unassigned' },
    ...options(settings?.areas),
    { value: CREATE_AREA_VALUE, label: 'Create new area…' },
  ];
  const vectors = options(settings?.faultVectors);
  const defenses = options(settings?.layers);

  if (loading) return <Text>Loading Close Call records...</Text>;

  const allAdvisories = data?.advisories ?? [];
  const primaryAdvisory =
    allAdvisories.find((a) => a.protectionLost) ?? allAdvisories[0] ?? null;
  const otherAdvisories = primaryAdvisory
    ? allAdvisories.filter((a) => a !== primaryAdvisory)
    : [];
  const groupedOtherAdvisories = groupAdvisoriesByArea(otherAdvisories);

  const allCloseCalls = data?.closeCalls ?? [];
  const visibleCloseCalls = showAllRecords
    ? allCloseCalls
    : allCloseCalls.slice(0, INITIAL_RECORDS_SHOWN);
  const hiddenCount = Math.max(0, allCloseCalls.length - INITIAL_RECORDS_SHOWN);

  return (
    <Stack space="space.200">
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
          <Button onClick={() => void reload()}>Retry</Button>
        </SectionMessage>
      ) : null}

      {plainNotice ? (
        <SectionMessage appearance="success">
          <Text>{plainNotice}</Text>
        </SectionMessage>
      ) : null}

      {outcome ? (
        <Stack space="space.100">
          <SectionMessage appearance="success" title="Saved">
            <Stack space="space.050">
              <Text>{outcome.savedLine}</Text>
              {outcome.createdRefs.length > 0 ? (
                <Text>Created references: {outcome.createdRefs.join(', ')}.</Text>
              ) : null}
              {outcome.createdComponent ? (
                <Text>Created Jira component: {outcome.createdComponent}.</Text>
              ) : null}
              {outcome.unsentDrafts.length > 0 ? (
                <Text>
                  Unsent drafts prepared (nothing sent externally): {outcome.unsentDrafts.join('; ')}.
                </Text>
              ) : null}
              {outcome.graphFallbackNotice ? <Text>{outcome.graphFallbackNotice}</Text> : null}
            </Stack>
          </SectionMessage>
          {outcome.partialFailures.length > 0 ? (
            <SectionMessage appearance="warning" title="Some follow-up actions did not complete">
              <Stack space="space.050">
                {outcome.partialFailures.map((pf, idx) => (
                  <Text key={idx}>• {pf}</Text>
                ))}
                <Text>
                  The close call itself is already saved — do not resubmit the form or you would
                  create a duplicate record.
                </Text>
              </Stack>
            </SectionMessage>
          ) : null}
        </Stack>
      ) : null}

      {data?.budgetExhausted ? (
        <SectionMessage appearance="warning">
          <Text>Daily LLM budget reached; rules-only detection is active.</Text>
        </SectionMessage>
      ) : null}

      {/* Top urgent finding: 1 lost safeguard (or top advisory) + affected area + clear route */}
      {primaryAdvisory ? (
        <SectionMessage
          appearance={primaryAdvisory.protectionLost ? 'error' : 'warning'}
          title={
            primaryAdvisory.protectionLost
              ? `Protection lost in ${primaryAdvisory.areaName}`
              : `Defense advisory in ${primaryAdvisory.areaName}`
          }
        >
          <Stack space="space.100">
            <Text>{primaryAdvisory.message}</Text>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Button appearance="subtle" onClick={() => setShowRouteHint((v) => !v)}>
                Review in Close Call
              </Button>
              <Text>Project ({projectId}) → Close Call → Compare runs</Text>
            </Inline>
            {showRouteHint ? (
              <Text>
                Open the project sidebar for {projectId}, select Close Call, then choose Compare
                runs for {primaryAdvisory.areaName} ({primaryAdvisory.faultVectorName}).
              </Text>
            ) : null}
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Primary action row kept immediately accessible at the top */}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button
          appearance={primaryAdvisory ? 'default' : 'primary'}
          isDisabled={saving || !data}
          onClick={() => setShowManual((v) => !v)}
        >
          {showManual ? 'Cancel' : 'Report a close call'}
        </Button>
        {otherAdvisories.length > 0 ? (
          <Button onClick={() => setShowOtherRisks((v) => !v)}>
            {showOtherRisks
              ? `Hide other risks (${otherAdvisories.length})`
              : `Other risks (${otherAdvisories.length})`}
          </Button>
        ) : null}
        <Button onClick={() => void reload()} isDisabled={saving}>
          Refresh
        </Button>
        <Button onClick={() => setShowPrivacyInfo((v) => !v)}>
          {showPrivacyInfo ? 'Hide privacy details' : 'What Close Call knows'}
        </Button>
      </Inline>

      {/* Collapsible lower-priority advisories grouped by area */}
      {showOtherRisks && groupedOtherAdvisories.length > 0 ? (
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.150">
            <Heading as="h4">Other risks ({otherAdvisories.length})</Heading>
            {groupedOtherAdvisories.map(([areaName, items]) => (
              <Stack key={areaName} space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Heading as="h5">{areaName}</Heading>
                  <Lozenge>{items.length}</Lozenge>
                </Inline>
                {items.map((adv, idx) => (
                  <Text key={idx}>
                    • {adv.faultVectorName}: {adv.message}
                  </Text>
                ))}
              </Stack>
            ))}
          </Stack>
        </Box>
      ) : null}

      {showPrivacyInfo ? (
        <SectionMessage appearance="information" title="What Close Call knows">
          <Stack space="space.050">
            <Text>
              Original comments: retrieved only when permitted by your current Jira/Confluence
              permissions.
            </Text>
            <Text>
              Source code, diffs, AI prompts, and raw model responses: processed transiently and
              never stored in Forge SQL or logs.
            </Text>
            <Text>
              Approved lessons: stored in controlled, deidentified form. Who introduced a problem is
              never recorded, and individual identities never cross team boundaries.
            </Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {showManual ? (
        <Box padding="space.150" backgroundColor="elevation.surface.sunken">
          <Stack space="space.100">
            <Heading as="h4">Report a close call</Heading>
            <Text>Summarize the consequence without names, pasted comments, or secrets.</Text>
            <Label labelFor="cc-man-cons">
              What would have happened ({manualConsequence.trim().length} / {CONSEQUENCE_MAX})
            </Label>
            <Textfield
              id="cc-man-cons"
              value={manualConsequence}
              onChange={(e) => setManualConsequence(e.target.value)}
            />
            {manualConsError ? <Text>{manualConsError}</Text> : null}

            <Label labelFor="cc-man-imp">Impact class</Label>
            <Select
              inputId="cc-man-imp"
              options={IMPACT_OPTIONS}
              value={IMPACT_OPTIONS.find((o) => o.value === manualImpact)}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) setManualImpact(opt.value as ImpactClass);
              }}
            />

            <Label labelFor="cc-man-area">Area</Label>
            <Select
              inputId="cc-man-area"
              options={areaOptions}
              value={areaOptions.find((a) => a.value === manualArea) ?? areaOptions[0]}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) {
                  const nextArea = String(opt.value);
                  setManualArea(nextArea);
                  if (nextArea !== CREATE_AREA_VALUE) setManualNewArea('');
                }
              }}
            />
            {creatingManualArea ? (
              <Stack space="space.050">
                <Label labelFor="cc-man-new-area">
                  New area name ({manualNewArea.trim().length} / {AREA_NAME_MAX})
                </Label>
                <Textfield
                  id="cc-man-new-area"
                  placeholder="New area name (e.g. payment-client)"
                  value={manualNewArea}
                  onChange={(e) => setManualNewArea(e.target.value)}
                />
                {manualAreaError ? <Text>{manualAreaError}</Text> : null}
              </Stack>
            ) : null}

            <Label labelFor="cc-man-vector">Risk type (fault vector)</Label>
            <Select
              inputId="cc-man-vector"
              options={vectors}
              value={vectors.find((v) => v.value === manualFv)}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) setManualFv(String(opt.value));
              }}
            />

            <Label labelFor="cc-man-layer">What caught it</Label>
            <Select
              inputId="cc-man-layer"
              options={defenses}
              value={defenses.find((l) => l.value === manualLayer)}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) setManualLayer(String(opt.value));
              }}
            />

            {testLayer && testLayer.id !== manualLayer ? (
              <Checkbox
                label={
                  manualConfidential
                    ? 'Record a missing test (no Jira work item created)'
                    : 'Create a missing-test work item'
                }
                isChecked={testGap}
                onChange={(e) => setTestGap(Boolean(e.target.checked))}
              />
            ) : null}
            <Checkbox
              label="File confidentially and skip external actions"
              isChecked={manualConfidential}
              onChange={(e) => setManualConfidential(Boolean(e.target.checked))}
            />

            <EffectsPreview
              confidential={manualConfidential}
              catcherHidden={false}
              impactClass={manualImpact}
              creatingAreaName={creatingManualArea ? manualNewArea.trim() : ''}
              createJiraComponent={false}
              shouldHaveLayerIds={
                testLayer && testLayer.id !== manualLayer && testGap ? [testLayer.id] : []
              }
              caughtByLayerId={manualLayer}
              settings={settings}
              hasProposedFix={false}
              verb="save"
            />

            <Button
              appearance="primary"
              isDisabled={Boolean(manualDisabledReason)}
              onClick={handleManualReport}
            >
              {saving ? 'Saving…' : 'Save close call'}
            </Button>
            {manualDisabledReason && !saving ? <Text>{manualDisabledReason}</Text> : null}
          </Stack>
        </Box>
      ) : null}

      {/* Foreshadowing for incidents */}
      {data?.foreshadowing && data.foreshadowing.items.length > 0 ? (
        <SectionMessage
          appearance="information"
          title={`Foreshadowed by ${data.foreshadowing.items.length} earlier close call(s)`}
        >
          <Stack space="space.050">
            {data.foreshadowing.fallbackNotice ? (
              <Text>{data.foreshadowing.fallbackNotice}</Text>
            ) : null}
            {data.foreshadowing.items.map((item) => (
              <Text key={item.closeCallId}>
                • {item.consequence} ({item.occurredAt.slice(0, 10)})
                {item.isDemo ? ' [Demo data]' : ''}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Private suggestions visible only to the likely catcher */}
      {data?.suggestions.map((sug) => (
        <SuggestionCardPanel
          key={sug.id}
          suggestion={sug}
          settings={settings}
          onDone={(res) => void reload(res)}
        />
      ))}

      {/* Confirmed close calls on this work item */}
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading as="h4">Recorded on this work item ({allCloseCalls.length})</Heading>
          <Text>Project-wide totals are in Project ({projectId}) → Close Call.</Text>
        </Inline>

        {data && data.restrictedCount > 0 ? (
          <SectionMessage appearance="information">
            <Text>
              {data.restrictedCount === 1
                ? '1 close call from a restricted source is hidden from this view.'
                : `${data.restrictedCount} close calls from restricted sources are hidden from this view.`}
            </Text>
          </SectionMessage>
        ) : null}

        {data &&
        data.restrictedCount === 0 &&
        allCloseCalls.length === 0 &&
        data.suggestions.length === 0 ? (
          <Text>
            No recorded close calls on this work item yet. Comment &ldquo;good catch...&rdquo; or
            use Report a close call above. Close Call never records who introduced a problem.
          </Text>
        ) : (
          <Stack space="space.100">
            {visibleCloseCalls.map((cc) => (
              <RecordedItemCard key={cc.id} cc={cc} />
            ))}
            {hiddenCount > 0 ? (
              <Inline space="space.100">
                <Button onClick={() => setShowAllRecords((v) => !v)}>
                  {showAllRecords
                    ? `Show fewer (${INITIAL_RECORDS_SHOWN})`
                    : `View all ${allCloseCalls.length}`}
                </Button>
              </Inline>
            ) : null}
          </Stack>
        )}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(<IssuePanelApp />);
