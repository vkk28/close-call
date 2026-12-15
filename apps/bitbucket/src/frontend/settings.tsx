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

const BRIDGE_SECRET_RE = /^[\w-]{43}$/;
const BRANCH_RE = /^[^\s~^:?*[\\]+$/;

function isValidBridgeUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      /^[a-z0-9-]+\.(?:webtrigger\.atlassian\.app|hello\.atlassian-dev\.net)$/.test(url.hostname) &&
      url.pathname.length > 1
    );
  } catch {
    return false;
  }
}

export function BitbucketSettingsApp() {
  const [bridgeUrl, setBridgeUrl] = useState('');
  const [savedBridgeUrl, setSavedBridgeUrl] = useState('');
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
        setSavedBridgeUrl(res.bridgeUrl);
        setMainBranch(res.mainBranch);
        setReplayEnabled(res.replayEnabled);
      })
      .catch(() => {
        if (active) setLoading('failed');
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  if (loading === 'loading') return <Text>Loading bridge settings…</Text>;
  if (loading === 'failed') {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error">
          <Text>Could not read your settings. Check workspace access and try again.</Text>
        </SectionMessage>
        <Button
          onClick={() => {
            setLoading('loading');
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </Stack>
    );
  }

  const trimmedUrl = bridgeUrl.trim();
  const trimmedSecret = bridgeSecret.trim();
  const trimmedBranch = mainBranch.trim();
  const urlChanged = configured && trimmedUrl !== savedBridgeUrl.trim();
  const secretRequired = !configured || urlChanged;

  const urlError =
    trimmedUrl.length > 0 && !isValidBridgeUrl(trimmedUrl)
      ? 'Enter a valid HTTPS Atlassian web trigger URL (for example https://<id>.webtrigger.atlassian.app/public/...), with no credentials, port, or query string.'
      : null;
  const secretError =
    trimmedSecret.length > 0 && !BRIDGE_SECRET_RE.test(trimmedSecret)
      ? 'Enter the exact 43-character rotated bridge secret from Jira Settings & bridge.'
      : null;
  const branchError =
    !trimmedBranch || !BRANCH_RE.test(trimmedBranch)
      ? 'Enter a valid Git branch name without spaces or special Git revision characters.'
      : null;

  const canSubmit =
    !saving &&
    Boolean(trimmedUrl) &&
    !urlError &&
    !branchError &&
    !secretError &&
    (!secretRequired || Boolean(trimmedSecret));

  const clearFeedbackOnEdit = () => {
    setStatus(null);
    setError(null);
  };

  const handleSave = async () => {
    if (saving) return;
    if (!trimmedUrl || urlError) {
      setError(urlError ?? 'Enter the main app web trigger URL before saving.');
      return;
    }
    if (secretRequired && !trimmedSecret) {
      setError(
        urlChanged
          ? 'Paste the rotated bridge secret when changing the web trigger URL — the previous secret cannot be reused for a new URL.'
          : 'Paste the rotated bridge secret from Jira Settings & bridge to complete initial pairing.',
      );
      return;
    }
    if (secretError) {
      setError(secretError);
      return;
    }
    if (branchError) {
      setError(branchError);
      return;
    }

    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const result = await invokeResolver<{ saved: boolean }>('saveBridgeSettings', {
        bridgeUrl: trimmedUrl,
        bridgeSecret: trimmedSecret || undefined,
        mainBranch: trimmedBranch,
        replayEnabled,
      });
      if (!result.saved) {
        setError(
          'Could not save configuration. Check the Forge URL, branch, and 43-character secret (required on initial pairing or URL change).',
        );
        return;
      }
      setBridgeSecret('');
      setConfigured(true);
      setSavedBridgeUrl(trimmedUrl);
      setStatus(
        'Configuration saved in Forge secret storage. Connection not yet verified — open a pull request or run a watched-branch pipeline build to confirm signed requests reach Jira.',
      );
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
          web trigger URL and rotated shared secret. Saving stores credentials locally; connection
          is verified when a pull request card or pipeline build completes.
        </Text>
        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
        {status ? (
          <SectionMessage appearance="success" title="Configuration saved (connection pending verification)">
            <Text>{status}</Text>
          </SectionMessage>
        ) : null}

        <Label labelFor="cc-bb-url">Main app web trigger URL</Label>
        <Textfield
          isDisabled={saving}
          id="cc-bb-url"
          placeholder="https://<id>.webtrigger.atlassian.app/public/..."
          value={bridgeUrl}
          onChange={(e) => {
            clearFeedbackOnEdit();
            setBridgeUrl(e.target.value);
          }}
        />
        {urlError ? <Text>{urlError}</Text> : null}

        <Label labelFor="cc-bb-secret">
          {urlChanged
            ? 'Bridge shared secret (required — URL changed)'
            : configured
              ? 'Bridge shared secret (leave blank to keep existing secret for this unchanged URL)'
              : 'Bridge shared secret (required for initial pairing)'}
        </Label>
        <Textfield
          isDisabled={saving}
          id="cc-bb-secret"
          type="password"
          value={bridgeSecret}
          onChange={(e) => {
            clearFeedbackOnEdit();
            setBridgeSecret(e.target.value);
          }}
        />
        <Text>
          {urlChanged
            ? 'You changed the saved web trigger URL. Paste the matching secret for the new URL — existing secrets are never reused across URLs.'
            : configured
              ? 'Leave blank only when keeping the saved web trigger URL unchanged (for example branch-only or replay-toggle edits).'
              : 'Paste the one-time 43-character secret from Jira Settings & bridge.'}
        </Text>
        {secretError ? <Text>{secretError}</Text> : null}

        <Label labelFor="cc-bb-branch">Default branch watched for test reports</Label>
        <Textfield
          isDisabled={saving}
          id="cc-bb-branch"
          value={mainBranch}
          onChange={(e) => {
            clearFeedbackOnEdit();
            setMainBranch(e.target.value);
          }}
        />
        {branchError ? <Text>{branchError}</Text> : null}

        <Checkbox
          isDisabled={saving}
          label="Trigger close-call-replay custom pipeline on relevant pushes"
          isChecked={replayEnabled}
          onChange={(e) => {
            clearFeedbackOnEdit();
            setReplayEnabled(Boolean(e.target.checked));
          }}
        />

        <Button appearance="primary" isDisabled={!canSubmit} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save bridge settings'}
        </Button>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<BitbucketSettingsApp />);
