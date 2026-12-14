import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAULT_VECTORS,
  DEFAULT_LAYERS,
  MapModelSchema,
  type FaultVectorConfig,
  type LayerConfig,
} from '@close-call/contracts';
import {
  aggregateDefenseMap,
  computeExcludePersonExposure,
  deriveHoleLabels,
  isReportIncomplete,
  transitionSafeguardStatus,
  validateEvidenceEntry,
  type AggregateCloseCallInput,
  type SafeguardStatusState,
} from './index.js';

const LAYERS: LayerConfig[] = DEFAULT_LAYERS.map((l, idx) => ({
  id: `01L${String(idx + 1).padStart(23, '0')}`,
  projectId: '',
  keyName: l.keyName,
  name: l.name,
  ordinal: l.ordinal,
  kind: l.kind,
  active: true,
}));

const VECTORS: FaultVectorConfig[] = DEFAULT_FAULT_VECTORS.map((v, idx) => ({
  id: `01V${String(idx + 1).padStart(23, '0')}`,
  projectId: '',
  keyName: v.keyName,
  name: v.name,
  ordinal: v.ordinal,
  active: true,
}));

const L_TESTS = LAYERS.find((l) => l.keyName === 'tests')!.id;
const L_CI = LAYERS.find((l) => l.keyName === 'ci')!.id;
const L_AI = LAYERS.find((l) => l.keyName === 'ai_review')!.id;
const L_HUMAN = LAYERS.find((l) => l.keyName === 'human_review')!.id;
const L_STAGING = LAYERS.find((l) => l.keyName === 'staging')!.id;
const V_RETRY = VECTORS.find((v) => v.keyName === 'retry_idempotency')!.id;
const V_LOCK = VECTORS.find((v) => v.keyName === 'concurrency_locking')!.id;

function makeRetryCloseCall(
  id: string,
  catcherKey: string,
  saveLayerId = L_HUMAN,
  agentAuthored = true,
): AggregateCloseCallInput {
  return {
    id,
    areaId: '01AREA1',
    faultVectorId: V_RETRY,
    impactClass: 'money',
    saveLayerId,
    path: [
      { layerId: L_TESTS, outcome: 'passed' },
      { layerId: L_CI, outcome: 'passed' },
      { layerId: L_AI, outcome: 'passed' },
      { layerId: saveLayerId, outcome: 'stopped' },
    ],
    agentAuthored,
    aiReviewPassed: true,
    catcherKey,
    catcherName: catcherKey === 'acc_priya' ? 'Priya' : 'Bob',
    catcherHidden: false,
    confidential: false,
    isDemo: false,
    demoCatcherName: null,
  };
}

