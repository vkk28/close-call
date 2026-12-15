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
  const hasInvalidKey = value.trim().length > 0 && !projectId;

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
        placeholder="BILL"
        isDisabled={saving}
        onChange={(e) => {
          setValue(e.target.value);
          setFailed(false);
        }}
      />
      <Text>
        {hasInvalidKey
          ? 'Invalid project key. Use letters, digits, or underscores starting with a letter (for example BILL in BILL-123).'
          : 'Enter the letters before the issue number, for example BILL in BILL-123.'}
      </Text>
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
    | { entryPoint?: string; gadgetConfiguration?: { projectId?: string } }
    | undefined;
  const rawConfigured = ext?.gadgetConfiguration?.projectId;
  const projectId = projectKey(rawConfigured);
  if (ext?.entryPoint === 'edit') return <ConfigureGadget key={projectId} initial={projectId} />;
  if (!projectId) {
    return (
      <Text>
        {typeof rawConfigured === 'string' && rawConfigured.trim()
          ? 'Invalid Jira project key configured. Edit this gadget and enter a key such as BILL (from BILL-123).'
          : 'Edit this gadget to choose a Jira project (for example BILL).'}
      </Text>
    );
  }

  return (
    <ResolverView<GadgetSummary>
      name="getGadgetSummary"
      payload={{ projectId }}
      label="defense summary"
    >
      {(summary) => {
        const lostTotal = summary.protectionLostCount ?? summary.protectionLostAlerts.length;
        const shownAlerts = summary.protectionLostAlerts.length;
        const isEmpty = summary.recordedCloseCalls === 0 && lostTotal === 0;

        return (
          <Box padding="space.150">
            <Stack space="space.150">
              {/* 1. Project & period */}
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Heading as="h4">
                  {summary.projectId} · Last {summary.windowDays} days
                </Heading>
                <Inline space="space.050" shouldWrap>
                  <Lozenge appearance={lostTotal > 0 ? 'removed' : 'success'}>
                    {lostTotal} protection lost
                  </Lozenge>
                  {summary.hasDemoData ? <Lozenge>Demo data</Lozenge> : null}
                </Inline>
              </Inline>

              {/* 2. Current losses & one next step BEFORE general totals */}
              {lostTotal > 0 ? (
                <Stack space="space.100">
                  {lostTotal > shownAlerts ? (
                    <Text>
                      Showing {shownAlerts} of {lostTotal} safeguards with protection lost.
                    </Text>
                  ) : null}
                  {summary.protectionLostAlerts.map((alert) => (
                    <SectionMessage
                      key={alert.safeguardId}
                      appearance="error"
                      title={alert.headline}
                    >
                      <Text>{alert.reason}</Text>
                    </SectionMessage>
                  ))}
                  <Text>
                    Next step: Open Project ({summary.projectId}) → Close Call → Compare runs.
                  </Text>
                </Stack>
              ) : isEmpty ? (
                <Stack space="space.050">
                  <Text>
                    No close calls recorded for {summary.projectId} in the last {summary.windowDays}{' '}
                    days (or records are restricted by project permissions).
                  </Text>
                  <Text>
                    Next step: Open Project ({summary.projectId}) → Close Call to explore the
                    read-only example or confirm a close call.
                  </Text>
                </Stack>
              ) : (
                <Text>
                  No safeguards currently report protection lost. Next step: open Project (
                  {summary.projectId}) → Close Call to review open gaps.
                </Text>
              )}

              {/* 3. General totals & caveats */}
              {summary.notEnoughData ? (
                <Text>Not enough data yet to compare defenses across layers.</Text>
              ) : null}
              <Inline space="space.100" shouldWrap>
                <Lozenge>{summary.recordedCloseCalls} recorded close calls</Lozenge>
                <Lozenge appearance={summary.escapes > 0 ? 'removed' : 'default'}>
                  {summary.escapes} escapes
                </Lozenge>
                <Lozenge>{summary.openHoles} open gaps</Lozenge>
              </Inline>
              <Text>
                Counts recorded close calls only. Silent catches by tests and CI are undercounted.
              </Text>
            </Stack>
          </Box>
        );
      }}
    </ResolverView>
  );
}

ForgeReconciler.render(<DashboardGadgetApp />);
