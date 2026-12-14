import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Lozenge, SectionMessage, Stack, Text,
} from '@forge/react';
import type { BridgePrCardResponseSchema } from '@close-call/contracts';
import type { z } from 'zod';
import { invokeResolver } from './bridge';

type PrCardPayload =
  | { state: 'unconfigured' | 'unavailable' }
  | { state: 'ready'; data: z.infer<typeof BridgePrCardResponseSchema> };

function BitbucketPrCardApp() {
  const [payload, setPayload] = useState<PrCardPayload | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    invokeResolver<PrCardPayload>('getPrCardData')
      .then((result) => { if (active) setPayload(result); })
      .catch(() => { if (active) setPayload({ state: 'unavailable' }); });
    return () => { active = false; };
  }, [attempt]);

  if (!payload) return <Text>Checking changed files and repository safeguards…</Text>;
  const refresh = () => {
    setPayload(null);
    setAttempt((previous) => previous + 1);
  };
  if (payload.state !== 'ready') {
    const setup = payload.state === 'unconfigured';
    return (
      <Stack space="space.100">
        <SectionMessage appearance={setup ? 'information' : 'warning'}>
          <Text>
            {setup
              ? 'Ask a workspace admin to connect Jira in Workspace settings → Close Call bridge.'
              : 'Could not check this pull request. Check your access and the bridge connection.'}
          </Text>
        </SectionMessage>
        <Button onClick={refresh}>Try again</Button>
      </Stack>
    );
  }

  const d = payload.data;
  return (
    <Box padding="space.100">
      <Stack space="space.100">
        <Heading as="h4">Repository defenses</Heading>
        <Inline space="space.100" shouldWrap>
          <Lozenge>{d.closeCallCount} recorded close calls</Lozenge>
          <Lozenge>{d.openHoleCount} open holes</Lozenge>
          {d.protectionLostCount > 0 && (
            <Lozenge appearance="removed">{d.protectionLostCount} lost protection</Lozenge>
          )}
        </Inline>
        {d.protectionLostCount > 0 && (
          <SectionMessage appearance="error">
            <Text>Review lost protection in the Jira Defense Map before merging.</Text>
          </SectionMessage>
        )}
        {d.matchingChallengeCount > 0 ? (
          <SectionMessage appearance="warning">
            <Text>These files overlap {d.matchingChallengeCount} active replay challenge(s). Check which tests ran.</Text>
          </SectionMessage>
        ) : (
          <Text>No active replay challenges match the changed files.</Text>
        )}
        <Button onClick={refresh}>Refresh</Button>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<BitbucketPrCardApp />);