describe('M2 defense map aggregation', () => {
  it('handles hatching below minCellCount=3, not_enough_data below minMapCount=5, concentration flag, AI blind spots, and escapes', () => {
    // 2 close calls (< 5 -> not_enough_data)
    const smallMap = aggregateDefenseMap({
      projectId: 'BILL',
      areaId: null,
      areaName: null,
      windowDays: 90,
      minCellCount: 3,
      minMapCount: 5,
      concentrationThreshold: 0.5,
      layers: LAYERS,
      faultVectors: VECTORS,
      closeCalls: [
        makeRetryCloseCall('01CC1', 'acc_priya'),
        makeRetryCloseCall('01CC2', 'acc_priya'),
      ],
      escapes: [],
      holes: [],
      protectionLostCards: [],
      restrictedCount: 0,
      viewerInTeam: true,
    });
    expect(MapModelSchema.safeParse(smallMap).success).toBe(true);
    expect(smallMap.notices).toContain('not_enough_data');
    expect(smallMap.notices).toContain('recorded_only');
    expect(smallMap.lanes.find((lane) => lane.faultVectorId === V_RETRY)?.summaryText).toContain('Only human review');
    const retryTestsCell = smallMap.cells.find(
      (c) => c.layerId === L_TESTS && c.faultVectorId === V_RETRY,
    )!;
    expect(retryTestsCell.reached).toBe(2);
    expect(retryTestsCell.sized).toBe(false); // < 3 -> hatched ("too few to size")
    expect(retryTestsCell.holeShare).toBeNull();

    // 6 close calls (>= 5) + 1 escape -> sized cells, concentration flagged, AI blind spots counted
    const fullMap = aggregateDefenseMap({
      projectId: 'BILL',
      areaId: null,
      areaName: null,
      windowDays: 90,
      minCellCount: 3,
      minMapCount: 5,
      concentrationThreshold: 0.5,
      layers: LAYERS,
      faultVectors: VECTORS,
      closeCalls: [
        makeRetryCloseCall('01CC1', 'acc_priya', L_HUMAN, true),
        makeRetryCloseCall('01CC2', 'acc_priya', L_HUMAN, true),
        makeRetryCloseCall('01CC3', 'acc_priya', L_HUMAN, true),
        makeRetryCloseCall('01CC4', 'acc_priya', L_HUMAN, true),
        makeRetryCloseCall('01CC5', 'acc_bob', L_HUMAN, false),
        makeRetryCloseCall('01CC6', 'acc_priya', L_HUMAN, true),
      ],
      escapes: [
        { id: '01ESC1', areaId: '01AREA1', faultVectorId: V_RETRY, hasForeshadowing: true, isDemo: false },
      ],
      holes: [],
      protectionLostCards: [],
      restrictedCount: 1,
      viewerInTeam: false, // Outsider must see "one person", never "Priya"
    });
    expect(fullMap.notices).not.toContain('not_enough_data');
    expect(fullMap.totals.aiBlindSpots).toBe(5);
    expect(fullMap.totals.escapes).toBe(1);
    const retryLane = fullMap.lanes.find((lane) => lane.faultVectorId === V_RETRY)!;
    expect(retryLane.summaryText).toContain('6 recorded close calls, 1 escape');
    expect(retryLane.summaryText).not.toContain('Only human review');
    expect(fullMap.totals.incidentsWithForeshadowing).toBe(1);
    expect(fullMap.totals.catchConcentration?.flagged).toBe(true);
    expect(fullMap.totals.catchConcentration?.topCatcherDisplay).toBe('one person');
    expect(fullMap.catchersForExcludeView).toEqual([]);

    const sizedTestsCell = fullMap.cells.find(
      (c) => c.layerId === L_TESTS && c.faultVectorId === V_RETRY,
    )!;
    expect(sizedTestsCell.sized).toBe(true);
    expect(sizedTestsCell.passed).toBe(7); // 6 close calls + 1 escape passing all layers
    expect(sizedTestsCell.holeShare).toBe(1);
  });

  it('computes team-only Exclude this person view without simulating escapes', () => {
    const closeCalls: AggregateCloseCallInput[] = [
      // Retry: Priya caught 2 in human_review, nobody caught any in a later layer -> 2 exposed
      makeRetryCloseCall('01CC1', 'acc_priya', L_HUMAN),
      makeRetryCloseCall('01CC2', 'acc_priya', L_HUMAN),
      // Concurrency: Priya caught 1 in human_review, Bob caught 1 in staging (later layer) -> 0 exposed
      {
        ...makeRetryCloseCall('01CC3', 'acc_priya', L_HUMAN),
        faultVectorId: V_LOCK,
      },
      {
        ...makeRetryCloseCall('01CC4', 'acc_bob', L_STAGING),
        faultVectorId: V_LOCK,
      },
    ];

    const res = computeExcludePersonExposure({
      catcherKey: 'acc_priya',
      catcherDisplay: 'Priya',
      layers: LAYERS,
      faultVectors: VECTORS,
      closeCalls,
    });

    expect(res.totalSavesByCatcher).toBe(3);
    const retryRow = res.byFaultVector.find((r) => r.faultVectorId === V_RETRY);
    const lockRow = res.byFaultVector.find((r) => r.faultVectorId === V_LOCK);
    expect(retryRow?.noOtherRecordedDefenseAfter).toBe(2);
    expect(lockRow?.noOtherRecordedDefenseAfter).toBe(0);
  });
});

