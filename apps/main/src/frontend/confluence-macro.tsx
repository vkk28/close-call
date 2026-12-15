import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Lozenge,
  RadioGroup,
  SectionMessage,
  Stack,
  Text,
  Textfield,
  useConfig,
} from '@forge/react';
import { projectKey, ResolverView } from './resolver-view';
import type { MacroMapResponse } from '@close-call/contracts';

function Config() {
  // Confluence macro config only supports form primitives inside a fragment (no Stack/Box).
  return (
    <>
      <Label labelFor="projectId">Jira project key (for example BILL in BILL-123)</Label>
      <Textfield name="projectId" placeholder="BILL" />
      <Label labelFor="mode">Default view</Label>
      <RadioGroup
        name="mode"
        defaultValue="map_summary"
        options={[
          { label: 'Defense summary', value: 'map_summary' },
          { label: 'Design checklist', value: 'design_checklist' },
        ]}
      />
    </>
  );
}

export function ConfluenceMacroApp() {
  const config = useConfig() as { projectId?: string; mode?: string } | undefined;
  const rawProjectId = config?.projectId;
  const projectId = projectKey(rawProjectId);
  const mode = config?.mode === 'design_checklist' ? 'design_checklist' : 'map_summary';
  if (!projectId) {
    return (
      <Text>
        {typeof rawProjectId === 'string' && rawProjectId.trim()
          ? 'Invalid Jira project key. Edit this macro and enter a project key such as BILL (from BILL-123).'
          : 'Edit this macro to set a Jira project key (for example BILL) and choose the default view.'}
      </Text>
    );
  }
  return <MacroView key={projectId + mode} projectId={projectId} initial={mode} />;
}

function MacroView({
  projectId,
  initial,
}: {
  projectId: string;
  initial: MacroMapResponse['mode'];
}) {
  const [mode, setMode] = useState(initial);
  return (
    <Box padding="space.150">
      <Stack space="space.150">
        <Heading as="h4">Close Call · {projectId}</Heading>
        <Inline space="space.050" shouldWrap>
          <Button
            appearance={mode === 'map_summary' ? 'primary' : 'default'}
            onClick={() => setMode('map_summary')}
          >
            Defense summary
          </Button>
          <Button
            appearance={mode === 'design_checklist' ? 'primary' : 'default'}
            onClick={() => setMode('design_checklist')}
          >
            Design checklist
          </Button>
        </Inline>
        <ResolverView<MacroMapResponse>
          name="getMacroMap"
          payload={{ projectId, mode }}
          label={mode === 'map_summary' ? 'defense summary' : 'design checklist'}
        >
          {(data) => {
            if (mode === 'design_checklist') {
              return data.checklistItems.length === 0 ? (
                <Text>
                  No design-review checklist items recorded for {projectId} yet (or records are
                  restricted).
                </Text>
              ) : (
                <Stack space="space.100">
                  <Text>
                    Historical milestone note: Patched records that a checklist item existed — it is
                    not current CI proof.
                  </Text>
                  {data.checklistItems.map((item) => (
                    <Inline key={item.holeId} space="space.100" alignBlock="center" shouldWrap>
                      <Lozenge appearance={item.patchedAt ? 'inprogress' : 'moved'}>
                        {item.patchedAt
                          ? `Patched (historical · ${item.patchedAt.slice(0, 10)})`
                          : 'Open'}
                      </Lozenge>
                      {item.observedAt ? (
                        <Lozenge appearance="success">Observed catch</Lozenge>
                      ) : null}
                      <Text>{item.text}</Text>
                      {item.isDemo ? <Lozenge>Demo data</Lozenge> : null}
                    </Inline>
                  ))}
                </Stack>
              );
            }

            const summary = data.summary;
            if (!summary) {
              return (
                <Text>
                  Summary unavailable for {projectId}. Check that the Jira project key exists and
                  that you have project access.
                </Text>
              );
            }
            const lostTotal = summary.protectionLostCount ?? summary.protectionLostAlerts.length;
            const shownAlerts = summary.protectionLostAlerts.length;
            const isEmpty = summary.recordedCloseCalls === 0 && lostTotal === 0;

            return (
              <Stack space="space.100">
                {/* 1. Period & current protection-lost count */}
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text>
                    {projectId} · Last {summary.windowDays ?? 90} days
                  </Text>
                  <Lozenge appearance={lostTotal > 0 ? 'removed' : 'success'}>
                    {lostTotal} protection lost
                  </Lozenge>
                  {summary.hasDemoData ? <Lozenge>Demo data</Lozenge> : null}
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
                      Next step: Open Project ({projectId}) → Close Call → Compare runs.
                    </Text>
                  </Stack>
                ) : isEmpty ? (
                  <Text>
                    No close calls recorded for {projectId} in the last {summary.windowDays ?? 90}{' '}
                    days. Next step: open Project ({projectId}) → Close Call.
                  </Text>
                ) : (
                  <Text>
                    No safeguards currently report protection lost. Next step: open Project (
                    {projectId}) → Close Call to review open gaps.
                  </Text>
                )}

                {/* 3. General totals & caveats */}
                {summary.notEnoughData ? (
                  <Text>Not enough data yet to compare defenses across layers.</Text>
                ) : null}
                <Inline space="space.100" shouldWrap>
                  <Lozenge>{summary.recordedCloseCalls} recorded close calls</Lozenge>
                  <Lozenge appearance={(summary.escapes ?? 0) > 0 ? 'removed' : 'default'}>
                    {summary.escapes ?? 0} escapes
                  </Lozenge>
                  <Lozenge>{summary.openHoles ?? 0} open gaps</Lozenge>
                </Inline>
                <Text>
                  Counts recorded close calls only. Silent catches by tests and CI are undercounted.
                </Text>
              </Stack>
            );
          }}
        </ResolverView>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<ConfluenceMacroApp />);
ForgeReconciler.addConfig(<Config />);
