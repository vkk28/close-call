import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CallbackInboxResponse,
  HoleDetail,
  MapModel,
  ProtectionLossInvestigation,
} from '@close-call/contracts';
import { App } from './App.js';
import { CallbacksView } from './components/CallbacksView.js';
import { ProtectionLossInvestigationView } from './components/ProtectionLossInvestigationView.js';

const bridge = vi.hoisted(() => ({
  invoke: vi.fn(),
  router: { open: vi.fn() },
  view: { getContext: vi.fn(), theme: { enable: vi.fn(async () => undefined) } },
  realtime: { subscribeGlobal: vi.fn() },
}));
vi.mock('@forge/bridge', () => bridge);

// Only the renderer tree APIs used by these interaction tests.
interface Node {
  children: (Node | string)[];
  props: {
    onClick: (event?: unknown) => void;
    onChange: (event: unknown) => void;
    onKeyDown: (event: unknown) => void;
    disabled?: boolean;
    tabIndex?: number;
    'aria-label'?: string;
  };
  findByProps: (props: Record<string, unknown>) => Node;
  findAllByType: (type: string) => Node[];
}
interface Tree {
  root: Node;
  unmount: () => void;
}
const { create } = await vi.importActual<{ create: (element: React.ReactElement) => Tree }>(
  'react-test-renderer',
);
let tree: Tree;
const fixture = <T,>(name: string): T =>
  JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        '../../../../../packages/contracts/fixtures/ui/',
        name + '.populated.json',
      ),
      'utf8',
    ),
  );
const map = fixture<MapModel>('defense-map');
const hole = fixture<HoleDetail>('hole-detail');
const inbox = fixture<CallbackInboxResponse>('callback-inbox');

const text = (node: Node | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');
const findButton = (label: string) =>
  tree.root.findAllByType('button').find((button) => text(button) === label);
async function click(label: string) {
  const button = findButton(label);
  expect(button, label).toBeDefined();
  expect(button!.props.disabled).not.toBe(true);
  await act(async () => {
    button!.props.onClick({ currentTarget: { focus: vi.fn() } });
  });
}
async function mount(element = <App />) {
  await act(async () => {
    tree = create(element);
  });
}

beforeEach(() => {
  bridge.view.getContext.mockResolvedValue({ extension: { project: { key: 'TEST' } } });
  bridge.invoke.mockImplementation(async (name: string) => {
    if (name === 'getDefenseMap') return map;
    if (name === 'getHole') return hole;
    if (name === 'getCallbackInbox') return inbox;
    return [];
  });
});
afterEach(() => {
  act(() => tree.unmount());
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe('Project and map interactions', () => {
  it('never loads a demo project for a missing context and retries with the actual Jira project', async () => {
    bridge.view.getContext.mockResolvedValueOnce({ extension: {} });
    await mount();
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(text(tree.root)).toContain('Open Close Call from a Jira project');
    await click('Try again');
    expect(bridge.invoke).toHaveBeenCalledWith('getDefenseMap', {
      projectId: 'TEST',
      windowDays: 90,
    });
    expect(tree.root.findByProps({ id: 'tab-map' }).props.tabIndex).toBe(0);
    await act(async () => {
      tree.root
        .findByProps({ id: 'tab-map' })
        .props.onKeyDown({ key: 'ArrowRight', preventDefault: vi.fn() });
    });
    expect(tree.root.findByProps({ id: 'tab-hole' }).props.tabIndex).toBe(0);
    expect(text(tree.root)).toContain('Can you make a broken payment look correct?');
    await click('Ledger simulator');
    expect(text(tree.root)).toContain('Sample exercise');
  });

  it('keeps keyboard and table labels equivalent, ignoring out-of-order cell results', async () => {
    await mount();
    const cells = tree.root.findAllByType('g').filter((node) => node.props['aria-label']);
    const label = cells[0]!.props['aria-label'];
    expect(label).toContain('4 slipped through (0 caught of 4 reaching Tests), protection lost');
    let resolve!: (value: unknown) => void;
    bridge.invoke.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const event = { currentTarget: { focus: vi.fn() }, key: 'Enter', preventDefault: vi.fn() };
    await act(async () => {
      cells[0]!.props.onKeyDown(event);
    });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(text(tree.root)).toContain('Loading cell details');
    const response = {
      layerName: 'Tests',
      passed: 2,
      stopped: 0,
      cases: [],
      protectionStatus: 'unverified',
    };
    bridge.invoke.mockResolvedValueOnce({ ...response, faultVectorName: 'Second cell' });
    await act(async () => {
      cells[1]!.props.onClick(event);
    });
    await act(async () => {
      resolve({ ...response, faultVectorName: 'Stale cell' });
    });
    expect(text(tree.root)).toContain('Second cell');
    expect(text(tree.root)).not.toContain('Stale cell');
    await click('Close');
    expect(event.currentTarget.focus).toHaveBeenCalled();
    await click('Table view');
    expect(tree.root.findByProps({ 'aria-label': label }).props['aria-label']).toEqual(label);
  });

  it('discards a pending team view after clearing the catcher', async () => {
    await mount();
    let resolve!: (value: unknown) => void;
    bridge.invoke.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const select = tree.root.findByProps({ 'aria-label': 'Select catcher for exposure view' });
    await act(async () => {
      select.props.onChange({ target: { value: 'prior' } });
    });
    expect(text(tree.root)).toContain('Loading team exposure');
    await act(async () => {
      select.props.onChange({ target: { value: '' } });
    });
    await act(async () => {
      resolve({ catcherDisplay: 'Prior selection', byFaultVector: [] });
    });
    expect(text(tree.root)).not.toContain('Prior selection');
    expect(text(tree.root)).not.toContain('Loading team exposure');
  });

  it('keeps local exercise edits accurate for other tokens and enforces the operation limit', async () => {
    await mount();
    await click('Protection gaps & exercise');
    await click('Ledger simulator');
    await click('Try A, A, A');
    expect(text(tree.root)).toContain('Expected effects A.');
    await click('+ C');
    expect(text(tree.root)).toContain('Original applied A, A. Expected effects A, C.');
    expect(text(tree.root)).not.toContain('dropped B');
    expect(tree.root.findAllByType('mark').map(text)).toEqual(['A']);
    for (let n = 4; n < 12; n++) await click('+ B');
    expect(findButton('+ A')?.props.disabled).toBe(true);
    expect(bridge.invoke).toHaveBeenCalledTimes(1);
  });

  it('explains a recorded discovery miss only when a direct check caught it on the same commit', async () => {
    const run = (stage: string, commitSha: string, pass: boolean) => ({
      id: stage,
      stage,
      commitSha,
      path: stage === 'direct' ? 'direct' : 'normal',
      recordedAt: '2026-12-01T14:20:00Z',
      result: pass ? 'pass' : 'miss',
      testsSelected: ['tests::retry'],
      perVersion: {
        original: { outcome: pass ? 'fail' : 'pass' },
        overcorrection: { outcome: 'fail' },
        corrected: { outcome: 'pass' },
      },
    });
    await mount();
    const moved = run('moved', 'abc', false);
    bridge.invoke
      .mockResolvedValueOnce(hole)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ holeId: hole.id, runs: [moved, run('direct', 'xyz', true)] });
    await click('Compare runs');
    expect(text(tree.root)).not.toContain('Diagnostic direct-file run (abc)');
    await click('← Back to map');
    bridge.invoke
      .mockResolvedValueOnce(hole)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        holeId: hole.id,
        runs: [moved, run('direct', 'abc', true), run('restored', 'xyz', true)],
      });
    await click('Compare runs');
    expect(text(tree.root)).toContain('Diagnostic direct-file run (abc)');
    expect(text(tree.root)).toContain('After move');
    expect(text(tree.root)).toContain('After repair');
    expect(tree.root.findAllByType('summary').map(text)).toContain('1 test');
  });

  it('keeps hole evidence when optional replay history fails and distinguishes all three actions', async () => {
    await mount();
    bridge.invoke
      .mockResolvedValueOnce(hole)
      .mockRejectedValueOnce(new Error('private detail'))
      .mockRejectedValueOnce(new Error('private detail'));
    await click('Compare runs');
    expect(text(tree.root)).toContain('Could not load replay evidence');
    expect(text(tree.root)).not.toContain('private detail');
    expect(text(tree.root)).toContain(hole.consequence);
    await click('← Back to map');
    await click('Open repair');
    expect(text(tree.root)).toContain('Protection gaps & exercise');
    await click('← Back to map');
    await click('View recorded repair');
    expect(text(tree.root)).toContain('Back to map');
  });
});

