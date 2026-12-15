import type {
  CallbackInboxResponse,
  CallbackItem,
  ContrastPair,
  CrossTeamVerificationMatrix,
  DecisionDriftEvent,
  DependencyIntelligenceResponse,
  GetCellResponse,
  HoleDetail,
  MapModel,
  PatternTimelineResponse,
  PlaygroundDomain,
  PrivacyInspectionResponse,
  ProtectionEffectivenessResponse,
  ProtectionLossInvestigation,
  ReadinessResponse,
  RecordedRunsResponse,
} from '@close-call/contracts';
import {
  buildProtectionEffectiveness,
  investigateProtectionLoss,
} from '@close-call/core/sample-exercise';

/**
 * Isolated, read-only sample workspace data boundary (Package 8).
 *
 * Strictly static and browser-local: entering the read-only example workspace
 * never calls Forge resolvers, Forge SQL, Gemini API, Forge Realtime, or Bitbucket.
 * Sample records never mix into live project reporting.
 */

export const SAMPLE_WORKSPACE_PROJECT_ID = 'EXAMPLE-BILL';
export const SAMPLE_HOLE_PAYMENT_ID = '01SAMPLEHOLEPAYMENT0000001';
export const SAMPLE_HOLE_INVENTORY_ID = '01SAMPLEHOLEINVENT00000002';
export const SAMPLE_CHALLENGE_ID = '01SAMPLECHALLENGERETRY0001';

const LAYER_TESTS = '01SAMPLELAYERTESTS00000001';
const LAYER_CI = '01SAMPLELAYERCI00000000002';
const LAYER_AI = '01SAMPLELAYERAIREVIEW00003';
const LAYER_HUMAN = '01SAMPLELAYERHUMAN00000004';
const LAYER_USERS = '__users__';

const FV_RETRY = '01SAMPLEFVRETRY00000000001';
const FV_INV = '01SAMPLEFVINVENTORY0000002';

export const SAMPLE_MAP_MODEL: MapModel = {
  projectId: SAMPLE_WORKSPACE_PROJECT_ID,
  areaId: null,
  areaName: 'payment-client',
  windowDays: 90,
  viewerInTeam: false,
  hasDemoData: true,
  restrictedCount: 0,
  notices: [],
  slices: [
    { layerId: LAYER_TESTS, keyName: 'tests', name: 'Tests', kind: 'automated', ordinal: 1, isUsersSlice: false, stoppedCount: 0 },
    { layerId: LAYER_CI, keyName: 'ci', name: 'CI', kind: 'automated', ordinal: 2, isUsersSlice: false, stoppedCount: 0 },
    { layerId: LAYER_AI, keyName: 'ai_review', name: 'AI review', kind: 'ai', ordinal: 3, isUsersSlice: false, stoppedCount: 0 },
    { layerId: LAYER_HUMAN, keyName: 'human_review', name: 'Human review', kind: 'human', ordinal: 4, isUsersSlice: false, stoppedCount: 6 },
    { layerId: LAYER_USERS, keyName: 'users', name: 'Users', kind: 'operational', ordinal: 99, isUsersSlice: true, stoppedCount: 0 },
  ],
  lanes: [
    {
      faultVectorId: FV_RETRY,
      keyName: 'retry_idempotency',
      name: 'Retry idempotency',
      ordinal: 1,
      totalCount: 4,
      escapeCount: 0,
      summaryText: '4 of 4 passed automated tests and were stopped by human review.',
    },
    {
      faultVectorId: FV_INV,
      keyName: 'concurrency_locking',
      name: 'Inventory reservation',
      ordinal: 2,
      totalCount: 2,
      escapeCount: 0,
      summaryText: '2 of 2 stopped by human review; safeguard awaiting verification.',
    },
  ],
  cells: [
    {
      layerId: LAYER_TESTS,
      faultVectorId: FV_RETRY,
      reached: 4,
      passed: 4,
      stopped: 0,
      holeShare: 1,
      sized: true,
      protectionStatus: 'protection_lost',
      openHoleCount: 1,
      patchedCount: 1,
      demonstratedCount: 1,
      observedCount: 0,
      closeCallIds: ['01SAMPLECC0000000000000001'],
    },
    {
      layerId: LAYER_CI,
      faultVectorId: FV_RETRY,
      reached: 4,
      passed: 4,
      stopped: 0,
      holeShare: 1,
      sized: true,
      protectionStatus: 'unverified',
      openHoleCount: 0,
      patchedCount: 0,
      demonstratedCount: 0,
      observedCount: 0,
      closeCallIds: ['01SAMPLECC0000000000000001'],
    },
    {
      layerId: LAYER_AI,
      faultVectorId: FV_RETRY,
      reached: 4,
      passed: 4,
      stopped: 0,
      holeShare: 1,
      sized: true,
      protectionStatus: 'unverified',
      openHoleCount: 0,
      patchedCount: 0,
      demonstratedCount: 0,
      observedCount: 0,
      closeCallIds: ['01SAMPLECC0000000000000001'],
    },
    {
      layerId: LAYER_HUMAN,
      faultVectorId: FV_RETRY,
      reached: 4,
      passed: 0,
      stopped: 4,
      holeShare: 0,
      sized: true,
      protectionStatus: 'protected',
      openHoleCount: 0,
      patchedCount: 0,
      demonstratedCount: 0,
      observedCount: 0,
      closeCallIds: ['01SAMPLECC0000000000000001'],
    },
    {
      layerId: LAYER_TESTS,
      faultVectorId: FV_INV,
      reached: 2,
      passed: 2,
      stopped: 0,
      holeShare: null,
      sized: false,
      protectionStatus: 'unverified',
      openHoleCount: 1,
      patchedCount: 1,
      demonstratedCount: 0,
      observedCount: 0,
      closeCallIds: ['01SAMPLECC0000000000000005'],
    },
    {
      layerId: LAYER_HUMAN,
      faultVectorId: FV_INV,
      reached: 2,
      passed: 0,
      stopped: 2,
      holeShare: null,
      sized: false,
      protectionStatus: 'protected',
      openHoleCount: 0,
      patchedCount: 0,
      demonstratedCount: 0,
      observedCount: 0,
      closeCallIds: ['01SAMPLECC0000000000000005'],
    },
  ],
  beams: [
    { faultVectorId: FV_RETRY, fromLayerId: LAYER_TESTS, toLayerId: LAYER_CI, count: 4, closeCallIds: ['01SAMPLECC0000000000000001'] },
    { faultVectorId: FV_RETRY, fromLayerId: LAYER_CI, toLayerId: LAYER_AI, count: 4, closeCallIds: ['01SAMPLECC0000000000000001'] },
    { faultVectorId: FV_RETRY, fromLayerId: LAYER_AI, toLayerId: LAYER_HUMAN, count: 4, closeCallIds: ['01SAMPLECC0000000000000001'] },
    { faultVectorId: FV_INV, fromLayerId: LAYER_TESTS, toLayerId: LAYER_HUMAN, count: 2, closeCallIds: ['01SAMPLECC0000000000000005'] },
  ],
  totals: {
    recordedCloseCalls: 6,
    escapes: 0,
    savesByKind: { automated: 0, ai: 0, human: 6, operational: 0 },
    openHoles: 2,
    holesByLabel: { patched: 2, demonstrated: 1, observed: 0 },
    aiBlindSpots: 4,
    agentAuthoredCount: 2,
    catchConcentration: null,
    incidentsWithForeshadowing: 0,
  },
  protectionLostCards: [
    {
      safeguardId: '01SAMPLESG0000000000000001',
      holeId: SAMPLE_HOLE_PAYMENT_ID,
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      headline: 'payment-client · Retry idempotency protection lost in the normal build',
      reason:
        'Two builds passed the same four tests, yet the weakened assertion checks only the $60 total — letting duplicate capture A, A ($30 + $30 = $60, dropping shipment B) pass as if it were A, B ($30 + $30 = $60).',
      lastPassAt: '2026-11-12T09:00:00.000Z',
      firstMissAt: '2026-12-08T14:20:00.000Z',
      repairArtifactRef: 'SAMPLE-204',
      selectionDiff: {
        expected: [
          'tests.test_total::test_total_amount',
          'tests.test_operations::test_retry_deduplicates_duplicate_capture',
          'tests.test_operations::test_split_shipment_second_capture_allowed',
          'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
        ],
        selected: [
          'tests.test_total::test_total_amount',
          'tests.test_operations::test_retry_deduplicates_duplicate_capture',
          'tests.test_operations::test_split_shipment_second_capture_allowed',
          'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
        ],
        missing: [],
      },
      isDemo: true,
    },
  ],
  catchersForExcludeView: [],
  traceableCloseCalls: [
    {
      id: '01SAMPLECC0000000000000001',
      consequence: 'Duplicate payment capture on retry A, A, B ($60 total masked dropped shipment B)',
      faultVectorId: FV_RETRY,
      faultVectorName: 'Retry idempotency',
      saveLayerId: LAYER_HUMAN,
      saveLayerName: 'Human review',
      occurredAt: '2026-11-02T10:15:00.000Z',
      isDemo: true,
      path: [
        { layerId: LAYER_TESTS, outcome: 'passed' },
        { layerId: LAYER_CI, outcome: 'passed' },
        { layerId: LAYER_AI, outcome: 'passed' },
        { layerId: LAYER_HUMAN, outcome: 'stopped' },
      ],
    },
    {
      id: '01SAMPLECC0000000000000005',
      consequence: 'Retried inventory reservation deducted stock twice and starved split-warehouse fulfillment',
      faultVectorId: FV_INV,
      faultVectorName: 'Inventory reservation',
      saveLayerId: LAYER_HUMAN,
      saveLayerName: 'Human review',
      occurredAt: '2026-11-26T10:15:00.000Z',
      isDemo: true,
      path: [
        { layerId: LAYER_TESTS, outcome: 'passed' },
        { layerId: LAYER_HUMAN, outcome: 'stopped' },
      ],
    },
  ],
};

