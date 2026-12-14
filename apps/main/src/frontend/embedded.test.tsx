import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardGadgetApp } from './dashboard-gadget';
import { ConfluenceMacroApp } from './confluence-macro';
import { IssueContextGlance } from './issue-context';
import { ConfluenceBylineApp } from './confluence-byline';

const forge = vi.hoisted(() => ({
  invoke: vi.fn(),
  submit: vi.fn(),
  context: vi.fn(),
  config: vi.fn(),
  addConfig: vi.fn(),
}));
vi.mock('@forge/bridge', () => ({ invoke: forge.invoke, view: { submit: forge.submit } }));
vi.mock('@forge/react', () => ({
  default: { render: vi.fn(), addConfig: forge.addConfig },
  useProductContext: forge.context,
  useConfig: forge.config,
  ...Object.fromEntries(
    [
      'Button',
      'Box',
      'Heading',
      'Inline',
      'Label',
      'Lozenge',
      'RadioGroup',
      'SectionMessage',
      'Stack',
      'Text',
      'Textfield',
    ].map((k) => [k, k]),
  ),
}));

interface Tree {
  root: {
    findByType: (type: string) => {
      props: { onClick: () => Promise<void>; onChange: (e: unknown) => void; isDisabled: boolean };
    };
    findAllByType: (type: string) => { props: { onClick: () => void } }[];
  };
  update: (element: React.ReactElement) => void;
  toJSON: () => unknown;
  unmount: () => void;
}
const { create } = await vi.importActual<{ create: (element: React.ReactElement) => Tree }>(
  'react-test-renderer',
);
let tree: Tree;
const render = async (element: React.ReactElement) => {
  await act(async () => {
    tree = create(element);
  });
};
const content = () => JSON.stringify(tree.toJSON());
beforeEach(() => {
  forge.context.mockReset().mockReturnValue({ extension: {} });
  forge.config.mockReset();
  forge.submit.mockReset();
  forge.invoke.mockReset();
});
afterEach(() =>
  act(() => {
    tree?.unmount();
  }),
);

describe('Embedded Close Call surfaces', () => {
  it('requires explicit project configuration on the dashboard and in Confluence', async () => {
    await render(
      <>
        <DashboardGadgetApp />
        <ConfluenceMacroApp />
      </>,
    );
    expect(content()).toContain('Edit this gadget');
    expect(content()).toContain('Edit this macro');
    expect(forge.invoke).not.toHaveBeenCalled();
    expect(forge.addConfig).toHaveBeenCalledOnce();
  });

  it('normalizes the configured key and keeps the edit form usable after a save error', async () => {
    forge.context.mockReturnValue({
      extension: { entryPoint: 'edit', gadgetConfiguration: { projectId: 'OLD' } },
    });
    forge.submit
      .mockRejectedValueOnce(new Error('private diagnostic'))
      .mockResolvedValueOnce(undefined);
    await render(<DashboardGadgetApp />);
    const button = () => tree.root.findByType('Button').props;
    const type = (value: string) =>
      act(() => tree.root.findByType('Textfield').props.onChange({ target: { value } }));
    type('bad key');
    expect(button().isDisabled).toBe(true);
    type('  ledger ');
    await act(async () => {
      await button().onClick();
    });
    expect(forge.submit).toHaveBeenCalledWith({ projectId: 'LEDGER' });
    expect(content()).toContain('Could not save');
    expect(content()).not.toContain('private diagnostic');
    expect(button().isDisabled).toBe(false);
    await act(async () => {
      await button().onClick();
    });
    expect(forge.submit).toHaveBeenCalledTimes(2);
    expect(forge.invoke).not.toHaveBeenCalled();
  });

  it('loads the saved dashboard project and distinguishes sparse history from no access', async () => {
    forge.context.mockReturnValue({ extension: { gadgetConfiguration: { projectId: 'OPS' } } });
    forge.invoke.mockResolvedValue({
      projectId: 'OPS',
      windowDays: 60,
      recordedCloseCalls: 1,
      escapes: 0,
      openHoles: 1,
      protectionLostAlerts: [],
      protectionLostCount: 0,
      notEnoughData: true,
      hasDemoData: true,
    });
    await render(<DashboardGadgetApp />);
    expect(forge.invoke).toHaveBeenCalledWith('getGadgetSummary', { projectId: 'OPS' });
    expect(content()).toContain('Not enough data yet');
    expect(content()).toContain('Demo data');
  });

  it('switches the macro project and view without displaying stale results', async () => {
    let resolveOld!: (value: unknown) => void;
    forge.config.mockReturnValue({ projectId: ' Pay ', mode: 'design_checklist' });
    forge.invoke
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
      )
      .mockResolvedValueOnce({ summary: { recordedCloseCalls: 2, protectionLostAlerts: [] } })
      .mockResolvedValueOnce({
        checklistItems: [{ holeId: 'A', text: 'Review retries', observedAt: '2026-12-10' }],
      });
    await render(<ConfluenceMacroApp />);
    expect(forge.invoke).toHaveBeenCalledWith('getMacroMap', {
      projectId: 'PAY',
      mode: 'design_checklist',
    });
    await act(async () => tree.root.findAllByType('Button')[0]!.props.onClick());
    await act(async () => resolveOld({ checklistItems: [{ holeId: 'old', text: 'stale' }] }));
    expect(content()).toContain('recorded close calls');
    expect(content()).not.toContain('stale');
    forge.config.mockReturnValue({ projectId: 'BILL', mode: 'design_checklist' });
    await act(async () => tree.update(<ConfluenceMacroApp />));
    expect(forge.invoke).toHaveBeenLastCalledWith('getMacroMap', {
      projectId: 'BILL',
      mode: 'design_checklist',
    });
    expect(content()).toContain('Observed');
    expect(content()).toContain('Review retries');
  });

  it('retries a byline read without disclosing a diagnostic or calling a restriction empty', async () => {
    forge.context.mockReturnValue({ extension: { content: { id: '100' } } });
    forge.invoke
      .mockRejectedValueOnce(new Error('sensitive diagnostic'))
      .mockResolvedValueOnce({ restrictedCount: 1, closeCalls: [] });
    await render(<ConfluenceBylineApp />);
    expect(content()).toContain('Retry');
    expect(content()).not.toContain('sensitive diagnostic');
    await act(async () => tree.root.findByType('Button').props.onClick());
    expect(forge.invoke).toHaveBeenCalledTimes(2);
    expect(content()).toContain('1 close call from a restricted source');
    expect(content()).not.toContain('No recorded');
  });

  it('handles missing host context and labels demo suggestions on the issue glance', async () => {
    await render(<IssueContextGlance />);
    expect(content()).toContain('Open a Jira work item');
    expect(forge.invoke).not.toHaveBeenCalled();
    forge.context.mockReturnValue({ extension: { project: { key: 'PAY' }, issue: { id: '124' } } });
    forge.invoke.mockResolvedValue({
      suggestions: [{ isDemo: true }],
      closeCalls: [],
      advisories: [],
      restrictedCount: 0,
    });
    await act(async () => tree.update(<IssueContextGlance />));
    expect(forge.invoke).toHaveBeenCalledWith('getIssueCloseCalls', {
      projectId: 'PAY',
      issueId: '124',
    });
    expect(content()).toContain('pending for you');
    expect(content()).toContain('Demo data');
  });
});
