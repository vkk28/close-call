import React from 'react';
import ForgeReconciler, {
  Inline,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { ResolverView } from './resolver-view';
import type { GetIssueCloseCallsResponse } from '@close-call/contracts';

export function IssueContextGlance() {
  const ctx = useProductContext();
  const ext = (ctx?.extension ?? {}) as Record<string, unknown>;
  const issue = (ext['issue'] ?? {}) as { id?: string; key?: string };
  const project = (ext['project'] ?? {}) as { id?: string; key?: string };
  const issueId = String(issue.id ?? '');
  const projectId = String(project.key ?? project.id ?? '');

  if (!ctx) return <Text>Loading work item…</Text>;
  if (!issueId || !projectId) return <Text>Open a Jira work item to see Close Call records.</Text>;
  return (
    <ResolverView<GetIssueCloseCallsResponse>
      name="getIssueCloseCalls"
      payload={{ issueId, projectId }}
      label="close calls"
    >
      {(data) => {
        const urgentAdvisory =
          data.advisories.find((a) => a.protectionLost) ?? data.advisories[0] ?? null;
        const otherAdvisoryCount = urgentAdvisory
          ? Math.max(0, data.advisories.length - 1)
          : 0;
        return (
          <Stack space="space.100">
            <Inline space="space.100" shouldWrap>
              <Lozenge>{data.closeCalls.length} on this work item</Lozenge>
              {data.closeCalls.some((c) => c.isDemo) || data.suggestions.some((c) => c.isDemo) ? (
                <Lozenge>Demo data</Lozenge>
              ) : null}
              {data.suggestions.length > 0 ? (
                <Lozenge appearance="inprogress">{data.suggestions.length} pending for you</Lozenge>
              ) : null}
              {data.restrictedCount > 0 ? (
                <Lozenge>{data.restrictedCount} restricted</Lozenge>
              ) : null}
            </Inline>
            {urgentAdvisory ? (
              <SectionMessage
                appearance={urgentAdvisory.protectionLost ? 'error' : 'warning'}
                title={
                  urgentAdvisory.protectionLost
                    ? `Protection lost · ${urgentAdvisory.areaName}`
                    : `Advisory · ${urgentAdvisory.areaName}`
                }
              >
                <Stack space="space.050">
                  <Text>
                    {urgentAdvisory.faultVectorName}
                    {otherAdvisoryCount > 0
                      ? ` (+${otherAdvisoryCount} other risk${otherAdvisoryCount === 1 ? '' : 's'} in panel)`
                      : ''}
                  </Text>
                  <Text>
                    Inspect: Project ({projectId}) → Close Call → Compare runs
                  </Text>
                </Stack>
              </SectionMessage>
            ) : (
              <Text>
                Open the Close Call panel on this work item to review records or report a close
                call.
              </Text>
            )}
          </Stack>
        );
      }}
    </ResolverView>
  );
}

ForgeReconciler.render(<IssueContextGlance />);