export const SAMPLE_PAYMENT_HOLE: HoleDetail = {
  id: SAMPLE_HOLE_PAYMENT_ID,
  closeCallId: '01SAMPLECC0000000000000001',
  consequence:
    'Duplicate payment capture on retry A, A, B: defective ledger records A, A ($60) and drops authorized shipment B ($30).',
  layerId: LAYER_TESTS,
  layerName: 'Tests',
  areaId: '01SAMPLEAREA00000000000001',
  areaName: 'payment-client',
  faultVectorId: FV_RETRY,
  faultVectorName: 'Retry idempotency',
  artifactKind: 'test_work_item',
  artifactRef: 'SAMPLE-204',
  patchedAt: '2026-11-05T10:00:00.000Z',
  demonstratedAt: '2026-11-12T09:00:00.000Z',
  observedAt: null,
  evidence: [
    {
      id: '01SAMPLEEV0000000000000001',
      label: 'patched',
      provenance: 'ci_confirmed',
      ref: 'recorded:before:4/4-tests',
      recordedAt: '2026-11-05T10:00:00.000Z',
    },
    {
      id: '01SAMPLEEV0000000000000002',
      label: 'demonstrated',
      provenance: 'recorded',
      ref: 'recorded:before:three-way-pass',
      recordedAt: '2026-11-12T09:00:00.000Z',
    },
  ],
  safeguards: [
    {
      id: '01SAMPLESG0000000000000001',
      holeId: SAMPLE_HOLE_PAYMENT_ID,
      kind: 'test',
      identifier: 'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
      repoRef: 'sample/close-call-demo',
      status: 'protection_lost',
      reason:
        'Weakened assertion: all four tests ran and passed, yet checking total == $60 let original duplicate capture A, A pass undetected.',
      lastPassAt: '2026-11-12T09:00:00.000Z',
      firstMissAt: '2026-12-08T14:20:00.000Z',
      lastCheckedAt: '2026-12-08T14:20:00.000Z',
      selectionDiff: {
        expected: [
          'tests.test_total::test_total_amount',
          'tests.test_operations::test_retry_deduplicates_duplicate_capture',
          'tests.test_operations::test_split_shipment_second_capture_allowed',
          'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
        ],
        selected: [
          'tests.test_total::test_total_amount',
          'tests.test_operations::test_retry_deduplicates_duplicate_capture',
          'tests.test_operations::test_split_shipment_second_capture_allowed',
          'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
        ],
        missing: [],
      },
    },
  ],
  challenge: {
    id: SAMPLE_CHALLENGE_ID,
    holeId: SAMPLE_HOLE_PAYMENT_ID,
    revision: 1,
    ownerAccountId: 'sample-owner',
    status: 'active',
    examples: [
      { label: 'Retry of A leaves one A', sequence: ['A', 'A'], expected: ['A'] },
      { label: 'Second shipment B succeeds alongside A', sequence: ['A', 'B'], expected: ['A', 'B'] },
      { label: 'Retry A, A, B records A, B (not A, A)', sequence: ['A', 'A', 'B'], expected: ['A', 'B'] },
    ],
    versions: [
      {
        key: 'original',
        expect: 'fail',
        intendedTests: ['tests.test_operations::test_retry_and_second_shipment_ledger_entries'],
      },
      {
        key: 'overcorrection',
        expect: 'fail',
        intendedTests: ['tests.test_operations::test_split_shipment_second_capture_allowed'],
      },
      { key: 'corrected', expect: 'pass', intendedTests: [] },
    ],
    scope: { repoRef: 'sample/close-call-demo', paths: ['ledger.py', 'tests/'] },
    isDemo: true,
    updatedAt: '2026-11-12T09:00:00.000Z',
  },
  pendingDrills: [],
  claimCard: {
    title: 'payment-client · Retry idempotency',
    currentState: 'lost',
    historicalMilestones: [
      {
        label: 'patched',
        recordedAt: '2026-11-05T10:00:00.000Z',
        provenance: 'ci_confirmed',
      },
      {
        label: 'demonstrated',
        recordedAt: '2026-11-12T09:00:00.000Z',
        provenance: 'recorded',
      },
    ],
    behavioralRuleRevision: 1,
    verifiedRepository: 'sample/close-call-demo',
    verificationScope: 'recorded',
    lastVerifiedAt: '2026-12-08T14:20:00.000Z',
    originalDefect: 'survived',
    overcorrection: 'rejected',
    legitimateBehavior: 'preserved',
    evidenceCompleteness: 'complete',
    freshness: 'stale',
    freshnessReason:
      'Normal-build replay on commit d4e5f6a allowed the original duplicate-capture defect to pass despite 4/4 tests passing.',
  },
  isDemo: true,
};

