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
const renderedText = (node: unknown = tree.toJSON()): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(renderedText).join('');
  if (node && typeof node === 'object') {
    const rec = node as { props?: { title?: string; text?: string }; children?: unknown };
    const head = [rec.props?.title, rec.props?.text].filter(Boolean).join(' ');
    return (head ? `${head} ` : '') + renderedText(rec.children);
  }
  return '';
};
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

  it('Item 8: leads with 1 urgent protection loss, groups Other risks (5), caps records at 3 with View all 12, clears confidential external choices, and reports partial failures', async () => {
    const advisories = [
      {
        areaName: 'payment-client',
        faultVectorName: 'Retry',
        protectionLost: true,
        message: 'Duplicate capture test stopped running.',
        openHoleIds: ['01HOLE_ADV_00000000000001'],
        openHoleArtifactRefs: [],
        matchedBy: ['area'],
      },
      ...Array.from({ length: 5 }, (_, i) => ({
        areaName: i < 3 ? 'payment-client' : 'inventory-service',
        faultVectorName: `Risk ${i + 1}`,
        protectionLost: false,
        message: `Advisory detail ${i + 1}`,
        openHoleIds: [],
        openHoleArtifactRefs: [],
        matchedBy: ['area'],
      })),
    ];
    const twelveRecords = Array.from({ length: 12 }, (_, i) => ({
      id: `01CC_LIST_${String(i).padStart(16, '0')}`,
      projectId: 'PAY',
      issueId: '12',
      areaId: 'billing',
      areaName: 'Billing',
      faultVectorId: 'retry',
      faultVectorKey: 'retry',
      faultVectorName: 'Retry',
      consequence: `Recorded consequence #${i + 1}`,
      impactClass: 'money',
      saveLayerId: 'human',
      saveLayerName: 'Review',
      path: [],
      status: 'confirmed',
      origin: 'manual',
      agentAuthored: false,
      aiReviewPassed: null,
      confidence: 1,
      catcherDisplay: 'one person',
      catcherHidden: false,
      confidential: false,
      occurredAt: `2026-12-${String(12 - i).padStart(2, '0')}T10:00:00Z`,
      confirmedAt: `2026-12-${String(12 - i).padStart(2, '0')}T10:05:00Z`,
      protectionStatus: i === 0 ? 'protection_lost' : 'protected',
      openHoleCount: i === 0 ? 1 : 0,
      isDemo: false,
    }));
    const suggestion = {
      id: '01SUG_CONF_00000000000001',
      projectId: 'PAY',
      issueId: '12',
      consequence: 'Duplicate refund on retry',
      impactClass: 'money',
      areaId: null,
      areaName: null,
      areaAlternatives: [],
      areaReason: 'code clues',
      faultVectorId: 'retry',
      faultVectorKey: 'retry',
      caughtByLayerId: 'human',
      shouldHaveLayerIds: ['tests'],
      catcherAccountId: 'acc1',
      catcherDisplay: 'You',
      origin: 'implicit',
      confidence: 0.9,
      rulesOnlyNotice: false,
      needsCatcherInput: false,
      visibleOnlyToYou: true,
      canCreateJiraComponent: true,
      isDemo: false,
      occurredAt: '2026-12-12T00:00:00Z',
    };

    forge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getIssueCloseCalls') {
        return {
          issueId: '12',
          projectId: 'PAY',
          suggestions: [suggestion],
          closeCalls: twelveRecords,
          advisories,
          foreshadowing: null,
          restrictedCount: 0,
          budgetExhausted: false,
          notices: [],
        };
      }
      if (name === 'confirmCloseCall') {
        return {
          closeCallId: suggestion.id,
          status: 'confirmed',
          createdHoleIds: ['01HL_1'],
          createdArtifactRefs: ['PAY-99'],
          draftedCallbackId: null,
          graphFallbackNotice: null,
          unsentDrafts: ['AI review guardrail draft (awaiting admin review)'],
          partialFailures: ['Recorded the Tests gap, but creating its Jira work item failed.'],
        };
      }
      return results[name];
    });

    await render(<IssuePanelApp />);
    // Urgent loss + collapsed Other risks (5) + 3 of 12 records initially with View all 12
    expect(renderedText()).toContain('Protection lost in payment-client');
    expect(renderedText()).toContain('Project (PAY) → Close Call → Compare runs');
    expect(renderedText()).toContain('Other risks (5)');
    expect(renderedText()).not.toContain('Advisory detail 1');
    expect(renderedText()).toContain('Recorded consequence #1');
    expect(renderedText()).not.toContain('Recorded consequence #12');
    expect(renderedText()).toContain('View all 12');

    // Expanding Other risks (5) reveals grouped advisories
    await click('Other risks (5)');
    expect(text()).toContain('Advisory detail 1');
    expect(text()).toContain('inventory-service');

    // Expanding View all 12 shows item #12
    await click('View all 12');
    expect(text()).toContain('Recorded consequence #12');

    // Choose Create new area, check createJiraComponent, enter proposedFix, then switch to Confidential
    change('Select', `cc-area-${suggestion.id}`, { value: '__create__' });
    type(`cc-new-area-${suggestion.id}`, 'refund-worker');
    change('Checkbox', 'Also create matching Jira component', { target: { checked: true } });
    type(`cc-fix-${suggestion.id}`, 'Block duplicate capture');
    change('Checkbox', 'File confidentially (stores no reporter or catcher identity)', {
      target: { checked: true },
    });

    // Effects preview reflects confidential isolation; submitting serializes a safe confidential payload
    expect(text()).toContain('What happens when you confirm');
    expect(text()).toContain('skips Jira work items');
    await click('Confirm close call');
    expect(forge.invoke).toHaveBeenCalledWith(
      'confirmCloseCall',
      expect.objectContaining({
        confidential: true,
        createJiraComponent: false,
        proposedFix: null,
        catcherHidden: false,
      }),
    );
    // Post-save separates saved record, created refs, unsent drafts, and partial failure without encouraging resubmission
    expect(text()).toContain('PAY-99');
    expect(text()).toContain('Unsent drafts prepared');
    expect(text()).toContain('do not resubmit the form');
  });

  it('Item 9: isolates failed sections in GlobalSettingsApp, preserves dirty settings on refresh, clears Try box on edit, and translates Graph job names', async () => {
    forge.invoke.mockImplementation(async (name: string, payload?: Record<string, unknown>) => {
      if (name === 'getCrossTeamView') throw new Error('aggregate down');
      if (name === 'getGraphHealth') {
        return [{ jobKey: 'owning_teams', healthy: false, checkedAt: '2026-12-10T10:00:00Z' }];
      }
      if (name === 'getGuardrails') {
        return [
          {
            id: 'g-empty-meta',
            tag: 'CC-R9',
            status: 'draft',
            revision: 1,
            text: 'Check idempotency key.',
            textHash: 'h9',
            isDemo: false,
            renderedFormats: { agentsMd: 'RAW_AGENT_RULE_BODY' },
          },
          {
            id: 'g-no-check',
            tag: 'CC-R10',
            status: 'draft',
            revision: 1,
            text: 'Check retry token.',
            textHash: 'h10',
            isDemo: true,
          },
        ];
      }
      if (name === 'getRuleCheck') {
        if (payload?.['guardrailId'] === 'g-empty-meta') {
          return {
            id: 'rc9',
            guardrailId: 'g-empty-meta',
            status: 'done',
            verdict: 'improved',
            label: 'Checked',
            model: '',
            counts: null,
          };
        }
        return {};
      }
      if (name === 'previewClassification') {
        return {
          candidate: true,
          stage1Kind: 'thanks',
          signals: ['good catch'],
          trivialHint: false,
          classification: {
            isCloseCall: true,
            confidence: 0.9,
            consequence: 'Duplicate refund',
            impactClass: 'money',
            faultVectorKey: 'retry_idempotency',
            caughtByLayerKey: 'human_review',
            shouldHaveLayerKeys: ['tests'],
            catcherHint: 'unknown',
            reason: 'Matched retry failure keywords.',
          },
          rulesOnly: false,
          wouldSuggest: true,
          extractedClues: [],
        };
      }
      return results[name];
    });

    await render(<GlobalSettingsApp />);
    // Failed cross-team aggregate does NOT blank Settings & bridge
    expect(text()).toContain('Could not load cross-team aggregate');
    expect(text()).toContain('Save settings');
    // Internal Graph job name translated to plain language
    expect(text()).toContain('Owning teams lookup');
    expect(text()).not.toContain('owning_teams');
    // Empty model metadata / empty {} rule-check payload renders No check run yet (never "()" or blank badge)
    expect(text()).not.toContain('()');
    expect(renderedText()).toContain('No check run yet');
    expect(text()).not.toContain('RAW_AGENT_RULE_BODY');
    await click('Show rendered agent rule');
    expect(text()).toContain('RAW_AGENT_RULE_BODY');

    // Backfill rejects comma-only input and previews normalized keys
    type('cc-bf-proj', ' , , ');
    expect(button('Start backfill').isDisabled).toBe(true);
    type('cc-bf-proj', ' pay, bill ');
    expect(renderedText()).toContain('Ready to scan 2 project(s) (PAY, BILL)');

    // Try box previews classification, shows No Close Call record created, and clears stale result on edit
    await click('Preview classification');
    expect(text()).toContain('Would suggest a close call');
    expect(text()).toContain('No Close Call record created');
    change('TextArea', 'cc-try-input', { target: { value: 'edited text' } });
    expect(text()).not.toContain('Would suggest a close call');

    // Dirty settings fields are NOT overwritten by a background Refresh status
    type('cc-cap-small', '777');
    await click('Refresh status');
    const capField = tree.root
      .findAllByType('Textfield')
      .find((f) => f.props.id === 'cc-cap-small');
    expect((capField?.props as unknown as { value: string }).value).toBe('777');
  });
});
