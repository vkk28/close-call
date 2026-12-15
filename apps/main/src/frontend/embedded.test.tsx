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
const visibleText = (node: unknown = tree.toJSON()): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(visibleText).join('');
  if (node && typeof node === 'object') {
    const rec = node as { props?: { title?: string }; children?: unknown };
    return (rec.props?.title ? `${rec.props.title} ` : '') + visibleText(rec.children);
  }
  return '';
};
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
    // Macro config must NOT wrap in Stack/Box (Confluence rejects Stack in macro config)
    const macroConfigJson = JSON.stringify(create(forge.addConfig.mock.calls[0]![0]).toJSON());
    expect(macroConfigJson).not.toContain('"type":"Stack"');
    expect(macroConfigJson).toContain('BILL in BILL-123');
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

  it('Item 10: shows Showing 3 of 7 losses before totals on gadget and macro, marks Patched historical, and paginates populated byline', async () => {
    const threeAlerts = [1, 2, 3].map((n) => ({
      safeguardId: `sg-${n}`,
      holeId: `hl-${n}`,
      headline: `Lost safeguard #${n}`,
      reason: `Tests stopped catching bug #${n}`,
      areaName: 'payment-client',
      faultVectorName: 'Retry',
      lastCheckedAt: '2026-12-10T00:00:00Z',
      isDemo: false,
    }));
    const sevenLostSummary = {
      projectId: 'BILL',
      windowDays: 90,
      recordedCloseCalls: 14,
      escapes: 1,
      openHoles: 4,
      protectionLostCount: 7,
      protectionLostAlerts: threeAlerts,
      notEnoughData: false,
      hasDemoData: false,
    };

    // 1. Dashboard gadget: Showing 3 of 7 & next step appear before totals
    forge.context.mockReturnValue({ extension: { gadgetConfiguration: { projectId: 'BILL' } } });
    forge.invoke.mockResolvedValueOnce(sevenLostSummary);
    await render(<DashboardGadgetApp />);
    const gadgetText = visibleText();
    expect(gadgetText).toContain('Showing 3 of 7 safeguards with protection lost.');
    expect(gadgetText).toContain('7 protection lost');
    expect(gadgetText).toContain('Project (BILL) → Close Call → Compare runs');
    expect(gadgetText.indexOf('Showing 3 of 7')).toBeLessThan(
      gadgetText.indexOf('14 recorded close calls'),
    );

    // 2. Confluence macro: includes lost count, Showing 3 of 7, and historical Patched in checklist
    forge.config.mockReturnValue({ projectId: 'BILL', mode: 'map_summary' });
    forge.invoke
      .mockResolvedValueOnce({ summary: sevenLostSummary, checklistItems: [] })
      .mockResolvedValueOnce({
        summary: null,
        checklistItems: [
          {
            holeId: 'HL1',
            text: 'Check split shipment retries',
            faultVectorName: 'Retry',
            patchedAt: '2026-12-01T00:00:00Z',
            observedAt: null,
            isDemo: false,
          },
        ],
      });
    await render(<ConfluenceMacroApp />);
    expect(visibleText()).toContain('7 protection lost');
    expect(visibleText()).toContain('Showing 3 of 7 safeguards with protection lost.');
    await act(async () => tree.root.findAllByType('Button')[1]!.props.onClick());
    expect(visibleText()).toContain('Patched (historical · 2026-12-01)');

    // 3. Confluence byline: empty explains linking; populated shows newest 3 + Show more + separate restricted count
    forge.context.mockReturnValue({ extension: { content: { id: '200' } } });
    forge.invoke.mockResolvedValueOnce({ pageId: '200', closeCalls: [], restrictedCount: 0 });
    await render(<ConfluenceBylineApp />);
    expect(visibleText()).toContain('Records link here when');
    expect(visibleText()).toContain('Where to look next');

    forge.context.mockReturnValue({ extension: { content: { id: '201' } } });
    forge.invoke.mockResolvedValueOnce({
      pageId: '201',
      restrictedCount: 2,
      closeCalls: Array.from({ length: 5 }, (_, i) => ({
        id: `01BY_${i}`,
        consequence: `Linked near miss #${i + 1}`,
        faultVectorName: 'Retry',
        saveLayerName: 'Review',
        occurredAt: `2026-12-${String(10 - i).padStart(2, '0')}T00:00:00Z`,
        protectionStatus: i === 0 ? 'protection_lost' : 'protected',
        isDemo: false,
      })),
    });
    await act(async () => tree.update(<ConfluenceBylineApp />));
    expect(visibleText()).toContain('2 close calls from restricted sources');
    expect(visibleText()).toContain('Showing 3 of 5 permitted');
    expect(visibleText()).toContain('Linked near miss #1');
    expect(visibleText()).not.toContain('Linked near miss #5');
    expect(visibleText()).toContain('Protection lost');
    await act(async () => tree.root.findByType('Button').props.onClick());
    expect(visibleText()).toContain('Linked near miss #5');

    // 4. Issue context glance shows urgent loss + route + remaining risk count
    forge.context.mockReturnValue({ extension: { project: { key: 'BILL' }, issue: { id: '55' } } });
    forge.invoke.mockResolvedValueOnce({
      suggestions: [],
      closeCalls: [],
      restrictedCount: 0,
      advisories: [
        {
          areaName: 'payment-client',
          faultVectorName: 'Retry',
          protectionLost: true,
          message: 'Lost safeguard',
        },
        {
          areaName: 'inventory',
          faultVectorName: 'Stock',
          protectionLost: false,
          message: 'Secondary advisory',
        },
      ],
    });
    await render(<IssueContextGlance />);
    expect(visibleText()).toContain('Protection lost · payment-client');
    expect(visibleText()).toContain('+1 other risk in panel');
    expect(visibleText()).toContain('Project (BILL) → Close Call → Compare runs');
  });
});