export const SAMPLE_INVENTORY_HOLE: HoleDetail = {
  id: SAMPLE_HOLE_INVENTORY_ID,
  closeCallId: '01SAMPLECC0000000000000005',
  consequence: 'Retried inventory reservation deducted stock twice and starved split-warehouse fulfillment.',
  layerId: LAYER_TESTS,
  layerName: 'Tests',
  areaId: '01SAMPLEAREA00000000000002',
  areaName: 'inventory-service',
  faultVectorId: FV_INV,
  faultVectorName: 'Inventory reservation',
  artifactKind: 'test_work_item',
  artifactRef: 'SAMPLE-310',
  patchedAt: '2026-11-28T09:00:00.000Z',
  demonstratedAt: null,
  observedAt: null,
  evidence: [
    {
      id: '01SAMPLEEV0000000000000009',
      label: 'patched',
      provenance: 'owner_confirmed',
      ref: 'SAMPLE-310',
      recordedAt: '2026-11-28T09:00:00.000Z',
    },
  ],
  safeguards: [
    {
      id: '01SAMPLESG0000000000000002',
      holeId: SAMPLE_HOLE_INVENTORY_ID,
      kind: 'test',
      identifier: 'tests.test_inventory::test_retry_deduplicates_reservation',
      repoRef: 'sample/close-call-demo',
      status: 'unverified',
      reason: 'Patched safeguard awaiting first three-way challenge demonstration.',
      lastPassAt: null,
      firstMissAt: null,
      lastCheckedAt: '2026-11-28T09:00:00.000Z',
      selectionDiff: null,
    },
  ],
  challenge: null,
  pendingDrills: [],
  isDemo: true,
};

const FOUR_SAMPLE_TESTS = [
  'tests.test_total::test_total_amount',
  'tests.test_operations::test_retry_deduplicates_duplicate_capture',
  'tests.test_operations::test_split_shipment_second_capture_allowed',
  'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
];

