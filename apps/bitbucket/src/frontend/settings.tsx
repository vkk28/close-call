import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Checkbox,
  Heading,
  Label,
  SectionMessage,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invokeResolver } from './bridge';

function BitbucketSettingsApp() {
  const [bridgeUrl, setBridgeUrl] = useState('');
  const [bridgeSecret, setBridgeSecret] = useState('');
  const [mainBranch, setMainBranch] = useState('main');
  const [replayEnabled, setReplayEnabled] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    invokeResolver<{
      configured: boolean;
      bridgeUrl: string;
      mainBranch: string;
      replayEnabled: boolean;
    }>('getBridgeSettings')
      .then((res) => {
        if (!active) return;
        setLoading('ready');
        setConfigured(res.configured);
        setBridgeUrl(res.bridgeUrl);
        setMainBranch(res.mainBranch);
        setReplayEnabled(res.replayEnabled);
      })
      .catch(() => { if (active) setLoading('failed'); });
    return () => { active = false; };
  }, [attempt]);

  if (loading === 'loading') return <Text>Loading bridge settings…</Text>;
  if (loading === 'failed') {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error">
          <Text>Could not read your settings. Check workspace access and try again.</Text>
        </SectionMessage>
        <Button onClick={() => { setLoading('loading'); setAttempt((n) => n + 1); }}>Try again</Button>
      </Stack>
    );
  }

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const result = await invokeResolver<{ saved: boolean }>('saveBridgeSettings', {
        bridgeUrl,
        bridgeSecret: bridgeSecret || undefined,
        mainBranch,
        replayEnabled,
      });
      if (!result.saved) {
        setError('Check the Forge URL and branch. Paste the rotated secret when connecting or changing the URL.');
        return;
      }
      setBridgeSecret('');
      setConfigured(true);
      setStatus('Bridge configuration saved in Forge secret storage.');
    } catch {
      setError('Could not save the bridge settings. Check your access and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box padding="space.200">
      <Stack space="space.150">
        <Heading as="h3">Close Call bridge configuration</Heading>
        <Text>
          Connect this Bitbucket workspace to the main Close Call Forge app in Jira using the signed
          web trigger URL and rotated shared secret.
        </Text>
        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
        {status ? (
          <SectionMessage appearance="success">
            <Text>{status}</Text>
          </SectionMessage>
        ) : null}

        <Label labelFor="cc-bb-url">Main app web trigger URL</Label>
        <Textfield
          isDisabled={saving}
          id="cc-bb-url"
          placeholder="https://<id>.webtrigger.atlassian.app/public/..."
          value={bridgeUrl}
          onChange={(e) => setBridgeUrl(e.target.value)}
        />

        <Label labelFor="cc-bb-secret">
          Bridge shared secret {configured ? '(leave blank to keep existing secret)' : ''}
        </Label>
        <Textfield
          isDisabled={saving}
          id="cc-bb-secret"
          type="password"
          value={bridgeSecret}
          onChange={(e) => setBridgeSecret(e.target.value)}
        />

        <Label labelFor="cc-bb-branch">Default branch watched for test reports</Label>
        <Textfield
          isDisabled={saving}
          id="cc-bb-branch"
          value={mainBranch}
          onChange={(e) => setMainBranch(e.target.value)}
        />

        <Checkbox
          isDisabled={saving}
          label="Trigger close-call-replay custom pipeline on relevant pushes"
          isChecked={replayEnabled}
          onChange={(e) => setReplayEnabled(Boolean(e.target.checked))}
        />

        <Button appearance="primary" isDisabled={saving} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save bridge settings'}
        </Button>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<BitbucketSettingsApp />);
