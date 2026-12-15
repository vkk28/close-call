import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Lozenge,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { ResolverView } from './resolver-view';
import type { PageCloseCallsResponse, ProtectionStatus } from '@close-call/contracts';

const INITIAL_BYLINE_ITEMS = 3;

function stateBadge(status?: ProtectionStatus): {
  label: string;
  appearance: 'removed' | 'success' | 'moved' | 'default';
} {
  if (status === 'protection_lost') return { label: 'Protection lost', appearance: 'removed' };
  if (status === 'protected') return { label: 'Protected', appearance: 'success' };
  if (status === 'needs_recheck') return { label: 'Needs recheck', appearance: 'moved' };
  if (status === 'inconclusive') return { label: 'Inconclusive', appearance: 'moved' };
  return { label: 'Unverified', appearance: 'default' };
}

function BylineList({ data }: { data: PageCloseCallsResponse }) {
  const [expanded, setExpanded] = useState(false);
  const total = data.closeCalls.length;
  const visible = expanded ? data.closeCalls : data.closeCalls.slice(0, INITIAL_BYLINE_ITEMS);
  const remaining = Math.max(0, total - visible.length);

  return (
    <Box padding="space.150">
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading as="h4">Close calls linked to this page</Heading>
          {total > 0 ? <Lozenge>{total} permitted</Lozenge> : null}
        </Inline>

        {data.restrictedCount > 0 ? (
          <Text>
            {data.restrictedCount === 1
              ? '1 close call from a restricted source is hidden from this view.'
              : `${data.restrictedCount} close calls from restricted sources are hidden from this view.`}
          </Text>
        ) : null}

        {total === 0 && data.restrictedCount === 0 ? (
          <Stack space="space.050">
            <Text>No recorded close calls are linked to this page yet.</Text>
            <Text>
              Records link here when a comment on this page is confirmed as a close call or when a
              team exposure check cites this page.
            </Text>
            <Text>
              Where to look next: open Project → Close Call in Jira to view project-wide history or
              try the read-only example.
            </Text>
          </Stack>
        ) : total > 0 ? (
          <Stack space="space.100">
            <Text>
              Showing {visible.length} of {total} permitted record(s) (newest first).
            </Text>
            {visible.map((cc) => {
              const badge = stateBadge(cc.protectionStatus);
              return (
                <Box key={cc.id} padding="space.100" backgroundColor="elevation.surface.sunken">
                  <Stack space="space.050">
                    <Text>{cc.consequence}</Text>
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Lozenge appearance={badge.appearance}>{badge.label}</Lozenge>
                      <Text>{cc.occurredAt.slice(0, 10)}</Text>
                      {cc.faultVectorName ? <Lozenge>{cc.faultVectorName}</Lozenge> : null}
                      {cc.saveLayerName ? <Lozenge>{cc.saveLayerName}</Lozenge> : null}
                      {cc.isDemo ? <Lozenge>Demo data</Lozenge> : null}
                    </Inline>
                  </Stack>
                </Box>
              );
            })}
            {total > INITIAL_BYLINE_ITEMS ? (
              <Inline space="space.100">
                <Button onClick={() => setExpanded((v) => !v)}>
                  {expanded ? 'Show fewer' : `Show more (${remaining} more)`}
                </Button>
              </Inline>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}

export function ConfluenceBylineApp() {
  const ctx = useProductContext();
  const ext = (ctx?.extension ?? {}) as Record<string, unknown>;
  const content = (ext['content'] ?? {}) as { id?: string };
  const pageId = String(content.id ?? '');

  if (!ctx) return <Text>Loading page…</Text>;
  if (!pageId) return <Text>Open a Confluence page to see linked close calls.</Text>;
  return (
    <ResolverView<PageCloseCallsResponse>
      name="getPageCloseCalls"
      payload={{ pageId }}
      label="linked close calls"
    >
      {(data) => <BylineList data={data} />}
    </ResolverView>
  );
}

ForgeReconciler.render(<ConfluenceBylineApp />);
