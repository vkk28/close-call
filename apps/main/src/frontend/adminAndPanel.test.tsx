import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlobalSettingsApp } from './global-page';
import { IssuePanelApp } from './issue-panel';

const forge = vi.hoisted(() => ({
  invoke: vi.fn(),
  context: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock('@forge/bridge', () => ({
  invoke: forge.invoke,
  realtime: { subscribeGlobal: forge.subscribe },
}));
vi.mock('@forge/react', () => ({
  default: { render: vi.fn() },
  useProductContext: forge.context,
  ...Object.fromEntries(
    [
      'Box',
      'Button',
      'Checkbox',
      'CodeBlock',
      'Heading',
      'Inline',
      'Label',
      'Link',
      'Lozenge',
      'SectionMessage',
      'Select',
      'Stack',
      'Tab',
      'TabList',
      'TabPanel',
      'Tabs',
      'Text',
      'TextArea',
      'Textfield',
    ].map((k) => [k, k]),
  ),
}));
type Field = {
  props: {
    id?: string;
    inputId?: string;
    label?: string;
    children?: string;
    isDisabled?: boolean;
    onClick: () => unknown;
    onChange: (event: unknown) => void;
  };
};
type Tree = {
  root: { findAllByType: (type: string) => Field[] };
  update: (element: React.ReactElement) => void;
  toJSON: () => unknown;
  unmount: () => void;
};
const { create } = await vi.importActual<{ create: (element: React.ReactElement) => Tree }>(
  'react-test-renderer',
);
let tree: Tree;
const render = async (element: React.ReactElement) => {
  await act(async () => {
    tree = create(element);
  });
};
const text = () => JSON.stringify(tree.toJSON());
const button = (name: string) =>
  tree.root.findAllByType('Button').find((b) => b.props.children === name)!.props;
const click = async (name: string) => {
  await act(async () => {
    await button(name).onClick();
  });
};
const change = (type: string, id: string, event: unknown) =>
  act(() =>
    tree.root
      .findAllByType(type)
      .find((item) => (item.props.id ?? item.props.inputId ?? item.props.label) === id)!
      .props.onChange(event),
  );
const type = (id: string, value: string) => change('Textfield', id, { target: { value } });
const results: Record<string, unknown> = {
  getAdminAccess: { isAdmin: true },
  getDemoStatus: {
    activeBatch: { id: 'demo', status: 'ready', links: { billingProjectKey: 'CCBILL' } },
  },
  getSettings: {
    values: { llmDailyCallsSmall: 500, llmDailyCallsLarge: 50, graphSharedRepoQueryKey: '' },
    faultVectors: [
      { id: 'other', name: 'Other', keyName: 'other', active: true },
      { id: 'retry', name: 'Retry', keyName: 'retry', active: true },
    ],
    layers: [
      { id: 'human', name: 'Review', keyName: 'human_review', active: true },
      { id: 'tests', name: 'Tests', keyName: 'tests', active: true },
    ],
    areas: [{ id: 'billing', name: 'Billing' }],
  },
  getIssueCloseCalls: { suggestions: [], closeCalls: [], advisories: [], restrictedCount: 0 },
  reportCloseCall: { createdArtifactRefs: ['PAY-11'] },
  getGuardrails: [],
  getGraphHealth: [],
  getCrossTeamView: { enoughData: false, notice: 'Groups below five are hidden.' },
  getBridgeConfig: { secretConfigured: true },
  rotateBridgeSecret: { secret: 'one-time-value' },
  startBackfill: { jobId: 'job', channel: 'protected', realtimeToken: 'signed' },
  getJob: {
    status: 'done',
    progress: {
      processedIssues: 3,
      suggestionsCreated: 1,
      completed: 0,
      total: 1,
      budgetStopped: true,
    },
  },
};
beforeEach(() => {
  vi.resetAllMocks();
  forge.context.mockReturnValue({
    environmentType: 'PRODUCTION',
    extension: { issue: { id: '12' }, project: { key: 'PAY' } },
  });
  forge.invoke.mockImplementation(async (name: string) => results[name]);
  forge.unsubscribe.mockResolvedValue(undefined);
  forge.subscribe.mockResolvedValue({ unsubscribe: forge.unsubscribe });
});
afterEach(() =>
  act(() => {
    tree?.unmount();
  }),
);
describe('Global administration', () => {
  it('does not request site data without admin and does not expose developer tools to a production admin', async () => {
    forge.invoke.mockResolvedValueOnce({ isAdmin: false });
    await render(<GlobalSettingsApp />);
    expect(forge.invoke).toHaveBeenCalledOnce();
    expect(text()).toContain('Jira administration required');
    expect(text()).not.toContain('Rotate bridge secret');
    await act(async () => tree.update(<GlobalSettingsApp key="admin" />));
    expect(text()).toContain('Rotate bridge secret');
    expect(text()).not.toContain('Developer console');
    expect(text()).toContain('Groups below five are hidden.');
  });
  it('shows a safe retry, accepts zero and rejects a fractional cap', async () => {
    forge.invoke.mockRejectedValueOnce(new Error('hidden diagnostic'));
    await render(<GlobalSettingsApp />);
    expect(text()).not.toContain('hidden diagnostic');
    await click('Retry');
    type('cc-cap-small', '0.5');
    expect(button('Save settings').isDisabled).toBe(true);
    type('cc-cap-small', '0');
    type('cc-cap-large', '0');
    expect(button('Save settings').isDisabled).toBe(false);
    await click('Save settings');
    expect(forge.invoke).toHaveBeenCalledWith('updateSettings', {
      scopeKey: 'site',
      values: { llmDailyCallsSmall: 0, llmDailyCallsLarge: 0, graphSharedRepoQueryKey: '' },
    });
    expect(text()).toContain('Settings saved');
  });
  it('requires typed removal and explicit rotation, then hides the one-time value', async () => {
    await render(<GlobalSettingsApp />);
    expect(button('Remove demo').isDisabled).toBe(true);
    type('cc-rm-confirm', 'Close Call demo');
    expect(button('Remove demo').isDisabled).toBe(false);
    await click('Rotate bridge secret');
    expect(forge.invoke).not.toHaveBeenCalledWith('rotateBridgeSecret', undefined);
    await click('Replace secret');
    expect(text()).toContain('one-time-value');
    await click('Hide secret');
    expect(text()).not.toContain('one-time-value');
    await click('Remove demo');
    expect(forge.invoke).toHaveBeenCalledWith('removeDemo', {
      batchId: 'demo',
      confirmBatchName: 'Close Call demo',
    });
  });
  it('reads job status even when completion predates subscription and detaches on budget stop', async () => {
    await render(<GlobalSettingsApp />);
    type('cc-bf-proj', ' PAY, BILL ');
    await click('Start backfill');
    expect(forge.invoke).toHaveBeenCalledWith('startBackfill', {
      projectKeys: ['PAY', 'BILL'],
      windowDays: 90,
    });
    expect(forge.subscribe).toHaveBeenCalledWith('protected', expect.any(Function), {
      token: 'signed',
    });
    expect(forge.invoke).toHaveBeenCalledWith('getJob', { jobId: 'job' });
    expect(forge.unsubscribe).toHaveBeenCalledOnce();
    expect(text()).toContain('Daily budget reached');
    expect(button('Start backfill').isDisabled).toBe(false);
  });
  it('rejects malformed JSON before queuing work and clears submitted examples', async () => {
    forge.invoke.mockImplementation(
      async (name: string) =>
        ({
          ...results,
          getGuardrails: [
            { id: 'g', status: 'draft', tag: 'CC-R1', renderedFormats: { agentsMd: 'Rule' } },
          ],
          startRuleCheck: { ruleCheckId: 'rc' },
          getRuleCheck: null,
        })[name as keyof typeof results],
    );
    await render(<GlobalSettingsApp />);
    change('TextArea', 'cases-g', { target: { value: '[' } });
    await click('Run rule check');
    expect(text()).toContain('Enter a JSON array');
    expect(forge.invoke.mock.calls.some(([key]) => key === 'saveRuleCheckCases')).toBe(false);
    const cases = [
      {
        id: 'id',
        diffExcerpt: 'synthetic_case',
        expectedBehavior: 'allow',
        category: 'valid_retry',
        labeledBy: 'team',
      },
    ];
    change('TextArea', 'cases-g', { target: { value: JSON.stringify(cases) } });
    await click('Run rule check');
    expect(forge.invoke).toHaveBeenCalledWith('startRuleCheck', { guardrailId: 'g', cases });
    expect(text()).not.toContain('synthetic_case');
  });
});
describe('Manual issue panel', () => {
  it('saves selected defenses exactly once, with a visible link reference and no note field', async () => {
    await render(<IssuePanelApp />);
    await click('Report a close call');
    expect(button('Save close call').isDisabled).toBe(true);
    type('cc-man-cons', '  Duplicate charge  ');
    change('Select', 'cc-man-vector', { value: 'retry' });
    change('Select', 'cc-man-area', { value: 'billing' });
    change('Checkbox', 'Create a missing-test work item', { target: { checked: true } });
    const save = button('Save close call').onClick;
    await act(async () => {
      await Promise.all([save(), save()]);
    });
    expect(forge.invoke.mock.calls.filter(([key]) => key === 'reportCloseCall')).toEqual([
      [
        'reportCloseCall',
        {
          projectId: 'PAY',
          issueId: '12',
          consequence: 'Duplicate charge',
          areaId: 'billing',
          impactClass: 'customer',
          faultVectorId: 'retry',
          caughtByLayerId: 'human',
          shouldHaveLayerIds: ['tests'],
          confidential: false,
          catcherHidden: false,
        },
      ],
    ]);
    expect(text()).toContain('PAY-11');
  });
  it('resets edits on issue change and clears restricted data if a refreshed read fails', async () => {
    await render(<IssuePanelApp />);
    await click('Report a close call');
    type('cc-man-cons', 'private edit');
    forge.context.mockReturnValue({ extension: { issue: { id: '13' }, project: { key: 'PAY' } } });
    forge.invoke.mockRejectedValueOnce(new Error('private diagnostic'));
    await act(async () => tree.update(<IssuePanelApp />));
    expect(text()).not.toContain('private');
    expect(text()).not.toContain('No recorded close calls');
    await click('Retry');
    expect(forge.invoke).toHaveBeenCalledWith('getIssueCloseCalls', {
      issueId: '13',
      projectId: 'PAY',
    });
    expect(text()).toContain('No recorded close calls');
  });

  it('reveals verified "What Close Call knows" privacy summary on demand in the issue panel', async () => {
    await render(<IssuePanelApp />);
    expect(text()).not.toContain('Never stored in Forge SQL');
    await click('What Close Call knows');
    expect(text()).toContain('Original comments');
    expect(text()).toContain('Source code, diffs, AI prompts');
    expect(text()).toContain('Who introduced a problem is never recorded');
  });
});
