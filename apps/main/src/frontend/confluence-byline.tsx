import React from 'react';
import ForgeReconciler, {
  Box,
  Heading,
  Inline,
  Lozenge,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { ResolverView } from './resolver-view';
import type { PageCloseCallsResponse } from '@close-call/contracts';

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
      {(data) => (
        <Box padding="space.150">
          <Stack space="space.100">
            <Heading as="h4">Close calls linked to this page</Heading>
            {data.restrictedCount > 0 ? (
              <Text>
                {data.restrictedCount === 1
                  ? '1 close call from a restricted source'
                  : `${data.restrictedCount} close calls from restricted sources`}
              </Text>
            ) : null}
            {data.closeCalls.length === 0 && data.restrictedCount === 0 ? (
              <Text>No recorded close calls linked to this page yet.</Text>
            ) : (
              data.closeCalls.map((cc) => (
                <Stack key={cc.id} space="space.050">
                  <Inline space="space.100" shouldWrap>
                    {cc.faultVectorName ? <Lozenge>{cc.faultVectorName}</Lozenge> : null}
                    {cc.saveLayerName ? <Lozenge>{cc.saveLayerName}</Lozenge> : null}
                    {cc.isDemo ? <Lozenge>Demo data</Lozenge> : null}
                  </Inline>
                  <Text>{cc.consequence}</Text>
                </Stack>
              ))
            )}
          </Stack>
        </Box>
      )}
    </ResolverView>
  );
}

ForgeReconciler.render(<ConfluenceBylineApp />);
