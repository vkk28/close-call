import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { view } from '@forge/bridge';
import { projectKey, ResolverView } from './resolver-view';
import type { GadgetSummary } from '@close-call/contracts';

function ConfigureGadget({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const projectId = projectKey(value);

  async function save() {
    if (!projectId || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await view.submit({ projectId });
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Stack space="space.100">
      <Label labelFor="project-key">Jira project key</Label>
      <Textfield
        id="project-key"
        value={value}
        isDisabled={saving}
        onChange={(e) => {
          setValue(e.target.value);
          setFailed(false);
        }}
      />
      <Text>Enter the letters before the issue number, for example BILL in BILL-123.</Text>
      {failed && (
        <SectionMessage appearance="error">
          <Text>Could not save this gadget. Try again.</Text>
        </SectionMessage>
      )}
      <Button appearance="primary" isDisabled={saving || !projectId} onClick={save}>
        {saving ? 'Saving…' : 'Save project'}
      </Button>
    </Stack>
  );
}

export function DashboardGadgetApp() {
  const ctx = useProductContext();
  if (!ctx) return <Text>Loading dashboard…</Text>;
  const ext = ctx.extension as
    { entryPoint?: string; gadgetConfiguration?: { projectId?: string } } | undefined;
  const projectId = projectKey(ext?.gadgetConfiguration?.projectId);
  if (ext?.entryPoint === 'edit') return <ConfigureGadget key={projectId} initial={projectId} />;
  if (!projectId) return <Text>Edit this gadget to choose a Jira project.</Text>;

  return (
    <ResolverView<GadgetSummary>
      name="getGadgetSummary"
      payload={{ projectId }}
      label="defense summary"
    >
      {(summary) => (
        <Box padding="space.150">
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Heading as="h4">
                {summary.projectId} · Last {summary.windowDays} days
              </Heading>
              {summary.hasDemoData ? <Lozenge>Demo data</Lozenge> : null}
            </Inline>
            {summary.notEnoughData && <Text>Not enough data yet to compare defenses.</Text>}
            <Inline space="space.150" shouldWrap>
              <Lozenge>{summary.recordedCloseCalls} recorded close calls</Lozenge>
              <Lozenge appearance={summary.escapes > 0 ? 'removed' : 'default'}>
                {summary.escapes} escapes
              </Lozenge>
              <Lozenge>{summary.openHoles} open holes</Lozenge>
              <Lozenge appearance={summary.protectionLostCount > 0 ? 'removed' : 'default'}>
                {summary.protectionLostCount} protection lost
              </Lozenge>
            </Inline>
            {summary.protectionLostAlerts.map((alert) => (
              <SectionMessage key={alert.safeguardId} appearance="error" title={alert.headline}>
                <Text>{alert.reason}</Text>
              </SectionMessage>
            ))}
            <Text>
              Counts recorded close calls only. Silent catches by tests and CI are undercounted.
            </Text>
          </Stack>
        </Box>
      )}
    </ResolverView>
  );
}

ForgeReconciler.render(<DashboardGadgetApp />);