describe('Callback review', () => {
  it('lets a lead remove identifying details, omit the fix and read only shared replies', async () => {
    const draft = {
      ...inbox.callbacks[0]!,
      id: 'lesson',
      status: 'draft',
      lesson: 'Check with @name',
    };
    const sent = {
      ...draft,
      id: 'sent',
      status: 'sent',
      lesson: 'One operation',
      sharedResponses: [
        { response: 'ask', text: 'Which operation key?', sharedAt: '2026-12-10T10:00:00Z' },
      ],
    };
    bridge.invoke
      .mockResolvedValueOnce({ callbacks: [] })
      .mockResolvedValueOnce([draft, sent])
      .mockResolvedValueOnce([]);
    await mount(<CallbacksView projectId="BILL" />);
    expect(text(tree.root)).toContain('Which operation key?');
    const [lesson, fix] = tree.root.findAllByType('textarea');
    await act(async () => lesson!.props.onChange({ target: { value: ' ' } }));
    expect(findButton('Approve & send')?.props.disabled).toBe(true);
    await act(async () => lesson!.props.onChange({ target: { value: ' One operation ' } }));
    await act(async () => fix!.props.onChange({ target: { value: '' } }));
    await click('Approve & send');
    expect(bridge.invoke).toHaveBeenCalledWith('approveCallback', {
      callbackId: 'lesson',
      lesson: 'One operation',
      proposedFix: null,
    });
  });
  it('shares the displayed response, surfaces errors, and keeps receiver-side decisions separate', async () => {
    const received = structuredClone(inbox);
    const item = received.callbacks[0]!;
    item.response = 'ask';
    item.responseText = 'Which operation key?';
    item.exposureCheck!.needsRecheck = true;
    bridge.invoke.mockResolvedValueOnce(received);
    await mount(<CallbacksView projectId="CCREF" />);
    expect(findButton('Confirm assessment')).toBeUndefined();
    expect(findButton('Accept on source work item')).toBeUndefined();
    bridge.invoke.mockRejectedValueOnce(new Error('private exception'));
    await click('Confirm & share back');
    expect(bridge.invoke).toHaveBeenCalledWith('respondToCallback', {
      response: 'ask',
      responseText: item.responseText,
      recipientId: item.recipientId,
      shareBack: true,
    });
    expect(text(tree.root)).toContain('Could not complete this action');
    expect(text(tree.root)).not.toContain('private exception');
  });

  it('offers a separate source review and does not require disclosure of receiver citations', async () => {
    bridge.invoke
      .mockResolvedValueOnce({ callbacks: [] })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'pair',
          targetIssueId: 'BILL-4',
          examples: hole.challenge!.examples,
          rationaleShared: 'Shared rules',
        },
      ]);
    await mount(<CallbacksView projectId="BILL" />);
    expect(text(tree.root)).toContain('Review shared contrast pair for BILL-4');
    expect(text(tree.root)).toContain('Shared rules');
    expect(findButton('Dispute')).toBeDefined();
    await click('Accept on source work item');
    expect(bridge.invoke).toHaveBeenCalledWith('acceptContrastPair', { pairId: 'pair' });
    expect(findButton('Accept on source work item')).toBeUndefined();
  });

  it('polls only the inbox until completion and releases its Realtime subscription', async () => {
    vi.useFakeTimers();
    const running = structuredClone(inbox);
    const check = running.callbacks[0]!.exposureCheck!;
    check.status = 'running';
    const unsubscribe = vi.fn(async () => undefined);
    bridge.realtime.subscribeGlobal.mockResolvedValue({ unsubscribe });
    await mount(<CallbacksView projectId="CCREF" />);
    bridge.invoke
      .mockResolvedValueOnce({ checkId: check.id, jobId: 'job', channel: 'cc-job' })
      .mockResolvedValueOnce(running);
    await click('Assess our exposure');
    const [, notify] = bridge.realtime.subscribeGlobal.mock.calls[0]!;
    expect(() => notify('not-json')).not.toThrow();
    bridge.invoke.mockClear();
    for (let i = 0; i < 2; i++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });
    expect(bridge.invoke).toHaveBeenCalledTimes(1);
    expect(bridge.invoke).toHaveBeenCalledWith('getCallbackInbox', { projectId: 'CCREF' });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe('Strategy enhancements: playground, trace mode, timeline, intelligence, and privacy/readiness UI', () => {
  it('runs the multi-domain counterexample playground locally across Payments, Inventory, and Scheduling', async () => {
    await mount();
    await click('Protection gaps & exercise');
    // Payments default: run search to see weak assertions fooled by A -> A -> B
    expect(text(tree.root)).toContain('Can you make a broken payment look correct?');
    await click('Find a counterexample');
    expect(text(tree.root)).toContain('A → A → B');

    // Guided button: add missing assertions -> catches defect
    await click('Add missing assertions & rerun');
    expect(text(tree.root)).toContain('Selected assertions caught the defect');

    // Switch to Inventory and Scheduling domains
    await click('Inventory');
    expect(text(tree.root)).toContain('Can you make double stock deduction look correct?');
    expect(text(tree.root)).toContain('demo-repo/domains/inventory/inventory.py');
    await click('Scheduling');
    expect(text(tree.root)).toContain('Can you make a daylight-saving shift look correct?');
    expect(text(tree.root)).toContain('demo-repo/domains/scheduling/scheduling.py');
    expect(bridge.invoke).toHaveBeenCalledTimes(1);
  });

  it('supports single-close-call trace mode on DefenseMapSvg and on-demand timeline reconstruction', async () => {
    const tracedMap: MapModel = {
      ...map,
      traceableCloseCalls: [
        {
          id: '01CC_TRACE_000000000000001',
          consequence: 'Duplicate capture on retry',
          faultVectorId: map.lanes[0]!.faultVectorId,
          faultVectorName: map.lanes[0]!.name,
          saveLayerId: map.slices[1]?.layerId ?? map.slices[0]!.layerId,
          saveLayerName: map.slices[1]?.name ?? map.slices[0]!.name,
          occurredAt: '2026-04-01T00:00:00Z',
          isDemo: true,
          path: [
            { layerId: map.slices[0]!.layerId, outcome: 'passed' },
            { layerId: map.slices[1]?.layerId ?? map.slices[0]!.layerId, outcome: 'stopped' },
          ],
        },
      ],
    };
    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getDefenseMap') return tracedMap;
      if (name === 'getPatternTimeline') {
        return {
          projectId: 'TEST',
          faultVectorName: 'Duplicate retry',
          currentStatus: 'protection_lost',
          hasDemoData: true,
          historicalMilestones: [{ label: 'Demonstrated', occurredAt: '2026-04-01T00:00:00Z' }],
          events: [
            {
              id: 'ev1',
              occurredAt: '2026-04-01T00:00:00Z',
              kind: 'near_miss_confirmed',
              title: 'Near miss confirmed',
              description: 'Caught in review',
              faultVectorName: 'Duplicate retry',
              defenseLayerName: 'Review',
              safeguardStatusAtPoint: 'unverified',
              isDemo: true,
              isCurrent: false,
            },
            {
              id: 'ev2',
              occurredAt: '2026-04-05T00:00:00Z',
              kind: 'protection_lost',
              title: 'Protection disappeared',
              description: 'Tests dropped from normal build',
              faultVectorName: 'Duplicate retry',
              defenseLayerName: 'Tests',
              safeguardStatusAtPoint: 'protection_lost',
              isDemo: true,
              isCurrent: true,
            },
          ],
        };
      }
      return [];
    });

    await mount();
    const traceSelect = tree.root.findByProps({ id: 'cc-trace-select' });
    await act(async () => {
      traceSelect.props.onChange({ target: { value: '01CC_TRACE_000000000000001' } });
    });
    expect(text(tree.root)).toContain('Traced close call:');
    expect(text(tree.root)).toContain('Duplicate capture on retry');

    // Open on-demand incident reconstruction timeline & compare before vs after
    await click('Reconstruct pattern history');
    expect(text(tree.root)).toContain('Protection disappeared');
    await click('Compare 2026-04-01 vs 2026-04-05');
    expect(text(tree.root)).toContain('Earliest recorded point');
    expect(text(tree.root)).toContain('Selected / latest point');
  });

  it('loads Dependencies & drift tab (open work at risk, cross-team matrix, drift review) and Quick start & privacy tab', async () => {
    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getDefenseMap') return map;
      if (name === 'getDependencyIntelligence') {
        return {
          projectId: 'TEST',
          graphAvailable: false,
          graphFallbackNotice: 'Using Jira fallback.',
          restrictedCount: 0,
          hasDemoData: true,
          nodes: [],
          edges: [],
          openWorkAtRisk: [
            {
              issueKey: 'BILL-77',
              summary: 'Adjust retry queue',
              projectId: 'TEST',
              areaName: 'billing-retry',
              safeguardStatus: 'protection_lost',
              directness: 'area_clue_fallback',
              whyItMatters: 'Touches area with Protection lost.',
              recommendedNextAction: 'Replay challenge before shipping.',
            },
          ],
        };
      }
      if (name === 'getCrossTeamVerificationMatrix') {
        return {
          challengeId: 'CH1',
          challengeRevision: 2,
          areaName: 'billing-retry',
          isDemo: true,
          teams: [
            { projectId: 'BILL', teamLabel: 'Billing' },
            { projectId: 'REFUND', teamLabel: 'Refunds' },
          ],
          rows: [
            {
              exampleIndex: 0,
              exampleLabel: 'Duplicate retry',
              sequence: ['A', 'A'],
              expected: ['A'],
              cells: [
                {
                  projectId: 'BILL',
                  teamLabel: 'Billing',
                  outcome: 'passed',
                  provenance: 'ci_confirmed',
                  challengeRevision: 2,
                  verifiedAt: '2026-04-01T00:00:00Z',
                  sharedApproved: true,
                  viewerCanInspectDetails: true,
                  commitSha: 'abc1234',
                },
                {
                  projectId: 'REFUND',
                  teamLabel: 'Refunds',
                  outcome: 'unverified',
                  provenance: 'unverified',
                  challengeRevision: 2,
                  verifiedAt: null,
                  sharedApproved: false,
                  viewerCanInspectDetails: false,
                  commitSha: null,
                },
              ],
            },
          ],
        };
      }
      if (name === 'getDecisionDriftEvents') {
        return [
          {
            id: 'DR1',
            sourceRef: 'confluence:page:9001',
            pageTitle: null,
            pageVersion: 3,
            challengeId: 'CH1',
            holeId: 'H1',
            projectId: 'TEST',
            classification: 'substantive',
            proposedSummary: 'Split shipment policy changed.',
            proposedExamples: null,
            status: 'pending_review',
            reviewedBy: null,
            reviewedAt: null,
            createdAt: '2026-04-05T00:00:00Z',
          },
        ];
      }
      if (name === 'reviewDecisionDrift') {
        return { driftId: 'DR1', status: 'editorial_dismissed', newChallengeRevision: null };
      }
      if (name === 'getReadinessStatus') {
        return {
          hasDemoData: true,
          hasRealRecords: false,
          capabilities: [
            {
              key: 'jira_capture',
              label: 'Jira capture',
              status: 'ready',
              explanation: 'Active.',
              recoveryAction: null,
            },
          ],
        };
      }
      if (name === 'getPrivacyInspection') {
        return {
          viewerInTeam: true,
          accessibleSourcesCount: 2,
          restrictedSourcesCount: 1,
          deidentifiedLessonsCount: 1,
          viewerAccessSummary: 'You have team-level access.',
          rows: [
            {
              information: 'Source code and diffs',
              handling: 'Processed transiently in memory; never stored',
              verified: true,
            },
          ],
        };
      }
      return [];
    });

    await mount();
    await click('Changes at risk');
    expect(text(tree.root)).toContain('BILL-77');
    expect(text(tree.root)).toContain('Cross-team verification matrix');
    expect(text(tree.root)).toContain('Split shipment policy changed.');

    await click('Editorial / spelling only (keep evidence)');
    expect(bridge.invoke).toHaveBeenCalledWith('reviewDecisionDrift', {
      driftId: 'DR1',
      action: 'confirm_editorial',
    });

    await click('Setup & privacy');
    expect(text(tree.root)).toContain('Project setup & integration readiness');
    expect(text(tree.root)).toContain('What Close Call knows');
    expect(text(tree.root)).toContain('Source code and diffs');
  });

  it('runs Blind challenge mode with deliberate Predict -> Diagnose -> Reveal -> Next case flow (zero backend writes)', async () => {
    await mount();
    bridge.invoke.mockClear();
    await click('Protection gaps & exercise');
    await click('Blind challenge mode');

    // Choose Blind Case #3 (weakened assertion) — before reveal, hidden change title must NOT appear
    const caseSelect = tree.root.findByProps({ id: 'cc-blind-case' });
    await act(async () => {
      caseSelect.props.onChange({ target: { value: 'blind-03' } });
    });
    expect(text(tree.root)).toContain('Observed signals (hidden change sealed)');
    expect(text(tree.root)).toContain('Your guess stays in this tab.');
    expect(text(tree.root)).not.toContain('Operation-level assertion weakened to check $60 total only');
    // Diagnose button is disabled until a prediction is selected (or explicit skip clicked)
    expect(findButton('Diagnose from evidence')?.props.disabled).toBe(true);

    // Make ephemeral prediction
    const predSelect = tree.root.findByProps({ id: 'cc-blind-prediction' });
    await act(async () => {
      predSelect.props.onChange({ target: { value: 'assertion_weakened' } });
    });

    // Run evidence-only diagnosis — prediction becomes frozen after diagnosis
    await click('Diagnose from evidence');
    expect(text(tree.root)).toContain('Assertion weakened');
    expect(text(tree.root)).toContain('Matches your prediction');
    expect(tree.root.findByProps({ id: 'cc-blind-prediction' }).props.disabled).toBe(true);

    // Reveal hidden change
    await click('Reveal hidden change');
    expect(text(tree.root)).toContain('Operation-level assertion weakened to check $60 total only');

    // Next case starts a fresh round and clears prior reveal without calling backend
    await click('Start next blind case');
    expect(text(tree.root)).not.toContain('Matches your prediction');
    expect(text(tree.root)).not.toContain('Revealed hidden change:');
    expect(bridge.invoke).not.toHaveBeenCalled();
  });

  it('renders Protection effectiveness follow-up inside the Defense Map and links rows to hole actions', async () => {
    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getDefenseMap') return map;
      if (name === 'getProtectionEffectiveness') {
        return {
          projectId: 'TEST',
          windowDays: 90,
          demoExcluded: false,
          hasDemoData: true,
          restrictedCount: 0,
          nonExclusiveNote:
            'Distinct close calls, distinct safeguards, and distinct catches use separate units.',
          measures: [
            {
              key: 'confirmed_close_calls',
              label: 'Confirmed close calls',
              count: 14,
              denominator: null,
              unit: 'distinct confirmed close calls',
              note: 'Confirmed non-minor near misses.',
            },
            {
              key: 'current_losses',
              label: 'Current losses',
              count: 1,
              denominator: 3,
              unit: 'distinct safeguards',
              note: 'Currently protection_lost.',
            },
          ],
          recurringHumanDependentPatterns: [
            {
              areaName: 'payment-client',
              faultVectorName: 'Retry idempotency',
              closeCallCount: 4,
              humanStopCount: 4,
              automatedStopCount: 0,
              suppressed: false,
              suppressionNotice: null,
            },
          ],
          rows: [
            {
              rowId: 'sg:1',
              closeCallId: 'cc1',
              holeId: hole.id,
              safeguardId: 'sg1',
              areaName: 'payment-client',
              faultVectorName: 'Retry idempotency',
              consequence: 'Duplicate payment capture on retry',
              safeguardIdentifier: 'tests.test_operations::test_retry',
              artifactRef: 'CCBILL-204',
              historicalMilestones: {
                patched: true,
                demonstrated: true,
                observed: false,
                observedCatchCount: 0,
              },
              currentStatus: 'protection_lost',
              unresolvedGapAgeDays: 5,
              recommendedAction: 'repair',
              recommendedActionLabel: 'Repair',
              isDemo: true,
            },
          ],
        };
      }
      if (name === 'getHole') return hole;
      if (name === 'getRecordedRuns') return [];
      if (name === 'investigateProtectionLoss') return null;
      return [];
    });

    await mount();
    await click('Protection effectiveness');
    expect(text(tree.root)).toContain('Which fixes still need proof?');
    expect(text(tree.root)).toContain('distinct confirmed close calls');
    expect(text(tree.root)).toContain('Areas still caught only by human review');
    expect(text(tree.root)).toContain('tests.test_operations::test_retry');

    await click('Repair');
    expect(bridge.invoke).toHaveBeenCalledWith('getHole', { holeId: hole.id });
  });

  it('supports the full read-only example workspace from a blank project with zero backend mutations or live calls across all tabs and rapid mode switches', async () => {
    const emptyMap: MapModel = {
      ...map,
      totals: {
        recordedCloseCalls: 0,
        escapes: 0,
        savesByKind: { automated: 0, ai: 0, human: 0, operational: 0 },
        openHoles: 0,
        holesByLabel: { patched: 0, demonstrated: 0, observed: 0 },
        aiBlindSpots: 0,
        agentAuthoredCount: 0,
        catchConcentration: null,
        incidentsWithForeshadowing: 0,
      },
      protectionLostCards: [],
      cells: [],
      lanes: [],
      viewerInTeam: false,
      hasDemoData: false,
    };
    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getDefenseMap') return emptyMap;
      throw new Error(`Unexpected live call: ${name}`);
    });

    await mount();
    // Empty start screen leads directly with primary example action and hides zero-value metrics & map view switcher
    expect(text(tree.root)).toContain('Would our tests catch the same bug today?');
    expect(text(tree.root)).toContain('Explore a complete example');
    expect(text(tree.root)).toContain('Try a challenge');
    expect(text(tree.root)).toContain('Check project setup');
    expect(findButton('Table view')).toBeUndefined();
    expect(text(tree.root)).not.toContain('Escapes (incidents');

    // Clear initial getDefenseMap call; everything from here until exit MUST make ZERO backend calls!
    bridge.invoke.mockClear();
    bridge.realtime.subscribeGlobal.mockClear();

    await click('Explore a complete example');
    expect(text(tree.root)).toContain('Read-only example');
    expect(text(tree.root)).toContain('Practice here without changing your project.');
    expect(text(tree.root)).toContain('EXAMPLE-BILL');
    expect(text(tree.root)).toContain('Exit example');
    expect(text(tree.root)).toContain('Example snapshot:');
    expect(text(tree.root)).not.toContain('Current live status:');

    // Defense Map -> Table -> Protection effectiveness (6 confirmed close calls matching map's 6!) -> Compare runs
    await click('Table view');
    expect(text(tree.root)).toContain('Retry idempotency');
    await click('Protection effectiveness');
    expect(text(tree.root)).toContain('Which fixes still need proof?');
    expect(text(tree.root)).toContain('inventory-service');

    await click('Compare runs');
    expect(text(tree.root)).toContain('Protection lost · A duplicate charge passed the tests');
    expect(text(tree.root)).toContain('Current state: lost');
    expect(text(tree.root)).toContain('Behavioral rule');
    expect(text(tree.root)).toContain('Weakened assertion');
    expect(text(tree.root)).toContain('After repair');
    expect(text(tree.root)).toContain('Read-only example: Recording owner confirmations');

    // Direct jump to Refunds perspective & return back
    await click('Why one charge per order breaks Refunds');
    expect(text(tree.root)).toContain("Viewing from Refunds' perspective");
    expect(text(tree.root)).toContain('Partial Capture & Split Settlement');
    expect(text(tree.root)).toContain('conflicts');
    expect(text(tree.root)).not.toContain('Assess our exposure');
    await click('← Back to Billing comparison');
    expect(text(tree.root)).toContain('Protection lost · A duplicate charge passed the tests');

    // Changes at risk (Team verification matrix + Policy drift, zero mutation buttons)
    await click('Changes at risk');
    expect(text(tree.root)).toContain('SAMPLE-219');
    expect(text(tree.root)).toContain('Billing (sample)');
    expect(text(tree.root)).toContain('Refunds (sample)');
    expect(text(tree.root)).toContain('Checkout (sample)');
    expect(text(tree.root)).toContain('Confluence policy drift');
    expect(text(tree.root)).not.toContain('Save for my team only');

    // Setup & privacy
    await click('Setup & privacy');
    expect(text(tree.root)).toContain('What Close Call knows');
    expect(text(tree.root)).toContain('Read-only example workspace: viewing isolated sample fixtures only');

    // Zero backend calls & zero realtime subscriptions across the ENTIRE read-only journey!
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(bridge.realtime.subscribeGlobal).not.toHaveBeenCalled();

    // Exit example returns cleanly to the empty live project (no sample counts leaked)
    await click('Exit example');
    expect(text(tree.root)).not.toContain('EXAMPLE-BILL');
    expect(text(tree.root)).toContain('Would our tests catch the same bug today?');

    // Rapid re-enter & exit stability check
    bridge.invoke.mockClear();
    await click('Explore a complete example');
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(text(tree.root)).toContain('Read-only example');
    await click('Exit example');
    expect(text(tree.root)).toContain('Would our tests catch the same bug today?');
  });

  it('isolates sample mode when entered during a pending live request or active Realtime subscription, ignoring late callbacks and returning cleanly to live data', async () => {
    vi.useFakeTimers();
    let resolveLiveMap!: (value: MapModel) => void;
    let resolveRealtimeToken!: (value: { channel: string; realtimeToken: string | null }) => void;
    let realtimeNotify: ((event?: unknown) => void) | null = null;
    const unsubscribe = vi.fn(async () => undefined);

    bridge.realtime.subscribeGlobal.mockImplementation(
      async (_channel: string, cb: (event?: unknown) => void) => {
        realtimeNotify = cb;
        return { unsubscribe };
      },
    );

    // 1. Mount while getDefenseMap is slow/pending; verify slow-startup notice after 3s
    bridge.invoke.mockImplementation((name: string) => {
      if (name === 'getDefenseMap') {
        return new Promise<MapModel>((resolve) => {
          resolveLiveMap = resolve;
        });
      }
      if (name === 'getProjectRealtimeToken') {
        return new Promise((resolve) => {
          resolveRealtimeToken = resolve;
        });
      }
      throw new Error(`Unexpected live call: ${name}`);
    });

    await mount();
    expect(text(tree.root)).toContain('Loading defense map...');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    expect(text(tree.root)).toContain('first-time setup');

    // Enter sample mode WHILE getDefenseMap is still pending
    bridge.invoke.mockClear();
    await click('Explore a complete example');
    expect(text(tree.root)).toContain('Read-only example');
    expect(text(tree.root)).toContain('EXAMPLE-BILL');

    // Late resolution of the pending live map MUST NOT overwrite sample mode or trigger calls
    await act(async () => {
      resolveLiveMap(map);
    });
    expect(text(tree.root)).toContain('EXAMPLE-BILL');
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(bridge.realtime.subscribeGlobal).not.toHaveBeenCalled();

    // Verify sample wording covers $60 totals, Refunds shipment B rejection, and no Observed credit on restoration
    await click('Compare runs');
    await click('View recorded repair');
    const compareText = text(tree.root);
    expect(compareText).toContain('$30 + $30');
    expect(compareText).toContain('never grants Observed credit');
    await click('Team requests');
    expect(text(tree.root)).toContain('conflicts with Refunds split shipments');
    expect(text(tree.root)).toContain('shipment B');
    expect(bridge.invoke).not.toHaveBeenCalled();

    // 2. Exit sample mode -> returns cleanly to live project and loads live map
    const liveHandlers = async (name: string) => {
      if (name === 'getDefenseMap') return map;
      if (name === 'getProjectRealtimeToken') {
        return { channel: 'cc-project-TEST', realtimeToken: 'tok-live' };
      }
      if (name === 'getReadinessStatus') {
        return { hasDemoData: false, hasRealRecords: false, capabilities: [] };
      }
      if (name === 'getPrivacyInspection') {
        return {
          viewerInTeam: true,
          accessibleSourcesCount: 0,
          restrictedSourcesCount: 0,
          deidentifiedLessonsCount: 0,
          viewerAccessSummary: 'Live project',
          rows: [],
        };
      }
      return [];
    };
    bridge.invoke.mockImplementation(liveHandlers);
    await click('Exit example');
    expect(text(tree.root)).not.toContain('EXAMPLE-BILL');
    expect(bridge.invoke).toHaveBeenCalledWith('getDefenseMap', {
      projectId: 'TEST',
      windowDays: 90,
    });

    // Enable live updates (attaches Realtime subscription -> Connected only after subscribe resolves)
    await click('Follow live updates');
    expect(bridge.realtime.subscribeGlobal).toHaveBeenCalledTimes(1);
    expect(text(tree.root)).toContain('Live updates: Connected');
    expect(realtimeNotify).toBeTruthy();

    // Switch to Setup & privacy and enter sample mode -> MUST unsubscribe Realtime immediately
    await click('Setup & privacy');
    bridge.invoke.mockClear();
    await click('Explore a complete example');
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    // Late Realtime notification after entering sample mode MUST NOT call getDefenseMap
    await act(async () => {
      realtimeNotify?.({ kind: 'safeguard_status' });
    });
    expect(bridge.invoke).not.toHaveBeenCalled();

    // 3. Test entering sample mode while getProjectRealtimeToken itself is still pending
    bridge.invoke.mockImplementation((name: string) => {
      if (name === 'getProjectRealtimeToken') {
        return new Promise((resolve) => {
          resolveRealtimeToken = resolve;
        });
      }
      return liveHandlers(name);
    });
    await click('Exit example');
    await click('Follow live updates');
    await click('Setup & privacy');
    bridge.realtime.subscribeGlobal.mockClear();
    bridge.invoke.mockClear();
    await click('Explore a complete example');
    await act(async () => {
      resolveRealtimeToken({ channel: 'cc-project-TEST', realtimeToken: 'late-tok' });
    });
    expect(bridge.realtime.subscribeGlobal).not.toHaveBeenCalled();
    expect(bridge.invoke).not.toHaveBeenCalled();
  });

  it('unsubscribes CallbacksView Realtime and hides mutation buttons when toggled into readOnlySample mode', async () => {
    const running = structuredClone(inbox);
    const check = running.callbacks[0]!.exposureCheck!;
    check.status = 'running';
    let realtimeNotify: ((event?: unknown) => void) | null = null;
    const unsubscribe = vi.fn(async () => undefined);
    bridge.realtime.subscribeGlobal.mockImplementation(
      async (_channel: string, cb: (event?: unknown) => void) => {
        realtimeNotify = cb;
        return { unsubscribe };
      },
    );
    await mount(<CallbacksView projectId="CCREF" />);
    bridge.invoke
      .mockResolvedValueOnce({ checkId: check.id, jobId: 'job-iso', channel: 'cc-job-iso' })
      .mockResolvedValueOnce(running);
    await click('Assess our exposure');
    expect(bridge.realtime.subscribeGlobal).toHaveBeenCalledTimes(1);

    bridge.invoke.mockClear();
    await act(async () => {
      (tree as unknown as { update: (el: React.ReactElement) => void }).update(
        <CallbacksView
          projectId="EXAMPLE-REFUNDS"
          readOnlySample
          sampleData={{ inbox, drafts: [], pendingPairs: [] }}
        />,
      );
    });
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    // Late Realtime push after toggling to read-only sample mode MUST NOT invoke backend
    await act(async () => {
      realtimeNotify?.(JSON.stringify({ jobId: 'job-iso', status: 'done' }));
    });
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(findButton('Confirm assessment')).toBeUndefined();
    expect(findButton('Assess our exposure')).toBeUndefined();
  });

  it('shows actionable cold-start recovery guidance without raw DB errors when initial map load fails', async () => {
    bridge.invoke.mockRejectedValueOnce(new Error('SQL_ERROR: Table close_calls does not exist'));
    await mount();
    const out = text(tree.root);
    expect(out).toContain('first-time database setup may still be finishing');
    expect(out).not.toContain('SQL_ERROR');
    expect(out).not.toContain('does not exist');
    expect(findButton('Try again')).toBeDefined();
    expect(findButton('Explore a complete example')).toBeDefined();

    // Retry recovers cleanly once initialization completes
    bridge.invoke.mockResolvedValueOnce(map);
    await click('Try again');
    expect(text(tree.root)).toContain('Recorded close calls');
  });
});

