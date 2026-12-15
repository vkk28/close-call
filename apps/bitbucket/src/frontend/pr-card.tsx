import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
} from '@forge/react';
import type { BridgePrCardResponseSchema } from '@close-call/contracts';
import type { z } from 'zod';
import { invokeResolver } from './bridge';

type PrCardPayload =
  | { state: 'unconfigured' | 'unavailable' }
  | { state: 'ready'; data: z.infer<typeof BridgePrCardResponseSchema> };

export function BitbucketPrCardApp() {
  const [payload, setPayload] = useState<PrCardPayload | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    invokeResolver<PrCardPayload>('getPrCardData')
      .then((result) => {
        if (active) setPayload(result);
      })
      .catch(() => {
        if (active) setPayload({ state: 'unavailable' });
      });
    return () => {
      active = false;
    };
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
      <Stack space="space.150">
        {/* 1. Lead with This pull request and changed-file matches */}
        <Stack space="space.075">
          <Heading as="h4">This pull request</Heading>
          {d.matchingChallengeCount > 0 ? (
            <SectionMessage appearance="warning" title="Changed files match active challenges">
              <Text>
                These files overlap {d.matchingChallengeCount} active replay challenge(s). Check
                which safeguard tests ran before merging.
              </Text>
            </SectionMessage>
          ) : (
            <SectionMessage appearance="information" title="No matched replay challenges">
              <Text>
                No active replay challenges match the changed files in this pull request. Zero file
                matches cannot certify a pull request — unmapped files or repository-wide losses may
                still apply.
              </Text>
            </SectionMessage>
          )}
        </Stack>

        {/* 2. Follow with Repository history (aggregate-only advisory) */}
        <Stack space="space.075">
          <Heading as="h4">Repository history</Heading>
          {d.protectionLostCount > 0 ? (
            <SectionMessage appearance="error" title="Protection lost in this repository">
              <Text>
                {d.protectionLostCount} safeguard(s) currently report protection lost in this
                repository. Review Project → Close Call → Compare runs in Jira before merging.
              </Text>
            </SectionMessage>
          ) : null}
          <Inline space="space.100" shouldWrap>
            <Lozenge>{d.closeCallCount} recorded close calls</Lozenge>
            <Lozenge>{d.openHoleCount} open gaps</Lozenge>
            {d.protectionLostCount > 0 ? (
              <Lozenge appearance="removed">{d.protectionLostCount} lost protection</Lozenge>
            ) : (
              <Lozenge appearance="success">0 lost protection</Lozenge>
            )}
          </Inline>
          <Text>
            Advisory repository totals only — no individual names or blame are stored.
          </Text>
        </Stack>

        <Inline space="space.100">
          <Button onClick={refresh}>Refresh</Button>
        </Inline>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<BitbucketPrCardApp />);
