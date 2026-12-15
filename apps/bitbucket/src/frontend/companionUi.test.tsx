import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BitbucketPrCardApp } from './pr-card';
import { BitbucketSettingsApp } from './settings';

const bridge = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock('@forge/bridge', () => ({
  invoke: bridge.invoke,
}));

vi.mock('@forge/react', () => ({
  default: { render: vi.fn() },
  ...Object.fromEntries(
    [
      'Box',
      'Button',
      'Checkbox',
      'Heading',
      'Inline',
      'Label',
      'Lozenge',
      'SectionMessage',
      'Stack',
      'Text',
      'Textfield',
    ].map((k) => [k, k]),
  ),
}));

interface Node {
  props: {
    id?: string;
    type?: string;
    value?: string;
    isDisabled?: boolean;
    children?: string;
    onClick?: () => unknown;
    onChange?: (event: unknown) => void;
  };
}
interface Tree {
  root: {
    findAllByType: (type: string) => Node[];
  };
  toJSON: () => unknown;
  unmount: () => void;
}
const { create } = await vi.importActual<{ create: (el: React.ReactElement) => Tree }>(
  'react-test-renderer',
);

let tree: Tree;
const render = async (el: React.ReactElement) => {
  await act(async () => {
    tree = create(el);
  });
};
const text = (node: unknown = tree.toJSON()): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  if (node && typeof node === 'object') {
    const rec = node as { props?: { title?: string }; children?: unknown };
    return (rec.props?.title ? `${rec.props.title} ` : '') + text(rec.children);
  }
  return '';
};
const field = (id: string) =>
  tree.root.findAllByType('Textfield').find((f) => f.props.id === id)!;
const button = (label: string) =>
  tree.root.findAllByType('Button').find((b) => b.props.children === label)!;

beforeEach(() => {
  vi.resetAllMocks();
});
afterEach(() => {
  act(() => tree?.unmount());
});

describe('Bitbucket PR card UI', () => {
  it('leads with This pull request before Repository history and handles zero file matches alongside repository losses', async () => {
    bridge.invoke.mockResolvedValueOnce({
      state: 'ready',
      data: {
        closeCallCount: 6,
        openHoleCount: 2,
        protectionLostCount: 1,
        matchingChallengeCount: 0,
      },
    });
    await render(<BitbucketPrCardApp />);
    const out = text();
    expect(out).toContain('This pull request');
    expect(out).toContain('Repository history');
    expect(out.indexOf('This pull request')).toBeLessThan(out.indexOf('Repository history'));
    expect(out).toContain('Zero file matches cannot certify a pull request');
    expect(out).toContain('Protection lost in this repository');
    expect(out).toContain('Advisory repository totals only');
  });
});

describe('Bitbucket bridge settings UI', () => {
  const validUrl = 'https://sample.webtrigger.atlassian.app/public/test';
  const newUrl = 'https://sample.webtrigger.atlassian.app/public/test2';
  const validSecret = 's'.repeat(43);

  it('requires secret on initial pairing and URL change, allows branch-only edit without secret, clears stale success, and never leaks secret on failure', async () => {
    // 1. Initial unconfigured pairing
    bridge.invoke.mockResolvedValueOnce({
      configured: false,
      bridgeUrl: '',
      mainBranch: 'main',
      replayEnabled: true,
    });
    await render(<BitbucketSettingsApp />);
    expect(field('cc-bb-secret').props.type).toBe('password');
    expect(button('Save bridge settings').props.isDisabled).toBe(true);

    // Invalid URL shows field-level error
    await act(async () => {
      field('cc-bb-url').props.onChange?.({ target: { value: 'https://example.org/bad' } });
    });
    expect(text()).toContain('Enter a valid HTTPS Atlassian web trigger URL');

    // Valid URL + valid secret -> saves and distinguishes Configuration saved from Connection verified
    await act(async () => {
      field('cc-bb-url').props.onChange?.({ target: { value: validUrl } });
      field('cc-bb-secret').props.onChange?.({ target: { value: validSecret } });
    });
    expect(button('Save bridge settings').props.isDisabled).toBe(false);
    bridge.invoke.mockResolvedValueOnce({ saved: true });
    await act(async () => {
      await button('Save bridge settings').props.onClick?.();
    });
    expect(text()).toContain('Configuration saved in Forge secret storage');
    expect(text()).toContain('Connection not yet verified');

    // 2. Branch-only edit keeps existing secret (Save stays enabled with blank secret) and clears stale success
    await act(async () => {
      field('cc-bb-branch').props.onChange?.({ target: { value: 'release/1' } });
    });
    expect(text()).not.toContain('Configuration saved in Forge secret storage');
    expect(text()).toContain('leave blank to keep existing secret for this unchanged URL');
    expect(button('Save bridge settings').props.isDisabled).toBe(false);

    // 3. Changing the URL dynamically warns and requires secret again
    await act(async () => {
      field('cc-bb-url').props.onChange?.({ target: { value: newUrl } });
    });
    expect(text()).toContain('required — URL changed');
    expect(button('Save bridge settings').props.isDisabled).toBe(true);

    // 4. Failure during save with new secret never exposes the secret in the UI
    await act(async () => {
      field('cc-bb-secret').props.onChange?.({ target: { value: validSecret } });
    });
    bridge.invoke.mockResolvedValueOnce({ saved: false });
    await act(async () => {
      await button('Save bridge settings').props.onClick?.();
    });
    expect(text()).toContain('Could not save configuration');
    expect(text()).not.toContain(validSecret);
  });
});