export const SAMPLE_RECORDED_RUNS: RecordedRunsResponse = {
  holeId: SAMPLE_HOLE_PAYMENT_ID,
  runs: [
    {
      id: 'run-before',
      stage: 'before',
      label: 'Recorded run',
      recordedAt: '2026-11-12T09:00:00.000Z',
      repoRef: 'sample/close-call-demo',
      commitSha: 'a1b2c3d',
      path: 'normal',
      testsSelected: FOUR_SAMPLE_TESTS,
      perVersion: {
        original: {
          outcome: 'fail',
          failedTests: [
            'tests.test_operations::test_retry_deduplicates_duplicate_capture',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        overcorrection: {
          outcome: 'fail',
          failedTests: [
            'tests.test_operations::test_split_shipment_second_capture_allowed',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        corrected: { outcome: 'pass', failedTests: [] },
      },
      result: 'pass',
      reason: 'All 4 tests selected; rejected original defect and overcorrection, passed corrected.',
      isDemo: true,
    },
    {
      id: 'run-moved',
      stage: 'moved',
      label: 'Recorded run',
      recordedAt: '2026-11-26T11:30:00.000Z',
      repoRef: 'sample/close-call-demo',
      commitSha: 'b2c3d4e',
      path: 'normal',
      testsSelected: ['tests.test_total::test_total_amount'],
      perVersion: {
        original: { outcome: 'pass', failedTests: [] },
        overcorrection: { outcome: 'fail', failedTests: ['tests.test_total::test_total_amount'] },
        corrected: { outcome: 'pass', failedTests: [] },
      },
      result: 'miss',
      reason: 'Discovery gap: file rename left only 1 test selected in normal pytest discovery.',
      isDemo: true,
    },
    {
      id: 'run-direct',
      stage: 'direct',
      label: 'Recorded run',
      recordedAt: '2026-11-26T11:32:00.000Z',
      repoRef: 'sample/close-call-demo',
      commitSha: 'b2c3d4e',
      path: 'direct',
      testsSelected: [
        'tests.operations_check::test_retry_deduplicates_duplicate_capture',
        'tests.operations_check::test_split_shipment_second_capture_allowed',
        'tests.operations_check::test_retry_and_second_shipment_ledger_entries',
      ],
      perVersion: {
        original: {
          outcome: 'fail',
          failedTests: [
            'tests.operations_check::test_retry_deduplicates_duplicate_capture',
            'tests.operations_check::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        overcorrection: {
          outcome: 'fail',
          failedTests: [
            'tests.operations_check::test_split_shipment_second_capture_allowed',
            'tests.operations_check::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        corrected: { outcome: 'pass', failedTests: [] },
      },
      result: 'pass',
      reason: 'Direct file run still caught the defect on the same commit, isolating discovery loss.',
      isDemo: true,
    },
    {
      id: 'run-weakened',
      stage: 'weakened',
      label: 'Recorded run',
      recordedAt: '2026-12-08T14:20:00.000Z',
      repoRef: 'sample/close-call-demo',
      commitSha: 'd4e5f6a',
      path: 'normal',
      testsSelected: FOUR_SAMPLE_TESTS,
      perVersion: {
        original: { outcome: 'pass', failedTests: [] },
        overcorrection: {
          outcome: 'fail',
          failedTests: ['tests.test_operations::test_split_shipment_second_capture_allowed'],
        },
        corrected: { outcome: 'pass', failedTests: [] },
      },
      result: 'miss',
      reason:
        'Assertion weakened: all 4 tests still ran and passed, yet checking only the $60 total let duplicate capture A, A ($30 + $30, dropping shipment B) pass as if it were A, B ($30 + $30).',
      isDemo: true,
    },
    {
      id: 'run-restored',
      stage: 'restored',
      label: 'Recorded run',
      recordedAt: '2026-12-10T16:00:00.000Z',
      repoRef: 'sample/close-call-demo',
      commitSha: 'e5f6a7b',
      path: 'normal',
      testsSelected: FOUR_SAMPLE_TESTS,
      perVersion: {
        original: {
          outcome: 'fail',
          failedTests: [
            'tests.test_operations::test_retry_deduplicates_duplicate_capture',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        overcorrection: {
          outcome: 'fail',
          failedTests: [
            'tests.test_operations::test_split_shipment_second_capture_allowed',
            'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
          ],
        },
        corrected: { outcome: 'pass', failedTests: [] },
      },
      result: 'pass',
      reason:
        'Restoring per-operation assertions rejected both bad versions (Demonstrated) without adding Observed credit, which requires a later distinct catch in ordinary work.',
      isDemo: true,
    },
  ],
};

export const SAMPLE_PAYMENT_INVESTIGATION: ProtectionLossInvestigation = investigateProtectionLoss({
  holeId: SAMPLE_HOLE_PAYMENT_ID,
  areaName: SAMPLE_PAYMENT_HOLE.areaName,
  faultVectorName: SAMPLE_PAYMENT_HOLE.faultVectorName,
  challengeRevision: SAMPLE_PAYMENT_HOLE.challenge?.revision ?? 1,
  repairArtifactRef: SAMPLE_PAYMENT_HOLE.artifactRef,
  isDemo: true,
  revisions: SAMPLE_RECORDED_RUNS.runs.map((r) => ({
    id: r.id,
    commitSha: r.commitSha,
    recordedAt: r.recordedAt,
    normalBuildPassed: r.path === 'normal' ? true : null,
    ordinaryBuildState: r.path === 'normal' ? 'SUCCESSFUL' : null,
    ordinaryTotalCases: r.path === 'normal' ? r.testsSelected.length : null,
    ordinaryPassedCases: r.path === 'normal' ? r.testsSelected.length : null,
    ordinarySkippedCases: r.path === 'normal' ? 0 : null,
    challengeResult: r.result === 'queued' ? 'unevaluated' : r.result,
    path: r.path,
    testsSelected: r.testsSelected,
    expectedTests: FOUR_SAMPLE_TESTS,
    originalOutcome: r.perVersion.original.outcome,
    overcorrectionOutcome: r.perVersion.overcorrection.outcome,
    correctedOutcome: r.perVersion.corrected.outcome,
    explanation: r.reason,
    provenance: 'recorded',
  })),
});

export const SAMPLE_INVENTORY_INVESTIGATION: ProtectionLossInvestigation = investigateProtectionLoss({
  holeId: SAMPLE_HOLE_INVENTORY_ID,
  areaName: SAMPLE_INVENTORY_HOLE.areaName,
  faultVectorName: SAMPLE_INVENTORY_HOLE.faultVectorName,
  challengeRevision: null,
  repairArtifactRef: SAMPLE_INVENTORY_HOLE.artifactRef,
  isDemo: true,
  revisions: [],
});

export interface SampleCaseBundle {
  hole: HoleDetail;
  runs: RecordedRunsResponse;
  investigation: ProtectionLossInvestigation;
  exerciseDomain: PlaygroundDomain;
  repairRef: string | null;
}

export function getSampleCaseBundle(holeId: string | null): SampleCaseBundle | null {
  if (holeId === SAMPLE_HOLE_PAYMENT_ID) {
    return {
      hole: SAMPLE_PAYMENT_HOLE,
      runs: SAMPLE_RECORDED_RUNS,
      investigation: SAMPLE_PAYMENT_INVESTIGATION,
      exerciseDomain: 'payments',
      repairRef: SAMPLE_PAYMENT_HOLE.artifactRef,
    };
  }
  if (holeId === SAMPLE_HOLE_INVENTORY_ID) {
    return {
      hole: SAMPLE_INVENTORY_HOLE,
      runs: { holeId: SAMPLE_HOLE_INVENTORY_ID, runs: [] },
      investigation: SAMPLE_INVENTORY_INVESTIGATION,
      exerciseDomain: 'inventory',
      repairRef: SAMPLE_INVENTORY_HOLE.artifactRef,
    };
  }
  return null;
}

export const SAMPLE_TIMELINE: PatternTimelineResponse = {
  projectId: SAMPLE_WORKSPACE_PROJECT_ID,
  faultVectorName: 'Retry idempotency',
  currentStatus: 'protection_lost',
  hasDemoData: true,
  historicalMilestones: [
    { label: 'Patched', occurredAt: '2026-11-05T10:00:00.000Z' },
    { label: 'Demonstrated', occurredAt: '2026-11-12T09:00:00.000Z' },
  ],
  events: [
    {
      id: 'sample-ev-1',
      occurredAt: '2026-11-02T10:15:00.000Z',
      kind: 'near_miss_confirmed',
      title: 'Near miss confirmed (Retry idempotency)',
      description: 'Human review stopped duplicate payment capture A, A, B before release.',
      faultVectorName: 'Retry idempotency',
      defenseLayerName: 'Human review',
      safeguardStatusAtPoint: 'unverified',
      isCurrent: false,
      isDemo: true,
    },
    {
      id: 'sample-ev-2',
      occurredAt: '2026-11-05T10:00:00.000Z',
      kind: 'safeguard_introduced',
      title: 'Automated safeguard introduced',
      description: 'Added per-operation deduplication tests (4/4 tests passing in normal build).',
      faultVectorName: 'Retry idempotency',
      defenseLayerName: 'Tests',
      safeguardStatusAtPoint: 'protected',
      isCurrent: false,
      isDemo: true,
    },
    {
      id: 'sample-ev-3',
      occurredAt: '2026-11-10T13:00:00.000Z',
      kind: 'exception_identified',
      title: 'Refunds team identified authorized split-shipment exception',
      description:
        'One-capture-per-order rule conflicted with Refunds split-settlement rules; de-identified pair [A, A]->[A] and [A, B]->[A, B] adopted.',
      faultVectorName: 'Retry idempotency',
      defenseLayerName: null,
      safeguardStatusAtPoint: 'protected',
      isCurrent: false,
      isDemo: true,
    },
    {
      id: 'sample-ev-4',
      occurredAt: '2026-11-12T09:00:00.000Z',
      kind: 'challenge_demonstrated',
      title: 'Three-way replay demonstrated protection',
      description: 'Rejected both original bug and overcorrection while passing corrected ledger.',
      faultVectorName: 'Retry idempotency',
      defenseLayerName: 'Tests',
      safeguardStatusAtPoint: 'protected',
      isCurrent: false,
      isDemo: true,
    },
    {
      id: 'sample-ev-5',
      occurredAt: '2026-12-08T14:20:00.000Z',
      kind: 'protection_lost',
      title: 'Protection lost on green build (weakened assertion)',
      description:
        'All 4 tests still passed the ordinary build, yet checking only the $60 total let duplicate capture A, A pass undetected.',
      faultVectorName: 'Retry idempotency',
      defenseLayerName: 'Tests',
      safeguardStatusAtPoint: 'protection_lost',
      isCurrent: true,
      isDemo: true,
    },
  ],
};

const SAMPLE_SHARED_CLOSE_CALLS = [
  {
    id: '01SAMPLECC0000000000000001',
    areaName: 'payment-client',
    faultVectorName: 'Retry idempotency',
    consequence: 'Duplicate payment capture on retry A, A, B ($60 total masked dropped shipment B)',
    impactClass: 'money' as const,
    saveLayerKind: 'human' as const,
    occurredAt: '2026-11-02T10:15:00.000Z',
    isDemo: true,
  },
  {
    id: '01SAMPLECC0000000000000002',
    areaName: 'payment-client',
    faultVectorName: 'Retry idempotency',
    consequence: 'Webhook timeout triggered duplicate settlement capture attempt',
    impactClass: 'money' as const,
    saveLayerKind: 'human' as const,
    occurredAt: '2026-11-09T10:15:00.000Z',
    isDemo: true,
  },
  {
    id: '01SAMPLECC0000000000000003',
    areaName: 'payment-client',
    faultVectorName: 'Retry idempotency',
    consequence: 'Delayed gateway response replayed capture without per-operation key',
    impactClass: 'money' as const,
    saveLayerKind: 'human' as const,
    occurredAt: '2026-11-16T10:15:00.000Z',
    isDemo: true,
  },
  {
    id: '01SAMPLECC0000000000000004',
    areaName: 'payment-client',
    faultVectorName: 'Retry idempotency',
    consequence: 'Dunning retry queue re-submitted already settled partial capture',
    impactClass: 'money' as const,
    saveLayerKind: 'human' as const,
    occurredAt: '2026-11-21T10:15:00.000Z',
    isDemo: true,
  },
  {
    id: '01SAMPLECC0000000000000005',
    areaName: 'inventory-service',
    faultVectorName: 'Inventory reservation',
    consequence: 'Retried reservation deducted warehouse stock twice',
    impactClass: 'money' as const,
    saveLayerKind: 'human' as const,
    occurredAt: '2026-11-26T10:15:00.000Z',
    isDemo: true,
  },
  {
    id: '01SAMPLECC0000000000000006',
    areaName: 'inventory-service',
    faultVectorName: 'Inventory reservation',
    consequence: 'Concurrent warehouse split-order retry over-allocated regional stock',
    impactClass: 'money' as const,
    saveLayerKind: 'human' as const,
    occurredAt: '2026-12-03T10:15:00.000Z',
    isDemo: true,
  },
];

// Derived from the exact same 6-case 90-day example population shown in SAMPLE_MAP_MODEL (4 Retry + 2 Inventory).
export const SAMPLE_EFFECTIVENESS: ProtectionEffectivenessResponse = buildProtectionEffectiveness({
  projectId: SAMPLE_WORKSPACE_PROJECT_ID,
  windowDays: 90,
  nowIso: '2026-12-14T12:00:00.000Z',
  excludeDemo: false,
  viewerInTeam: true,
  restrictedCount: 0,
  closeCalls: SAMPLE_SHARED_CLOSE_CALLS,
  holes: [
    {
      id: SAMPLE_HOLE_PAYMENT_ID,
      closeCallId: '01SAMPLECC0000000000000001',
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      artifactRef: 'SAMPLE-204',
      patchedAt: '2026-11-05T10:00:00.000Z',
      demonstratedAt: '2026-11-12T09:00:00.000Z',
      observedAt: null,
      createdAt: '2026-11-02T12:00:00.000Z',
      isDemo: true,
    },
    {
      id: SAMPLE_HOLE_INVENTORY_ID,
      closeCallId: '01SAMPLECC0000000000000005',
      areaName: 'inventory-service',
      faultVectorName: 'Inventory reservation',
      artifactRef: 'SAMPLE-310',
      patchedAt: '2026-11-28T09:00:00.000Z',
      demonstratedAt: null,
      observedAt: null,
      createdAt: '2026-11-26T12:00:00.000Z',
      isDemo: true,
    },
  ],
  safeguards: [
    {
      id: '01SAMPLESG0000000000000001',
      holeId: SAMPLE_HOLE_PAYMENT_ID,
      identifier: 'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
      status: 'protection_lost',
      firstMissAt: '2026-12-08T14:20:00.000Z',
      lastCheckedAt: '2026-12-08T14:20:00.000Z',
    },
    {
      id: '01SAMPLESG0000000000000002',
      holeId: SAMPLE_HOLE_INVENTORY_ID,
      identifier: 'tests.test_inventory::test_retry_deduplicates_reservation',
      status: 'unverified',
      firstMissAt: null,
      lastCheckedAt: '2026-11-28T09:00:00.000Z',
    },
  ],
  evidence: [
    {
      id: '01SAMPLEEV0000000000000001',
      holeId: SAMPLE_HOLE_PAYMENT_ID,
      safeguardId: '01SAMPLESG0000000000000001',
      label: 'patched',
      provenance: 'ci_confirmed',
      ref: 'recorded:before:4/4-tests',
      recordedAt: '2026-11-05T10:00:00.000Z',
    },
    {
      id: '01SAMPLEEV0000000000000002',
      holeId: SAMPLE_HOLE_PAYMENT_ID,
      safeguardId: '01SAMPLESG0000000000000001',
      label: 'demonstrated',
      provenance: 'recorded',
      ref: 'recorded:before:three-way-pass',
      recordedAt: '2026-11-12T09:00:00.000Z',
    },
  ],
});

export function getSampleCell(layerId: string, faultVectorId: string): GetCellResponse {
  const isRetry = faultVectorId === FV_RETRY;
  const targetHole = isRetry ? SAMPLE_PAYMENT_HOLE : SAMPLE_INVENTORY_HOLE;
  const layer = SAMPLE_MAP_MODEL.slices.find((s) => s.layerId === layerId);
  const matchingTrace = SAMPLE_MAP_MODEL.traceableCloseCalls?.find(
    (cc) => cc.faultVectorId === faultVectorId,
  );
  return {
    layerName: layer?.name ?? 'Tests',
    faultVectorName: isRetry ? 'Retry idempotency' : 'Inventory reservation',
    escapes: [],
    passed: layerId === LAYER_HUMAN ? 0 : isRetry ? 4 : 2,
    stopped: layerId === LAYER_HUMAN ? (isRetry ? 4 : 2) : 0,
    protectionStatus:
      isRetry && layerId === LAYER_TESTS
        ? 'protection_lost'
        : layerId === LAYER_HUMAN
          ? 'protected'
          : 'unverified',
    restrictedCount: 0,
    cases: [
      {
        closeCallId: targetHole.closeCallId,
        issueId: isRetry ? 'SAMPLE-101' : 'SAMPLE-105',
        consequence: targetHole.consequence,
        occurredAt: isRetry ? '2026-11-02T10:15:00.000Z' : '2026-11-26T10:15:00.000Z',
        path: matchingTrace?.path ?? [
          { layerId: LAYER_TESTS, outcome: 'passed' },
          { layerId: LAYER_HUMAN, outcome: 'stopped' },
        ],
        holes: [targetHole],
        replayable: Boolean(targetHole.challenge),
        notReplayableReason: targetHole.challenge
          ? null
          : 'Inventory has a test, but no replay has verified it yet.',
        isDemo: true,
      },
    ],
  };
}

const SAMPLE_CONTRAST_PAIR: ContrastPair = {
  id: '01SAMPLEPAIR00000000000001',
  callbackId: '01SAMPLECB0000000000000001',
  recipientId: '01SAMPLECR0000000000000001',
  targetIssueId: 'SAMPLE-101',
  examples: [
    {
      label: 'Duplicate retry of shipment A leaves one A ($30)',
      sequence: ['A', 'A'],
      expected: ['A'],
    },
    {
      label: 'Authorized second shipment B succeeds alongside A ($60)',
      sequence: ['A', 'B'],
      expected: ['A', 'B'],
    },
  ],
  rationaleShared:
    'Refunds split-shipment policy permits distinct authorized captures per shipment; deduplicate per capture operation, never per order.',
  receiverEvidence: null,
  status: 'receiver_approved',
  receiverApprovedBy: 'sample-refunds-lead',
  sourceAcceptedBy: null,
  createdAt: '2026-11-10T12:45:00.000Z',
  updatedAt: '2026-11-10T13:00:00.000Z',
};

export const SAMPLE_CALLBACK_INBOX: CallbackInboxResponse = {
  projectId: 'EXAMPLE-REFUNDS',
  graphFallbackNotice:
    'Read-only example: showing how Refunds catches an overly restrictive one-capture-per-order fix before adopting the lesson.',
  callbacks: [
    {
      id: '01SAMPLECB0000000000000001',
      sourceCloseCallId: '01SAMPLECC0000000000000001',
      sourceProjectId: 'EXAMPLE-BILL',
      targetProjectId: 'EXAMPLE-REFUNDS',
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      lesson:
        'Retrying an authorized payment capture (A, A, B) must deduplicate per capture operation so A is not charged twice while B is dropped.',
      proposedFix: 'Allow at most one capture per order',
      status: 'sent',
      isDemo: true,
      recipientId: '01SAMPLECR0000000000000001',
      matchInfo: {
        method: 'clues',
        reasons: ['Shared payment-client retry helper (sample example)'],
        computedBy: null,
      },
      deliveredAt: '2026-11-06T09:00:00.000Z',
      response: 'adapt',
      responseText:
        'Allow distinct authorized shipments per order and deduplicate each capture operation.',
      sharedBackAt: '2026-11-10T12:45:00.000Z',
      exposureCheck: {
        id: '01SAMPLEEC0000000000000001',
        recipientId: '01SAMPLECR0000000000000001',
        status: 'done',
        title: 'From cited docs and records',
        applies: {
          verdict: 'yes',
          explanation: 'Refunds retries payment captures through the same payment-client helper.',
          citations: [
            {
              sourceRef: 'sample:confluence:partial-capture',
              title: 'Partial Capture & Split Settlement (Sample)',
              version: 1,
              quote: 'Retrying one capture must have only one effect.',
            },
          ],
          openQuestion: null,
          hiddenDueToPermissions: false,
        },
        fit: {
          verdict: 'conflicts',
          explanation:
            'Proposed fix "one capture per order" conflicts with Refunds split shipments, which authorize separate $30 captures for shipment A and shipment B.',
          citations: [
            {
              sourceRef: 'sample:confluence:partial-capture',
              title: 'Partial Capture & Split Settlement (Sample)',
              version: 1,
              quote:
                'An order with multiple shipments allows a separate authorized capture for each shipment on one order.',
            },
          ],
          openQuestion: null,
          hiddenDueToPermissions: false,
        },
        protection: {
          summary:
            'No matching safeguard registered in Refunds yet; adopt per-operation deduplication.',
          safeguards: [],
        },
        sourcesChecked: [
          {
            sourceRef: 'sample:confluence:partial-capture',
            title: 'Partial Capture & Split Settlement (Sample)',
            version: 1,
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
        isDraft: false,
        needsRecheck: false,
        gaps: [],
        checkedAt: '2026-11-10T12:30:00.000Z',
        confirmedBy: 'sample-refunds-lead',
        confirmedAt: '2026-11-10T12:40:00.000Z',
      },
      contrastPair: SAMPLE_CONTRAST_PAIR,
    },
  ],
};

export const SAMPLE_CALLBACK_DRAFTS: CallbackItem[] = [];
export const SAMPLE_PENDING_PAIRS: Array<
  Pick<ContrastPair, 'id' | 'callbackId' | 'targetIssueId' | 'examples' | 'rationaleShared'>
> = [
  {
    id: SAMPLE_CONTRAST_PAIR.id,
    callbackId: SAMPLE_CONTRAST_PAIR.callbackId,
    targetIssueId: SAMPLE_CONTRAST_PAIR.targetIssueId,
    examples: SAMPLE_CONTRAST_PAIR.examples,
    rationaleShared: SAMPLE_CONTRAST_PAIR.rationaleShared,
  },
];

export const SAMPLE_DEPENDENCY_INTELLIGENCE: DependencyIntelligenceResponse = {
  projectId: SAMPLE_WORKSPACE_PROJECT_ID,
  graphAvailable: false,
  graphFallbackNotice:
    'Read-only example workspace — displaying labeled sample dependency intelligence (no live Teamwork Graph query executed).',
  restrictedCount: 0,
  hasDemoData: true,
  nodes: [
    {
      id: 'n-cc-1',
      kind: 'near_miss',
      label: 'Duplicate payment capture on retry A, A, B',
      status: 'protection_lost',
      projectId: SAMPLE_WORKSPACE_PROJECT_ID,
      recordRef: 'SAMPLE-101',
      isDemo: true,
    },
    {
      id: 'n-work-1',
      kind: 'open_work',
      label: 'SAMPLE-219: Adjust retry backoff in payment-client',
      status: 'protection_lost',
      projectId: SAMPLE_WORKSPACE_PROJECT_ID,
      recordRef: 'SAMPLE-219',
      isDemo: true,
    },
  ],
  edges: [
    {
      fromId: 'n-cc-1',
      toId: 'n-work-1',
      directness: 'area_clue_fallback',
      whyItMatters:
        'Open retry change touches payment-client while the retry idempotency safeguard is currently protection_lost.',
      supportingRecordRef: 'SAMPLE-219',
      affectedSafeguardStatus: 'protection_lost',
      recommendedNextAction: 'Restore operation-level assertions and rerun close-call-replay before merging.',
    },
  ],
  openWorkAtRisk: [
    {
      issueKey: 'SAMPLE-219',
      summary: 'Adjust retry backoff window in payment-client',
      projectId: SAMPLE_WORKSPACE_PROJECT_ID,
      areaName: 'payment-client',
      safeguardStatus: 'protection_lost',
      directness: 'area_clue_fallback',
      whyItMatters:
        'Touches payment-client while weakened assertion lets duplicate capture A, A ($60) pass.',
      recommendedNextAction: 'Restore exact ledger entry assertions and verify all 3 challenge variants.',
    },
  ],
};

export const SAMPLE_VERIFICATION_MATRIX: CrossTeamVerificationMatrix = {
  challengeId: SAMPLE_CHALLENGE_ID,
  challengeRevision: 1,
  areaName: 'payment-client',
  isDemo: true,
  teams: [
    { projectId: 'EXAMPLE-BILL', teamLabel: 'Billing (sample)' },
    { projectId: 'EXAMPLE-REF', teamLabel: 'Refunds (sample)' },
    { projectId: 'EXAMPLE-CHK', teamLabel: 'Checkout (sample)' },
  ],
  rows: [
    {
      exampleIndex: 0,
      exampleLabel: 'Duplicate retry of A leaves one A ($30)',
      sequence: ['A', 'A'],
      expected: ['A'],
      cells: [
        {
          projectId: 'EXAMPLE-BILL',
          teamLabel: 'Billing (sample)',
          outcome: 'passed',
          provenance: 'recorded',
          challengeRevision: 1,
          verifiedAt: '2026-12-10T16:00:00.000Z',
          sharedApproved: true,
          viewerCanInspectDetails: true,
          commitSha: 'e5f6a7b',
        },
        {
          projectId: 'EXAMPLE-REF',
          teamLabel: 'Refunds (sample)',
          outcome: 'passed',
          provenance: 'recorded',
          challengeRevision: 1,
          verifiedAt: '2026-12-10T16:05:00.000Z',
          sharedApproved: true,
          viewerCanInspectDetails: false,
          commitSha: null,
        },
        {
          projectId: 'EXAMPLE-CHK',
          teamLabel: 'Checkout (sample)',
          outcome: 'failed',
          provenance: 'recorded',
          challengeRevision: 1,
          verifiedAt: '2026-12-09T12:00:00.000Z',
          sharedApproved: true,
          viewerCanInspectDetails: false,
          commitSha: null,
        },
      ],
    },
    {
      exampleIndex: 1,
      exampleLabel: 'Authorized second shipment B succeeds alongside A ($60)',
      sequence: ['A', 'B'],
      expected: ['A', 'B'],
      cells: [
        {
          projectId: 'EXAMPLE-BILL',
          teamLabel: 'Billing (sample)',
          outcome: 'passed',
          provenance: 'recorded',
          challengeRevision: 1,
          verifiedAt: '2026-12-10T16:00:00.000Z',
          sharedApproved: true,
          viewerCanInspectDetails: true,
          commitSha: 'e5f6a7b',
        },
        {
          projectId: 'EXAMPLE-REF',
          teamLabel: 'Refunds (sample)',
          outcome: 'passed',
          provenance: 'recorded',
          challengeRevision: 1,
          verifiedAt: '2026-12-10T16:05:00.000Z',
          sharedApproved: true,
          viewerCanInspectDetails: false,
          commitSha: null,
        },
        {
          projectId: 'EXAMPLE-CHK',
          teamLabel: 'Checkout (sample)',
          outcome: 'unverified',
          provenance: 'unverified',
          challengeRevision: 1,
          verifiedAt: null,
          sharedApproved: false,
          viewerCanInspectDetails: false,
          commitSha: null,
        },
      ],
    },
  ],
};

export const SAMPLE_DECISION_DRIFT: DecisionDriftEvent[] = [
  {
    id: '01SAMPLEDRIFT0000000000001',
    sourceRef: 'sample:confluence:partial-capture',
    pageTitle: 'Partial Capture & Split Settlement (Sample)',
    pageVersion: 2,
    challengeId: SAMPLE_CHALLENGE_ID,
    holeId: SAMPLE_HOLE_PAYMENT_ID,
    projectId: SAMPLE_WORKSPACE_PROJECT_ID,
    classification: 'substantive',
    proposedSummary:
      'Sample policy update: split-settlement rules expanded from 2 authorized shipments to multiple distinct operation captures; propose revision 2 and targeted revalidation.',
    proposedExamples: [
      { label: 'Retry A, A, B records A, B', sequence: ['A', 'A', 'B'], expected: ['A', 'B'] },
    ],
    status: 'pending_review',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: '2026-12-11T10:00:00.000Z',
  },
];

export const SAMPLE_READINESS: ReadinessResponse = {
  hasDemoData: true,
  hasRealRecords: false,
  capabilities: [
    {
      key: 'sample_challenges',
      label: 'Read-only example workspace & challenges',
      status: 'ready',
      explanation: 'Active now — explores isolated sample fixtures with zero project writes or setup.',
      recoveryAction: null,
    },
    {
      key: 'jira_capture',
      label: 'Live Jira capture & Defense Map',
      status: 'setup_required',
      explanation: 'Requires opening Close Call in a live Jira project (exit example workspace).',
      recoveryAction: 'Exit example workspace to inspect or configure your live Jira project.',
    },
    {
      key: 'confluence_evidence',
      label: 'Confluence exposure checks & decision drift (optional)',
      status: 'optional',
      explanation: 'Requires Confluence installed on the site and viewer read access to cited pages.',
      recoveryAction: 'Connect Confluence on the same Forge installation to enable live citation checks.',
    },
    {
      key: 'teamwork_graph',
      label: 'Teamwork Graph shared-repository discovery (optional)',
      status: 'optional',
      explanation: 'Requires org-admin consent and a registered persisted Cypher query; falls back cleanly to Jira clues.',
      recoveryAction: 'Register persisted Cypher query in Global Settings (Jira admin).',
    },
    {
      key: 'bitbucket_verification',
      label: 'Bitbucket Pipelines three-way replay (optional)',
      status: 'optional',
      explanation: 'Requires the optional Close Call Bitbucket companion app and paired HMAC bridge secret.',
      recoveryAction: 'Install Close Call Bitbucket on a workspace and pair the bridge secret.',
    },
    {
      key: 'external_mcp',
      label: 'External IDE MCP tools (optional)',
      status: 'optional',
      explanation: 'Ten MCP tools declared in manifest; requires admin enablement in Atlassian Administration.',
      recoveryAction: 'Enable external MCP access in Atlassian Administration.',
    },
  ],
};

export const SAMPLE_PRIVACY: PrivacyInspectionResponse = {
  viewerInTeam: false,
  accessibleSourcesCount: 6,
  restrictedSourcesCount: 0,
  deidentifiedLessonsCount: 1,
  viewerAccessSummary:
    'Read-only example workspace: viewing isolated sample fixtures only. Zero SQL writes, zero LLM calls, and zero live Jira/Confluence/Bitbucket requests are made in this mode.',
  rows: [
    {
      information: 'Raw Jira/Confluence comments & diffs',
      handling: 'Never stored in SQL or logs; processed transiently in memory only.',
      verified: true,
    },
    {
      information: 'LLM prompts & raw model transcripts',
      handling: 'Never persisted; citations are reconstructed at view time from viewer-accessible text.',
      verified: true,
    },
    {
      information: 'Author blame & personal scores',
      handling: 'None. Close Call tracks defense layers and safeguards, never who introduced a bug.',
      verified: true,
    },
    {
      information: 'Cross-team sharing & names',
      handling: 'Explicit human approval required; personal names and inaccessible SHAs never cross team boundaries.',
      verified: true,
    },
  ],
};
