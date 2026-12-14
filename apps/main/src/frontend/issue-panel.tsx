import React, { useEffect, useState } from 'react';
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
  GetIssueCloseCallsResponse,
  GetSettingsResponse,
  ConfirmCloseCallResponse,
  ImpactClass,
  SuggestionCard,
} from '@close-call/contracts';

type Choices = Pick<GetSettingsResponse, 'layers' | 'faultVectors' | 'areas'>;

function savedMessage(result: ConfirmCloseCallResponse) {
  const work = result.createdArtifactRefs.length
    ? ' Created ' + result.createdArtifactRefs.join(', ') + '.'
    : '';
  return (
    'Close call recorded.' +
    work +
    (result.graphFallbackNotice ? ' ' + result.graphFallbackNotice : '')
  );
}

const IMPACT_OPTIONS = [
  { label: 'Customer-visible', value: 'customer' },
  { label: 'Money / billing', value: 'money' },
  { label: 'Data loss / corruption', value: 'data' },
  { label: 'Security / tenant', value: 'security' },
  { label: 'Outage / availability', value: 'outage' },
  { label: 'Minor (kept off map)', value: 'minor' },
];

function SuggestionCardPanel({
  suggestion,
  settings,
  onDone,
}: {
  suggestion: SuggestionCard;
  settings: Choices | null;
  onDone: (message: string) => void;
}) {
  const [consequence, setConsequence] = useState(suggestion.consequence);
  const [impactClass, setImpactClass] = useState<ImpactClass>(suggestion.impactClass);
  const [areaId, setAreaId] = useState<string>(suggestion.areaId ?? '');
  const [newAreaName, setNewAreaName] = useState('');
  const [createJiraComponent, setCreateJiraComponent] = useState(false);
  const [faultVectorId, setFaultVectorId] = useState(
    suggestion.faultVectorId ?? settings?.faultVectors[0]?.id ?? '',
  );
  const [caughtByLayerId, setCaughtByLayerId] = useState(
    suggestion.caughtByLayerId ?? settings?.layers[4]?.id ?? '',
  );
  const [shouldHaveIds, setShouldHaveIds] = useState<string[]>(suggestion.shouldHaveLayerIds);
  const [confidential, setConfidential] = useState(false);
  const [catcherHidden, setCatcherHidden] = useState(false);
  const [proposedFix, setProposedFix] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toggleShouldHave = (layerId: string) => {
    setShouldHaveIds((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId],
    );
  };

  const handleConfirm = async () => {
    setBusy(true);
    setErr(null);
    try {
      const result = await invokeResolver<ConfirmCloseCallResponse>('confirmCloseCall', {
        closeCallId: suggestion.id,
        consequence: consequence.trim(),
        impactClass,
        areaId: areaId || null,
        newAreaName: !areaId && newAreaName.trim() ? newAreaName.trim() : undefined,
        createJiraComponent: suggestion.canCreateJiraComponent ? createJiraComponent : false,
        faultVectorId,
        caughtByLayerId,
        shouldHaveLayerIds: shouldHaveIds,
        catcherHidden,
        confidential,

        proposedFix: confidential ? null : proposedFix.trim() || null,
      });
      onDone(savedMessage(result));
    } catch {
      setErr('Could not confirm the save. Refresh the records before trying again.');
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async (reason: 'not_a_close_call' | 'trivial' | 'duplicate') => {
    setBusy(true);
    try {
      await invokeResolver('dismissSuggestion', { closeCallId: suggestion.id, reason });
      onDone('Suggestion dismissed.');
    } catch {
      setErr('Could not dismiss the suggestion. Refresh to check its status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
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

        <Text>Summarize the consequence without names, pasted comments or secrets.</Text>
        <Label labelFor={`cc-cons-${suggestion.id}`}>What would have happened</Label>
        <Textfield
          id={`cc-cons-${suggestion.id}`}
          value={consequence}
          onChange={(e) => setConsequence(e.target.value)}
        />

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
          options={[
            ...(settings?.areas ?? []).map((a) => ({ label: a.name, value: a.id })),
            { label: 'New area (stored in Close Call)', value: '' },
          ]}
          value={
            areaId
              ? {
                  label:
                    settings?.areas.find((a) => a.id === areaId)?.name ??
                    suggestion.areaName ??
                    'Selected area',
                  value: areaId,
                }
              : { label: 'New area (stored in Close Call)', value: '' }
          }
          onChange={(opt) => {
            if (opt && !Array.isArray(opt)) setAreaId(String(opt.value));
          }}
        />

        {!areaId ? (
          <Stack space="space.100">
            <Label labelFor={`cc-new-area-${suggestion.id}`}>New area name</Label>
            <Textfield
              id={`cc-new-area-${suggestion.id}`}
              placeholder="New area name (e.g. payment-client)"
              value={newAreaName}
              onChange={(e) => setNewAreaName(e.target.value)}
            />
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
            <Label labelFor={`cc-fv-${suggestion.id}`}>Fault vector</Label>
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

        {!confidential && (
          <>
            <Label labelFor={`cc-fix-${suggestion.id}`}>
              Optional proposed fix for shared teams (kept separate from the lesson)
            </Label>
            <Textfield
              id={`cc-fix-${suggestion.id}`}
              value={proposedFix}
              onChange={(e) => setProposedFix(e.target.value)}
            />
          </>
        )}
        {confidential && (
          <Text>
            Close Call omits your identity and skips external work items, callbacks and guardrail
            drafts. The original source keeps its existing permissions.
          </Text>
        )}
        <Inline space="space.150">
          <Checkbox
            label="File confidentially (stores no reporter or catcher identity)"
            isChecked={confidential}
            onChange={(e) => setConfidential(Boolean(e.target.checked))}
          />
          {!confidential && (
            <Checkbox
              label="Hide my name on team views"
              isChecked={catcherHidden}
              onChange={(e) => setCatcherHidden(Boolean(e.target.checked))}
            />
          )}
        </Inline>

        <Inline space="space.100">
          <Button
            appearance="primary"
            isDisabled={
              busy ||
              !consequence.trim() ||
              consequence.trim().length > 280 ||
              !faultVectorId ||
              !caughtByLayerId
            }
            onClick={handleConfirm}
          >
            Confirm close call
          </Button>
          <Button isDisabled={busy} onClick={() => handleDismiss('not_a_close_call')}>
            Not a close call
          </Button>
          <Button isDisabled={busy} onClick={() => handleDismiss('trivial')}>
            Trivial
          </Button>
          <Button isDisabled={busy} onClick={() => handleDismiss('duplicate')}>
            Duplicate
          </Button>
        </Inline>
      </Stack>
    </Box>
  );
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
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [manualArea, setManualArea] = useState('');
  const [testGap, setTestGap] = useState(false);
  const [settings, setSettings] = useState<Choices | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [showPrivacyInfo, setShowPrivacyInfo] = useState(false);
  const [manualConsequence, setManualConsequence] = useState('');
  const [manualImpact, setManualImpact] = useState<ImpactClass>('customer');
  const [manualFv, setManualFv] = useState('');
  const [manualLayer, setManualLayer] = useState('');
  const [manualConfidential, setManualConfidential] = useState(false);

  const savingRef = React.useRef(false);
  const generation = React.useRef(0);
  const reload = async (message = '') => {
    const current = ++generation.current;
    setNotice(message);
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
      setManualFv(setRes.faultVectors.find((v) => v.active && v.keyName === 'other')?.id ?? '');
      setManualLayer(setRes.layers.find((l) => l.active && l.keyName === 'human_review')?.id ?? '');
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
  const handleManualReport = async () => {
    if (!manualConsequence.trim() || savingRef.current || !manualLayer || !manualFv) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await invokeResolver<ConfirmCloseCallResponse>('reportCloseCall', {
        projectId,
        issueId,
        consequence: manualConsequence.trim(),
        impactClass: manualImpact,
        areaId: manualArea || null,
        faultVectorId: manualFv,
        caughtByLayerId: manualLayer,
        shouldHaveLayerIds:
          testLayer && testLayer.id !== manualLayer && testGap ? [testLayer.id] : [],
        confidential: manualConfidential,
        catcherHidden: false,
      });
      setManualConsequence('');
      setShowManual(false);
      setManualArea('');
      setManualConfidential(false);
      setManualImpact('customer');
      setTestGap(false);
      await reload(savedMessage(result));
    } catch {
      setError('Could not confirm the save. Refresh the records before trying again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const options = (items: { id: string; name: string; active?: boolean }[] = []) =>
    items.filter((i) => i.active !== false).map((i) => ({ value: i.id, label: i.name }));
  const areaOptions = [{ value: '', label: 'Unassigned' }, ...options(settings?.areas)];
  const vectors = options(settings?.faultVectors);
  const defenses = options(settings?.layers);

  if (loading) return <Text>Loading Close Call records...</Text>;

  return (
    <Stack space="space.200">
      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
          <Button onClick={() => void reload()}>Retry</Button>
        </SectionMessage>
      ) : null}

      {notice ? (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}
      {data?.budgetExhausted ? (
        <SectionMessage appearance="warning">
          <Text>Daily LLM budget reached; rules-only detection is active.</Text>
        </SectionMessage>
      ) : null}

      {/* Advisories (Protection lost shown first; never names a person) */}
      {data?.advisories.map((adv, idx) => (
        <SectionMessage
          key={idx}
          appearance={adv.protectionLost ? 'error' : 'warning'}
          title={adv.protectionLost ? 'Protection lost advisory' : 'Defense advisory'}
        >
          <Text>{adv.message}</Text>
        </SectionMessage>
      ))}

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
          onDone={(message) => void reload(message)}
        />
      ))}

      {/* Confirmed close calls */}
      <Inline spread="space-between" alignBlock="center">
        <Heading as="h4">Recorded close calls ({data?.closeCalls.length ?? 0})</Heading>
        <Button onClick={() => void reload()} isDisabled={saving}>
          Refresh
        </Button>
        <Button isDisabled={saving || !data} onClick={() => setShowManual((v) => !v)}>
          {showManual ? 'Cancel' : 'Report a close call'}
        </Button>
        <Button onClick={() => setShowPrivacyInfo((v) => !v)}>
          {showPrivacyInfo ? 'Hide privacy details' : 'What Close Call knows'}
        </Button>
      </Inline>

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
            <Text>Summarize the consequence without names, pasted comments or secrets.</Text>
            <Label labelFor="cc-man-cons">What would have happened</Label>
            <Textfield
              id="cc-man-cons"
              value={manualConsequence}
              onChange={(e) => setManualConsequence(e.target.value)}
            />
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
              value={areaOptions.find((a) => a.value === manualArea)}
              onChange={(opt) => {
                if (opt && !Array.isArray(opt)) setManualArea(String(opt.value));
              }}
            />
            <Label labelFor="cc-man-vector">Fault vector</Label>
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
                  manualConfidential ? 'Record a missing test' : 'Create a missing-test work item'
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
            {manualConsequence.trim().length > 280 && (
              <Text>Shorten the summary to 280 characters.</Text>
            )}
            <Button
              appearance="primary"
              isDisabled={
                saving ||
                !manualFv ||
                !manualLayer ||
                !manualConsequence.trim() ||
                manualConsequence.trim().length > 280
              }
              onClick={handleManualReport}
            >
              {saving ? 'Saving…' : 'Save close call'}
            </Button>
          </Stack>
        </Box>
      ) : null}

      {data && data.restrictedCount > 0 ? (
        <SectionMessage appearance="information">
          <Text>
            {data.restrictedCount === 1
              ? '1 close call from a restricted source'
              : `${data.restrictedCount} close calls from restricted sources`}
          </Text>
        </SectionMessage>
      ) : null}

      {data &&
      data.restrictedCount === 0 &&
      data.closeCalls.length === 0 &&
      data.suggestions.length === 0 ? (
        <Text>
          No recorded close calls on this work item yet. Comment &ldquo;good catch...&rdquo; or use
          Report a close call above. Close Call never records who introduced a problem.
        </Text>
      ) : (
        data?.closeCalls.map((cc) => (
          <Box key={cc.id} padding="space.150" backgroundColor="elevation.surface.sunken">
            <Stack space="space.050">
              <Inline space="space.100" alignBlock="center">
                <Lozenge
                  appearance={
                    cc.protectionStatus === 'protection_lost'
                      ? 'removed'
                      : cc.protectionStatus === 'protected'
                        ? 'success'
                        : 'default'
                  }
                >
                  {cc.protectionStatus.replace('_', ' ')}
                </Lozenge>
                {cc.areaName ? <Lozenge>{cc.areaName}</Lozenge> : null}
                {cc.faultVectorName ? <Lozenge>{cc.faultVectorName}</Lozenge> : null}
                {cc.isDemo ? <Lozenge>Demo data</Lozenge> : null}
              </Inline>
              <Text>{cc.consequence}</Text>
              <Text>
                Stopped by: {cc.saveLayerName ?? 'Unknown'} · First spotted by: {cc.catcherDisplay}{' '}
                · Open holes: {cc.openHoleCount}
              </Text>
            </Stack>
          </Box>
        ))
      )}
    </Stack>
  );
}

ForgeReconciler.render(<IssuePanelApp />);