describe('P0 & P1 UI/UX regression checks', () => {
  it('P0.1: keeps Inventory (SAMPLE-310) isolated from Payments, matches map and effectiveness totals (6), and blocks all live/router calls in sample mode', async () => {
    await mount();
    bridge.invoke.mockClear();
    bridge.router.open.mockClear();
    bridge.realtime.subscribeGlobal.mockClear();

    await click('Setup & privacy');
    await click('Explore a complete example');
    bridge.invoke.mockClear();
    bridge.router.open.mockClear();
    bridge.realtime.subscribeGlobal.mockClear();

    // Verify Defense Map shows 6 recorded close calls and matches Effectiveness (6)
    expect(text(tree.root)).toContain('6');
    await click('Protection effectiveness');
    expect(text(tree.root)).toContain('6');
    expect(text(tree.root)).toContain('distinct confirmed close calls');

    // Open Payments -> verify Payments evidence
    await click('Compare runs');
    expect(text(tree.root)).toContain('A duplicate charge passed the tests');

    // Return to map and switch back to Map diagram, then open Inventory reservation at Tests -> Tests (SAMPLE-310)
    await click('← Back to map');
    await click('Map');
    const cells = tree.root.findAllByType('g').filter((node) => node.props['aria-label']);
    const invCell = cells.find((c) =>
      String(c.props['aria-label']).includes('Inventory reservation'),
    );
    expect(invCell).toBeDefined();
    await act(async () => {
      invCell!.props.onClick({ currentTarget: { focus: vi.fn() } });
    });
    expect(text(tree.root)).toContain('Inventory has a test, but no replay has verified it yet.');
    // Sample cell drilldown issue refs are inert (no router.open button)
    expect(text(tree.root)).toContain('Example item');
    await click('Tests (SAMPLE-310)');

    const invText = text(tree.root);
    expect(invText).toContain('Inventory has a test, but no replay has verified it yet.');
    expect(invText).toContain('tests.test_inventory::test_retry_deduplicates_reservation');
    expect(invText).not.toContain('A duplicate charge passed the tests');
    expect(invText).not.toContain('d4e5f6a');
    expect(invText).not.toContain('Three-way fire drill');

    // Opening the practice toggle uses the matching Inventory domain only
    await click('Practice Inventory scenario');
    expect(text(tree.root)).toContain('Can you make double stock deduction look correct?');
    expect(text(tree.root)).not.toContain('Can you make a broken payment look correct?');

    // Switch back to Payments via map -> Compare runs
    await click('← Back to map');
    await click('Compare runs');
    expect(text(tree.root)).toContain('A duplicate charge passed the tests');

    // Zero backend, router, or realtime calls during entire sample journey
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(bridge.router.open).not.toHaveBeenCalled();
    expect(bridge.realtime.subscribeGlobal).not.toHaveBeenCalled();
  });

  it('P0.2: renders live CI-only investigation when recorded runs are empty, shows Ordinary build unknown, warns on stale challenge revision, and guards repair creation', async () => {
    const ciOnlyInvestigation = {
      holeId: hole.id,
      challengeId: hole.challenge!.id,
      challengeRevision: 99, // Deliberately mismatched against hole.challenge.revision (2)
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      currentStatus: 'protection_lost',
      mechanism: 'assertion_weakened',
      summary: 'A newer replay missed the original bug with all expected tests selected.',
      revisions: [
        {
          id: 'rev-ci-1',
          commitSha: 'ci_base_01',
          recordedAt: '2026-12-01T10:00:00Z',
          path: 'normal',
          provenance: 'ci_confirmed',
          challengeResult: 'pass',
          normalBuildPassed: null,
          originalOutcome: 'fail',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          testsSelected: ['tests/test_retry.py::test_dup'],
          expectedTests: ['tests/test_retry.py::test_dup'],
          missingTests: [],
          explanation: 'Earlier baseline caught the duplicate capture.',
        },
        {
          id: 'rev-ci-2',
          commitSha: 'ci_weak_02',
          recordedAt: '2026-12-02T10:00:00Z',
          path: 'normal',
          provenance: 'ci_confirmed',
          challengeResult: 'miss',
          normalBuildPassed: null,
          originalOutcome: 'pass',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          testsSelected: ['tests/test_retry.py::test_dup'],
          expectedTests: ['tests/test_retry.py::test_dup'],
          missingTests: [],
          explanation: 'Weakened assertion only checked total.',
        },
      ],
      transitions: [
        {
          kind: 'lost',
          fromCommit: 'ci_base_01',
          toCommit: 'ci_weak_02',
          mechanism: 'assertion_weakened',
          summary: 'Protection lost on ci_weak_02.',
          missingTests: [],
        },
      ],
      recommendedAction: 'Strengthen the assertion to check operation identifiers.',
      repairArtifactRef: null,
    };

    let resolveCreate!: (val: { holeId: string; issueKey: string; created: boolean }) => void;
    bridge.invoke.mockImplementation((name: string) => {
      if (name === 'getDefenseMap') return Promise.resolve(map);
      if (name === 'getHole') return Promise.resolve({ ...hole, isDemo: false, artifactRef: null });
      if (name === 'investigateProtectionLoss') return Promise.resolve(ciOnlyInvestigation);
      if (name === 'getRecordedRuns') return Promise.resolve({ holeId: hole.id, runs: [] });
      if (name === 'createRepairWorkItem') {
        return new Promise((done) => {
          resolveCreate = done;
        });
      }
      return Promise.resolve([]);
    });

    await mount();
    await click('Compare runs');

    const out = text(tree.root);
    // Renders investigation even though getRecordedRuns returned []
    expect(out).toContain('Ordinary build unknown');
    expect(out).toContain('challenge revision 99');
    expect(out).toContain('restoring test discovery will not fix this');
    // Does not invent a fake CCBILL-204 repair key when artifactRef & repairArtifactRef are null
    expect(out).not.toContain('CCBILL-204');

    // Requires explicit confirmation before creating repair issue and blocks duplicate clicks
    await click('Create repair issue');
    expect(bridge.invoke).not.toHaveBeenCalledWith('createRepairWorkItem', expect.anything());
    expect(text(tree.root)).toContain('Confirm create repair issue');

    const confirmBtn = findButton('Confirm create repair issue');
    await act(async () => {
      confirmBtn!.props.onClick();
      confirmBtn!.props.onClick();
    });
    const createCalls = bridge.invoke.mock.calls.filter((c) => c[0] === 'createRepairWorkItem');
    expect(createCalls).toHaveLength(1);

    await act(async () => {
      resolveCreate({ holeId: hole.id, issueKey: 'BILL-555', created: true });
    });
    expect(text(tree.root)).toContain('BILL-555');
  });

  it('P0.3: IntelligenceView requires explicit outcome & opt-in sharing, resets on success, retains failed edits, and shows Revalidation needed', async () => {
    const depPayload = {
      projectId: 'TEST',
      graphAvailable: true,
      graphFallbackNotice: null,
      restrictedCount: 0,
      hasDemoData: false,
      nodes: [],
      edges: [],
      openWorkAtRisk: [],
    };
    const matrixPayload = {
      challengeId: 'CH1',
      challengeRevision: 2,
      areaName: 'billing-retry',
      isDemo: false,
      teams: [{ projectId: 'TEST', teamLabel: 'Billing' }],
      rows: [
        {
          exampleIndex: 0,
          exampleLabel: 'Duplicate retry',
          sequence: ['A', 'A'],
          expected: ['A'],
          cells: [],
        },
        {
          exampleIndex: 1,
          exampleLabel: 'Split shipment',
          sequence: ['A', 'B'],
          expected: ['A', 'B'],
          cells: [],
        },
      ],
    };
    const driftPayload = [
      {
        id: 'DR_SUB',
        sourceRef: 'confluence:page:9002',
        pageTitle: 'Split policy',
        pageVersion: 4,
        challengeId: 'CH1',
        holeId: 'H1',
        projectId: 'TEST',
        classification: 'substantive',
        proposedSummary: 'Allow two captures for split shipments.',
        proposedExamples: null,
        status: 'pending_review',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: '2026-04-06T00:00:00Z',
      },
    ];

    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getDefenseMap') return map;
      if (name === 'getDependencyIntelligence') return depPayload;
      if (name === 'getCrossTeamVerificationMatrix') return matrixPayload;
      if (name === 'getDecisionDriftEvents') return driftPayload;
      if (name === 'recordTeamVerification') return { id: 'ver-1' };
      if (name === 'reviewDecisionDrift') {
        return {
          driftId: 'DR_SUB',
          status: 'revision_approved',
          newChallengeRevision: 3,
          revalidationQueued: false,
        };
      }
      return [];
    });

    await mount();
    await click('Changes at risk');

    // Starts with Choose outcome... (Save disabled) and unchecked sharing
    expect(findButton('Save for my team only')?.props.disabled).toBe(true);
    const shareCheckbox = tree.root.findByProps({ type: 'checkbox' });
    expect((shareCheckbox.props as unknown as { checked: boolean }).checked).toBe(false);

    // Choose outcome and fail once -> edits preserved
    const outcomeSelect = tree.root.findByProps({ id: 'cc-tv-outcome' });
    await act(async () => {
      outcomeSelect.props.onChange({ target: { value: 'passed' } });
    });
    bridge.invoke.mockRejectedValueOnce(new Error('network blip'));
    await click('Save for my team only');
    expect(text(tree.root)).toContain('Could not save team verification.');
    expect((tree.root.findByProps({ id: 'cc-tv-outcome' }).props as unknown as { value: string }).value).toBe('passed');

    // Retry succeeds with team-only payload (sharedApproved: false) and resets selection
    await click('Save for my team only');
    expect(bridge.invoke).toHaveBeenCalledWith(
      'recordTeamVerification',
      expect.objectContaining({ outcome: 'passed', sharedApproved: false }),
    );
    expect(text(tree.root)).toContain('Saved passed outcome for TEST only');
    expect((tree.root.findByProps({ id: 'cc-tv-outcome' }).props as unknown as { value: string }).value).toBe('');

    // Explicit opt-in sharing sends sharedApproved: true
    await act(async () => {
      tree.root.findByProps({ id: 'cc-tv-outcome' }).props.onChange({ target: { value: 'failed' } });
      tree.root.findByProps({ type: 'checkbox' }).props.onChange({ target: { checked: true } });
    });
    await click('Save & share de-identified outcome');
    expect(bridge.invoke).toHaveBeenCalledWith(
      'recordTeamVerification',
      expect.objectContaining({ outcome: 'failed', sharedApproved: true }),
    );
    expect(text(tree.root)).toContain('with de-identified cross-team sharing enabled');

    // Policy drift approval announces Revalidation needed (not queued job)
    await click('Approve revised challenge (revalidation needed)');
    expect(text(tree.root)).toContain('Revalidation needed');
    expect(text(tree.root)).not.toContain('queued revalidation');
  });

  it('P0.3: CallbacksView starts with Choose response, blocks Adopt on policy conflict without acknowledgment, previews Adapt, and clears unsent edits on project change', async () => {
    const conflictInbox = structuredClone(inbox);
    conflictInbox.callbacks[0]!.response = null;
    conflictInbox.callbacks[0]!.responseText = null;
    conflictInbox.callbacks[0]!.exposureCheck!.fit = {
      verdict: 'conflicts',
      explanation: 'One charge per order rejects valid second shipments.',
      citations: [],
      hiddenDueToPermissions: false,
      openQuestion: null,
    };

    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getCallbackInbox') return conflictInbox;
      return [];
    });

    await mount(<CallbacksView projectId="CCREF" />);

    // Starts with Choose response... (no Adopt preselected)
    expect(findButton('Confirm & share back')?.props.disabled).toBe(true);
    expect(text(tree.root)).toContain('Choose response…');

    // Selecting Adopt on a conflict shows conflict warning and keeps submit disabled until acknowledged
    const respSelect = tree.root.findAllByType('select')[0]!;
    await act(async () => {
      respSelect.props.onChange({ target: { value: 'adopt' } });
    });
    expect(text(tree.root)).toContain('Policy conflict detected:');
    expect(findButton('Confirm & share back')?.props.disabled).toBe(true);

    // Switching to Adapt previews private draft notice and enables the real Adapt button once note is present
    await act(async () => {
      respSelect.props.onChange({ target: { value: 'adapt' } });
    });
    expect(text(tree.root)).toContain('What Adapt prepares (valid vs. invalid cases):');
    expect(text(tree.root)).toContain('Saved privately in CCREF first:');
    const noteBox = tree.root.findByProps({
      id: `note-${conflictInbox.callbacks[0]!.recipientId}`,
    });
    await act(async () => {
      noteBox.props.onChange({ target: { value: 'Keep split shipments separate from retries.' } });
    });
    const adaptBtn = findButton('Save Adapt & prepare contrast pair');
    expect(adaptBtn).toBeDefined();
    expect(adaptBtn!.props.disabled).not.toBe(true);

    // P0-2: Clicking Adapt sends shareBack: false (draft team-only); if proposeContrastPair fails,
    // show ONE accurate error (no success banner) and retry ONLY proposeContrastPair without re-calling respondToCallback!
    let proposeAttempts = 0;
    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getCallbackInbox') return conflictInbox;
      if (name === 'respondToCallback') {
        return {
          recipientId: conflictInbox.callbacks[0]!.recipientId,
          response: 'adapt',
          sharedBackAt: null,
        };
      }
      if (name === 'proposeContrastPair') {
        proposeAttempts += 1;
        if (proposeAttempts === 1) throw new Error('temporary failure');
        return { id: '01PAIRNEW00000000000000001', status: 'proposed' };
      }
      return [];
    });

    await click('Save Adapt & prepare contrast pair');
    expect(bridge.invoke).toHaveBeenCalledWith('respondToCallback', {
      recipientId: conflictInbox.callbacks[0]!.recipientId,
      response: 'adapt',
      responseText: 'Keep split shipments separate from retries.',
      shareBack: false,
    });
    const afterFailText = text(tree.root);
    expect(afterFailText).toContain('Adapt draft saved privately for your team, but preparing the contrast pair failed');
    expect(afterFailText).not.toContain('prepared a draft contrast pair. Review and approve');

    // Retry ONLY the unfinished proposeContrastPair step (respondToCallback stays at 1 call)
    await click('Retry preparing contrast pair');
    const respondCalls = bridge.invoke.mock.calls.filter((c) => c[0] === 'respondToCallback');
    const proposeCalls = bridge.invoke.mock.calls.filter((c) => c[0] === 'proposeContrastPair');
    expect(respondCalls).toHaveLength(1);
    expect(proposeCalls).toHaveLength(2);
    expect(text(tree.root)).toContain('Nothing has been shared with the source team yet.');

    // Switching projectId clears unsent edits so they never leak across projects
    await act(async () => {
      (tree as unknown as { update: (el: React.ReactElement) => void }).update(
        <CallbacksView projectId="OTHER" />,
      );
    });
    expect(text(tree.root)).not.toContain('Keep split shipments separate from retries.');
  });

  it('Pre-freeze #1: CallbacksView clears prefilled duplicate Adapt note from shareable rationale, blocks duplicate approval when unchecked, and supports both private and opt-in sharing', async () => {
    const privateNote = 'INTERNAL-TEAM-ONLY-8842: keep split refunds on separate invoices.';
    const pairId = '01PAIR_DUP_GUARD0000000001';
    const dupInbox = structuredClone(inbox);
    const cb0 = dupInbox.callbacks[0]!;
    cb0.response = 'adapt';
    cb0.responseText = privateNote;
    cb0.sharedBackAt = null;
    cb0.contrastPair = {
      id: pairId,
      recipientId: cb0.recipientId!,
      callbackId: cb0.id,
      examples: [
        {
          label: 'Editable template — Bad case to block (edit before approving)',
          sequence: ['X', 'X'],
          expected: ['X'],
        },
        {
          label: 'Editable template — Valid exception to keep (edit before approving)',
          sequence: ['X', 'Y'],
          expected: ['X', 'Y'],
        },
      ],
      // Simulates a legacy proposed draft whose rationale duplicated the private Adapt note
      rationaleShared: privateNote,
      receiverEvidence: [],
      status: 'proposed',
      targetIssueId: '10101',
      receiverApprovedBy: null,
      sourceAcceptedBy: null,
      isTemplate: true,
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    };

    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getCallbackInbox') return dupInbox;
      if (name === 'approveContrastPair') {
        return { pairId, status: 'receiver_approved', sharedAdaptNote: false };
      }
      return [];
    });

    await mount(<CallbacksView projectId="CCREF" />);

    const rationaleInput = tree.root.findByProps({ id: `cp-rationale-${pairId}` });
    // Legacy duplicate default is cleared on open; Approve button disabled until reviewer writes a shareable rationale
    expect((rationaleInput.props as Record<string, unknown>)['value']).toBe('');
    expect(findButton('Approve de-identified pair')?.props.disabled).toBe(true);

    // Pasting the private Adapt note while "Also share our Adapt summary note" is unchecked stays blocked with an alert
    await act(async () => {
      rationaleInput.props.onChange({ target: { value: privateNote } });
    });
    expect(findButton('Approve de-identified pair')?.props.disabled).toBe(true);
    expect(text(tree.root)).toContain(
      'matches your private Adapt note while note sharing is unchecked',
    );

    // Entering a separate de-identified rationale enables approval with shareAdaptNote: false
    await act(async () => {
      rationaleInput.props.onChange({
        target: { value: 'Block repeated token X while permitting distinct X and Y.' },
      });
    });
    expect(findButton('Approve de-identified pair')?.props.disabled).toBe(false);
    await click('Approve de-identified pair');
    expect(bridge.invoke).toHaveBeenCalledWith(
      'approveContrastPair',
      expect.objectContaining({
        pairId,
        rationaleShared: 'Block repeated token X while permitting distinct X and Y.',
        shareAdaptNote: false,
      }),
    );

    // Opting into sharing the Adapt summary note explicitly previews it and sends shareAdaptNote: true
    const shareCheckbox = tree.root
      .findAllByType('input')
      .find((el) => (el.props as Record<string, unknown>)['type'] === 'checkbox')!;
    await act(async () => {
      shareCheckbox.props.onChange({ target: { checked: true } });
    });
    expect(text(tree.root)).toContain('Included Adapt summary note:');
    await click('Approve de-identified pair');
    expect(bridge.invoke).toHaveBeenCalledWith(
      'approveContrastPair',
      expect.objectContaining({
        pairId,
        rationaleShared: 'Block repeated token X while permitting distinct X and Y.',
        shareAdaptNote: true,
      }),
    );
  });

  it('P1.4 & P1.7: distinguishes empty window with Check last 180 days, supports Check project setup focus jump, and allows explicit Skip prediction in Blind mode', async () => {
    const emptyWindowMap: MapModel = {
      ...map,
      windowDays: 30,
      totals: {
        ...map.totals,
        recordedCloseCalls: 0,
        escapes: 0,
        openHoles: 0,
      },
      protectionLostCards: [],
      cells: [],
      lanes: [],
      hasDemoData: false,
    };
    bridge.invoke.mockImplementation(async (name: string) => {
      if (name === 'getDefenseMap') return emptyWindowMap;
      if (name === 'getReadinessStatus') return { hasDemoData: false, hasRealRecords: false, capabilities: [] };
      if (name === 'getPrivacyInspection') {
        return {
          viewerInTeam: true,
          accessibleSourcesCount: 0,
          restrictedSourcesCount: 0,
          deidentifiedLessonsCount: 0,
          viewerAccessSummary: 'Authorized viewer',
          rows: [],
        };
      }
      return [];
    });

    await mount();
    expect(text(tree.root)).toContain('Check last 180 days');
    await click('Check project setup');
    expect(text(tree.root)).toContain('Project setup & integration readiness');

    // Blind challenge explicit Skip prediction & diagnose path + P1 reveal heading flip, plain wording, and next-case reset
    await click('Protection gaps & exercise');
    await click('Blind challenge mode');
    expect(text(tree.root)).toContain('Observed signals (hidden change sealed)');
    expect(text(tree.root)).toContain('Built-in model · source sealed');
    expect(text(tree.root)).not.toContain('harmless control');
    expect(text(tree.root)).not.toContain('Bug caught (FAIL)');
    expect(text(tree.root)).not.toContain('Valid case protected (FAIL)');
    await click('Skip prediction & diagnose');
    expect(text(tree.root)).toContain('Skipped prediction');
    expect(text(tree.root)).toContain('Evidence diagnosis:');
    await click('Reveal hidden change');
    expect(text(tree.root)).toContain('Observed signals (hidden change revealed below)');
    expect(text(tree.root)).not.toContain('Observed signals (hidden change sealed)');
    expect(text(tree.root)).toContain('Revealed hidden change:');
    expect(text(tree.root)).toContain('Built-in model (harmless control)');
    await click('Start next blind case');
    expect(text(tree.root)).toContain('Observed signals (hidden change sealed)');
    expect(text(tree.root)).not.toContain('Revealed hidden change:');
  });

  it('P0-1 UI: never renders green Protected or Create repair issue for queued or direct-only runs, and never renders $60/duplicate-charge for Inventory retry idempotency', async () => {
    const baseNonDemoHole: HoleDetail = {
      ...structuredClone(hole),
      isDemo: false,
      artifactRef: null,
      safeguards: [
        {
          ...structuredClone(hole.safeguards[0]!),
          status: 'unverified',
          reason: null,
        },
      ],
    };

    // 1. Queued normal replay -> Pending replay (NOT green Protected, NO Create repair issue)
    const queuedInv: ProtectionLossInvestigation = {
      holeId: baseNonDemoHole.id,
      areaName: 'billing-service',
      faultVectorName: 'Retry idempotency',
      challengeRevision: 1,
      headline: 'Normal-build replay is pending evaluation.',
      narrative: 'A replay is queued and has not finished yet.',
      mechanism: 'none',
      revisions: [
        {
          id: 'run-queued-1',
          commitSha: 'q111111',
          recordedAt: '2026-12-15T10:00:00.000Z',
          createdAt: '2026-12-15T10:00:00.000Z',
          normalBuildPassed: null,
          challengeResult: 'unevaluated',
          path: 'normal',
          testsSelected: [],
          expectedTests: ['tests::test_a'],
          originalOutcome: 'unchecked',
          overcorrectionOutcome: 'unchecked',
          correctedOutcome: 'unchecked',
          explanation: 'Replay queued; waiting for normal-build results.',
          provenance: 'ci_confirmed',
        },
      ],
      transitions: [],
      hasMultipleTransitions: false,
      repairArtifactRef: null,
      isDemo: false,
    };

    await mount(
      <ProtectionLossInvestigationView hole={baseNonDemoHole} investigation={queuedInv} />,
    );
    expect(text(tree.root)).toContain('Pending replay');
    expect(text(tree.root)).not.toContain('Protected ·');
    expect(findButton('Create repair issue')).toBeUndefined();

    // 2. Direct-only pass -> Diagnostic only (NOT green Protected, NO Create repair issue)
    const directOnlyInv: ProtectionLossInvestigation = {
      ...queuedInv,
      headline: 'No normal-build replay history recorded yet.',
      revisions: [
        {
          id: 'run-direct-1',
          commitSha: 'd222222',
          recordedAt: '2026-12-15T10:05:00.000Z',
          createdAt: '2026-12-15T10:05:00.000Z',
          normalBuildPassed: null,
          challengeResult: 'pass',
          path: 'direct',
          testsSelected: ['tests::test_a', 'tests::test_b', 'tests::test_c'],
          expectedTests: ['tests::test_a', 'tests::test_b', 'tests::test_c'],
          originalOutcome: 'fail',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          explanation: 'Direct file run rejected both defective variants.',
          provenance: 'ci_confirmed',
        },
      ],
    };
    await mount(
      <ProtectionLossInvestigationView hole={baseNonDemoHole} investigation={directOnlyInv} />,
    );
    expect(text(tree.root)).toContain('Diagnostic only');
    expect(text(tree.root)).toContain('Direct pass (diagnostic)');
    expect(findButton('Create repair issue')).toBeUndefined();

    // 3. Inventory with real miss & fault vector "Retry idempotency" -> neutral language, NO duplicate charge, NO $60 ledger, NO "4 of 4 passed" fabricated from replay testsSelected
    const invHole: HoleDetail = {
      ...baseNonDemoHole,
      areaName: 'inventory-service',
      faultVectorName: 'Retry idempotency',
      consequence: 'Retried stock reservation deducted units twice on timeout.',
      safeguards: [
        {
          ...baseNonDemoHole.safeguards[0]!,
          status: 'protection_lost',
          reason: 'Weakened assertion only checked final stock sum.',
        },
      ],
    };
    const invLoss: ProtectionLossInvestigation = {
      holeId: invHole.id,
      areaName: 'inventory-service',
      faultVectorName: 'Retry idempotency',
      challengeRevision: invHole.challenge?.revision ?? 1,
      headline: 'Protection disappeared in a normal-build replay (assertion weakened).',
      narrative: 'All expected tests ran but stopped catching the defect.',
      mechanism: 'assertion_weakened',
      revisions: [
        {
          id: 'inv-pass-1',
          commitSha: 'i111111',
          recordedAt: '2026-12-14T10:00:00.000Z',
          normalBuildPassed: true,
          ordinaryTotalCases: null,
          challengeResult: 'pass',
          path: 'normal',
          testsSelected: ['t1', 't2', 't3', 't4'],
          expectedTests: ['t1', 't2', 't3', 't4'],
          originalOutcome: 'fail',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          explanation: 'Baseline passed.',
          provenance: 'ci_confirmed',
        },
        {
          id: 'inv-miss-2',
          commitSha: 'i222222',
          recordedAt: '2026-12-15T10:00:00.000Z',
          normalBuildPassed: true,
          ordinaryTotalCases: null,
          challengeResult: 'miss',
          path: 'normal',
          testsSelected: ['t1', 't2', 't3', 't4'],
          expectedTests: ['t1', 't2', 't3', 't4'],
          originalOutcome: 'pass',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          explanation: 'Weakened assertion missed duplicate stock deduction.',
          provenance: 'ci_confirmed',
        },
      ],
      transitions: [
        {
          kind: 'lost',
          fromCommit: 'i111111',
          toCommit: 'i222222',
          exactTransition: true,
          unevaluatedGapCount: 0,
          mechanism: 'assertion_weakened',
          summary: 'Protection disappeared at i222222 while every normal test still ran and passed.',
        },
      ],
      hasMultipleTransitions: false,
      repairArtifactRef: null,
      isDemo: false,
    };
    await mount(<ProtectionLossInvestigationView hole={invHole} investigation={invLoss} />);
    const invText = text(tree.root);
    expect(invText).toContain('Protection lost · The defect slipped past passing tests');
    expect(invText).not.toContain('duplicate charge');
    expect(invText).not.toContain('$60');
    expect(invText).not.toContain('A + A');
    expect(invText).not.toContain('4 of 4 passed');
    expect(findButton('Create repair issue')).toBeDefined();

    // Pre-freeze #2 UI: Compare runs shows N of N passed ONLY with complete all-pass evidence,
    // never for STOPPED, skipped-only, or success-flag-plus-total without confirmed pass count
    const skippedAndStoppedInv: ProtectionLossInvestigation = {
      ...invLoss,
      revisions: [
        {
          ...invLoss.revisions[0]!,
          id: 'rev-stopped',
          commitSha: 's111111',
          normalBuildPassed: null,
          ordinaryBuildState: 'STOPPED',
          ordinaryTotalCases: 1,
          ordinaryPassedCases: 1,
          ordinarySkippedCases: 0,
          challengeResult: 'pass',
        },
        {
          ...invLoss.revisions[1]!,
          id: 'rev-skipped',
          commitSha: 's222222',
          normalBuildPassed: true,
          ordinaryBuildState: 'SUCCESSFUL',
          ordinaryTotalCases: 1,
          ordinaryPassedCases: 0,
          ordinarySkippedCases: 1,
          challengeResult: 'miss',
        },
      ],
    };
    await mount(<ProtectionLossInvestigationView hole={invHole} investigation={skippedAndStoppedInv} />);
    const ssText = text(tree.root);
    expect(ssText).toContain('Stopped');
    expect(ssText).toContain('Pipeline succeeded (1 skipped, 0 confirmed passes)');
    expect(ssText).not.toContain('1 of 1 passed');

    // Success flag + totalCases WITHOUT ordinaryPassedCases must NOT claim "1 of 1 passed"
    const flagOnlyInv: ProtectionLossInvestigation = {
      ...invLoss,
      revisions: [
        {
          ...invLoss.revisions[0]!,
          id: 'rev-flag-only',
          commitSha: 'f111111',
          normalBuildPassed: true,
          ordinaryBuildState: 'SUCCESSFUL',
          ordinaryTotalCases: 1,
          ordinaryPassedCases: null,
          ordinarySkippedCases: null,
          challengeResult: 'pass',
        },
        {
          ...invLoss.revisions[1]!,
          id: 'rev-verified-1of1',
          commitSha: 'f222222',
          normalBuildPassed: true,
          ordinaryBuildState: 'SUCCESSFUL',
          ordinaryTotalCases: 1,
          ordinaryPassedCases: 1,
          ordinarySkippedCases: 0,
          challengeResult: 'miss',
        },
      ],
    };
    await mount(<ProtectionLossInvestigationView hole={invHole} investigation={flagOnlyInv} />);
    const flagText = text(tree.root);
    expect(flagText).toContain('Pipeline succeeded');
    expect(flagText).toContain('1 of 1 passed');
    expect(flagText).not.toContain('Both builds passed all 1 tests');
  });
});
