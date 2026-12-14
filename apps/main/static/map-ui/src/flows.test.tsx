import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallbackInboxResponse, HoleDetail, MapModel } from '@close-call/contracts';
import { App } from './App.js';
import { CallbacksView } from './components/CallbacksView.js';

const bridge = vi.hoisted(() => ({
  invoke: vi.fn(),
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
    expect(text(tree.root)).toContain('Sample exercise');
  });

  it('keeps keyboard and table labels equivalent, ignoring out-of-order cell results', async () => {
    await mount();
    const cells = tree.root.findAllByType('g').filter((node) => node.props['aria-label']);
    const label = cells[0]!.props['aria-label'];
    expect(label).toContain('4 passed, 0 stopped, 4 reached, protection lost');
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
    await click('Holes & exercise');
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
      .mockResolvedValueOnce({ runs: [moved, run('direct', 'xyz', true)] });
    await click('Compare runs');
    expect(text(tree.root)).not.toContain('on the same commit');
    await click('Back to defense map');
    bridge.invoke
      .mockResolvedValueOnce(hole)
      .mockResolvedValueOnce({
        runs: [moved, run('direct', 'abc', true), run('restored', 'xyz', true)],
      });
    await click('Compare runs');
    expect(text(tree.root)).toContain('on the same commit caught it');
    expect(text(tree.root)).toContain('sample map stays at the earlier miss');
    expect(text(tree.root)).toContain('After move · normal');
    expect(text(tree.root)).toContain('After repair · normal');
    expect(tree.root.findAllByType('summary').map(text)).toContain('1 test');
  });

  it('keeps hole evidence when optional replay history fails and distinguishes all three actions', async () => {
    await mount();
    bridge.invoke.mockResolvedValueOnce(hole).mockRejectedValueOnce(new Error('private detail'));
    await click('Compare runs');
    expect(text(tree.root)).toContain('Could not load replay history');
    expect(text(tree.root)).not.toContain('private detail');
    expect(text(tree.root)).toContain(hole.consequence);
    expect(text(tree.root)).toContain(hole.safeguards[0]!.identifier);
    await click('Back to defense map');
    await click('Open repair');
    expect(text(tree.root)).toContain('Sample repair');
    await click('Back to defense map');
    await click('Replay after repair');
    expect(text(tree.root)).toContain('does not run CI');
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
    await click('Holes & exercise');
    // Payments default: run search to see weak assertions fooled by A -> A -> B
    expect(text(tree.root)).toContain('Can you fool a passing test?');
    await click('Find a counterexample');
    expect(text(tree.root)).toContain('A → A → B');

    // Guided button: add missing assertions -> catches defect
    await click('Add missing assertions & rerun');
    expect(text(tree.root)).toContain('Selected assertions caught the defect');

    // Switch to Inventory and Scheduling domains
    await click('Inventory');
    expect(text(tree.root)).toContain('Repeated stock reservation');
    await click('Scheduling');
    expect(text(tree.root)).toContain('Recurring appointment across DST');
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
    await click('Compare before vs after');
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
    await click('Dependencies & drift');
    expect(text(tree.root)).toContain('BILL-77');
    expect(text(tree.root)).toContain('Cross-team executable verification matrix');
    expect(text(tree.root)).toContain('Split shipment policy changed.');

    await click('Editorial / spelling only (keep evidence)');
    expect(bridge.invoke).toHaveBeenCalledWith('reviewDecisionDrift', {
      driftId: 'DR1',
      action: 'confirm_editorial',
    });

    await click('Quick start & privacy');
    expect(text(tree.root)).toContain('Live integration readiness');
    expect(text(tree.root)).toContain('What Close Call knows');
    expect(text(tree.root)).toContain('Source code and diffs');
  });

  it('runs Blind challenge mode with ephemeral prediction, evidence-only diagnosis, accessible reveal, randomizer, and reset (zero backend writes)', async () => {
    await mount();
    bridge.invoke.mockClear();
    await click('Holes & exercise');
    await click('Blind challenge mode');

    // Choose Blind Case #3 (weakened assertion) — before reveal, hidden change title must NOT appear
    const caseSelect = tree.root.findByProps({ id: 'cc-blind-case' });
    await act(async () => {
      caseSelect.props.onChange({ target: { value: 'blind-03' } });
    });
    expect(text(tree.root)).toContain('Observed build & replay signals');
    expect(text(tree.root)).not.toContain('Operation-level assertion weakened to check $60 total only');

    // Make ephemeral prediction
    const predSelect = tree.root.findByProps({ id: 'cc-blind-prediction' });
    await act(async () => {
      predSelect.props.onChange({ target: { value: 'assertion_weakened' } });
    });

    // Run evidence-only diagnosis
    await click('Diagnose from evidence');
    expect(text(tree.root)).toContain('Assertion weakened');
    expect(text(tree.root)).toContain('Matches your prediction');

    // Reveal hidden change
    await click('Reveal hidden change');
    expect(text(tree.root)).toContain('Operation-level assertion weakened to check $60 total only');

    // Reset clears diagnosis & reveal without calling backend
    await click('Reset round');
    expect(text(tree.root)).not.toContain('Matches your prediction');
    await click('Random blind case');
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
    expect(text(tree.root)).toContain('What happened to the lessons we learned?');
    expect(text(tree.root)).toContain('distinct confirmed close calls');
    expect(text(tree.root)).toContain('Recurring patterns dependent on human intervention');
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
    // All 3 onboarding choices appear on an empty project
    expect(text(tree.root)).toContain('Try a challenge');
    expect(text(tree.root)).toContain('Explore a complete example');
    expect(text(tree.root)).toContain('Connect your organization');

    // Clear initial getDefenseMap call; everything from here until exit MUST make ZERO backend calls!
    bridge.invoke.mockClear();
    bridge.realtime.subscribeGlobal.mockClear();

    await click('Explore a complete example');
    expect(text(tree.root)).toContain('Read-only example workspace');
    expect(text(tree.root)).toContain('EXAMPLE-BILL');
    expect(text(tree.root)).toContain('Exit example workspace');

    // Defense Map -> Table -> Protection effectiveness -> Compare runs (5-stage replay + Claim Card + Loss investigation)
    await click('Table view');
    expect(text(tree.root)).toContain('Retry idempotency');
    await click('Protection effectiveness');
    expect(text(tree.root)).toContain('What happened to the lessons we learned?');
    expect(text(tree.root)).toContain('inventory-service');

    await click('Compare runs');
    expect(text(tree.root)).toContain('Current state: lost');
    expect(text(tree.root)).toContain('Behavioral rule');
    expect(text(tree.root)).toContain('Weakened assertion');
    expect(text(tree.root)).toContain('After repair');
    expect(text(tree.root)).toContain('Read-only example: Recording owner confirmations');

    // Callbacks (Refunds exception & contrast pair, zero mutation buttons)
    await click('Callbacks');
    expect(text(tree.root)).toContain('Partial Capture & Split Settlement');
    expect(text(tree.root)).toContain('conflicts');
    expect(text(tree.root)).not.toContain('Assess our exposure');

    // Dependencies & drift (Team verification matrix + Decision drift, zero mutation buttons)
    await click('Dependencies & drift');
    expect(text(tree.root)).toContain('SAMPLE-219');
    expect(text(tree.root)).toContain('Billing (sample)');
    expect(text(tree.root)).toContain('Refunds (sample)');
    expect(text(tree.root)).toContain('Checkout (sample)');
    expect(text(tree.root)).toContain('Confluence decision drift');
    expect(text(tree.root)).not.toContain('Record verification');

    // Quick start & privacy
    await click('Quick start & privacy');
    expect(text(tree.root)).toContain('What Close Call knows');
    expect(text(tree.root)).toContain('Read-only example workspace: viewing isolated sample fixtures only');

    // Zero backend calls & zero realtime subscriptions across the ENTIRE read-only journey!
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(bridge.realtime.subscribeGlobal).not.toHaveBeenCalled();

    // Exit example workspace returns cleanly to the empty live project (no sample counts leaked)
    await click('Exit example workspace');
    expect(text(tree.root)).not.toContain('EXAMPLE-BILL');
    expect(text(tree.root)).toContain('Welcome to Close Call');

    // Rapid re-enter & exit stability check
    bridge.invoke.mockClear();
    await click('Explore a complete example');
    expect(bridge.invoke).not.toHaveBeenCalled();
    expect(text(tree.root)).toContain('Read-only example workspace');
    await click('Exit example workspace');
    expect(text(tree.root)).toContain('Welcome to Close Call');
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
    expect(text(tree.root)).toContain('Read-only example workspace');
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
    const compareText = text(tree.root);
    expect(compareText).toContain('$30 + $30');
    expect(compareText).toContain('without granting Observed credit');
    await click('Callbacks');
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
    await click('Exit example workspace');
    expect(text(tree.root)).not.toContain('EXAMPLE-BILL');
    expect(bridge.invoke).toHaveBeenCalledWith('getDefenseMap', {
      projectId: 'TEST',
      windowDays: 90,
    });

    // Enable live updates (attaches Realtime subscription)
    await click('Follow live updates');
    expect(bridge.realtime.subscribeGlobal).toHaveBeenCalledTimes(1);
    expect(realtimeNotify).toBeTruthy();

    // Switch to Quick start & privacy and enter sample mode -> MUST unsubscribe Realtime immediately
    await click('Quick start & privacy');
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
    await click('Exit example workspace');
    await click('Follow live updates');
    await click('Quick start & privacy');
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