describe('M2 evidence labels and protection status state machine', () => {
  it('enforces traceable Observed credit and human confirmation on attested drills', () => {
    expect(
      validateEvidenceEntry({
        label: 'demonstrated',
        provenance: 'attested',
        safeguardId: '01SG1',
        ref: 'drill-1',
        humanConfirmed: false,
      }).valid,
    ).toBe(false);

    expect(
      validateEvidenceEntry({
        label: 'observed',
        provenance: 'reviewer_citation',
        safeguardId: '01SG1',
        ref: 'no tag here',
      }).valid,
    ).toBe(false);

    expect(
      validateEvidenceEntry({
        label: 'observed',
        provenance: 'reviewer_citation',
        safeguardId: '01SG1',
        ref: 'Flagged under [CC-R12]',
      }).valid,
    ).toBe(true);

    const labels = deriveHoleLabels([
      {
        id: 'e1',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'patched',
        provenance: 'ci_confirmed',
        ref: 'pipe-1',
        recordedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'e2',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'demonstrated',
        provenance: 'ci_confirmed',
        ref: 'replay-1',
        recordedAt: '2026-12-02T00:00:00.000Z',
      },
      {
        id: 'e3',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'observed',
        provenance: 'test_failure',
        ref: 'pr-99',
        recordedAt: '2026-12-03T00:00:00.000Z',
      },
    ]);
    expect(labels.activeLabels).toEqual(['patched', 'demonstrated', 'observed']);
    expect(labels.patchedAt).toBe('2026-12-01T00:00:00.000Z');
  });

  it('handles every status transition, incomplete-report guard, loss clearing, and history preservation', () => {
    let state: SafeguardStatusState = {
      status: 'unverified',
      reason: null,
      lastPassAt: null,
      firstMissAt: null,
      lastCheckedAt: null,
      previousTotalCases: null,
    };

    // 1. Complete report with test passing -> protected + earns Patched ci_confirmed
    const t1 = transitionSafeguardStatus(state, {
      type: 'test_report',
      checkedAt: '2026-12-01T10:00:00.000Z',
      totalCases: 20,
      previousTotalCases: null,
      present: true,
      passed: true,
      hasActiveChallenge: true,
    });
    expect(t1.next.status).toBe('protected');
    expect(t1.earnsPatchedCiConfirmed).toBe(true);
    state = t1.next;

    // 2. Incomplete report (>50% drop) -> inconclusive, NEVER protection_lost
    expect(isReportIncomplete(5, 20)).toBe(true);
    expect(isReportIncomplete(0, 20)).toBe(true);
    const t2 = transitionSafeguardStatus(state, {
      type: 'test_report',
      checkedAt: '2026-12-02T10:00:00.000Z',
      totalCases: 5,
      previousTotalCases: 20,
      present: false,
      passed: false,
      hasActiveChallenge: true,
    });
    expect(t2.next.status).toBe('inconclusive');
    expect(t2.next.reason).toBe('test report incomplete');
    expect(t2.next.lastPassAt).toBe('2026-12-01T10:00:00.000Z'); // History preserved

    // 3. Complete report where test disappeared -> protection_lost
    const t3 = transitionSafeguardStatus(state, {
      type: 'test_report',
      checkedAt: '2026-12-03T10:00:00.000Z',
      totalCases: 17,
      previousTotalCases: 20,
      present: false,
      passed: false,
      hasActiveChallenge: true,
    });
    expect(t3.next.status).toBe('protection_lost');
    expect(t3.next.reason).toBe('tests not selected in the normal build');
    expect(t3.next.firstMissAt).toBe('2026-12-03T10:00:00.000Z');
    state = t3.next;

    // 4. Test reappears in report when challenge exists -> loss stays visible until a replay passes
    const t4 = transitionSafeguardStatus(state, {
      type: 'test_report',
      checkedAt: '2026-12-04T10:00:00.000Z',
      totalCases: 20,
      previousTotalCases: 17,
      present: true,
      passed: true,
      hasActiveChallenge: true,
    });
    expect(t4.next.status).toBe('protection_lost');
    state = t4.next;
    const again = transitionSafeguardStatus(state, {
      type: 'test_report',
      checkedAt: '2026-12-04T10:02:00.000Z',
      totalCases: 20,
      previousTotalCases: 20,
      present: true,
      passed: true,
      hasActiveChallenge: true,
    });
    expect(again.next.status).toBe('protection_lost');
    expect(again.changed).toBe(false);
    expect(again.next.firstMissAt).toBe(t3.next.firstMissAt);
    expect(again.earnsDemonstratedCiConfirmed).toBe(false);

    // 5. Normal-path replay passes -> clears to protected, earns Demonstrated (never Observed)
    const t5 = transitionSafeguardStatus(state, {
      type: 'replay',
      checkedAt: '2026-12-04T10:05:00.000Z',
      normalOutcome: 'pass',
    });
    expect(t5.next.status).toBe('protected');
    expect(t5.next.firstMissAt).toBeNull();
    expect(t5.earnsDemonstratedCiConfirmed).toBe(true);

    // 6. Replay miss on both normal & direct -> "the test no longer catches it"
    const t6 = transitionSafeguardStatus(t5.next, {
      type: 'replay',
      checkedAt: '2026-12-05T10:00:00.000Z',
      normalOutcome: 'miss',
      directOutcome: 'miss',
    });
    expect(t6.next.status).toBe('protection_lost');
    expect(t6.next.reason).toBe('the test no longer catches it');
  });
});
