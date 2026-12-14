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
  return (
    <>
      <Label labelFor="projectId">Jira project key</Label>
      <Textfield name="projectId" />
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
  const projectId = projectKey(config?.projectId);
  const mode = config?.mode === 'design_checklist' ? 'design_checklist' : 'map_summary';
  if (!projectId)
    return <Text>Edit this macro to set a Jira project key and choose the default view.</Text>;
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
            if (mode === 'design_checklist')
              return data.checklistItems.length === 0 ? (
                <Text>No design-review checklist items recorded for this project yet.</Text>
              ) : (
                <Stack space="space.100">
                  {data.checklistItems.map((item) => (
                    <Inline key={item.holeId} space="space.100" alignBlock="center" shouldWrap>
                      <Lozenge appearance={item.patchedAt ? 'success' : 'moved'}>
                        {item.patchedAt ? 'Patched' : 'Open'}
                      </Lozenge>
                      {item.observedAt && <Lozenge>Observed</Lozenge>}
                      <Text>{item.text}</Text>
                      {item.isDemo && <Lozenge>Demo data</Lozenge>}
                    </Inline>
                  ))}
                </Stack>
              );
            const summary = data.summary;
            if (!summary)
              return <Text>Summary unavailable. Check the configured Jira project.</Text>;
            return (
              <Stack space="space.100">
                <Inline space="space.100" shouldWrap>
                  <Text>Last {summary.windowDays} days</Text>
                  <Lozenge>{summary.recordedCloseCalls} recorded close calls</Lozenge>
                  <Lozenge>{summary.escapes} escapes</Lozenge>
                  <Lozenge>{summary.openHoles} open holes</Lozenge>
                  {summary.hasDemoData && <Lozenge>Demo data</Lozenge>}
                </Inline>
                {summary.notEnoughData && <Text>Not enough data yet to compare defenses.</Text>}
                {summary.protectionLostAlerts.map((alert) => (
                  <SectionMessage key={alert.safeguardId} appearance="error" title={alert.headline}>
                    <Text>{alert.reason}</Text>
                  </SectionMessage>
                ))}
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
