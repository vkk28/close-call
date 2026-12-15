import { describe, expect, it } from 'vitest';
import {
  buildCrossTeamVerificationMatrix,
  buildDependencyIntelligence,
  buildPatternTimeline,
  buildPrivacyInspection,
  buildProtectionClaimCard,
  classifyDecisionDrift,
  decodeStoredReplay,
  evaluateEvidenceFreshness,
  evaluatePlaygroundSequence,
  findCounterexample,
  getPlaygroundDomainCatalog,
  investigateProtectionLoss,
} from './index.js';

describe('Multi-domain counterexample engine (#3 & #14)', () => {
  it('exposes Payments, Inventory, and Scheduling domains with explicit specs', () => {
    const catalog = getPlaygroundDomainCatalog();
    expect(catalog.map((d) => d.id)).toEqual(['payments', 'inventory', 'scheduling']);
    for (const d of catalog) {
      expect(d.tokens.length).toBeGreaterThanOrEqual(3);
      expect(d.assertions.length).toBe(4);
      expect(d.unseenValidationSequences.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('finds shortest sequence that fools weak assertions across Payments, Inventory, and Scheduling', () => {
    // Payments: total_amount + capture_count fooled by A, A, B on original bug
    const payFooled = findCounterexample({
      domain: 'payments',
      variant: 'original',
      selectedAssertions: ['total_amount', 'capture_count'],
      maxLength: 3,
    });
    expect(payFooled.found).toBe(true);
    expect(payFooled.fooledSelectedAssertions).toBe(true);
    expect(payFooled.counterexampleSequence).toEqual(['A', 'A', 'B']);
    expect(payFooled.explanation).toContain('fooled the test suite');
    expect(payFooled.searchedSequences).toBe(3 + 9 + 27);

    // Payments: adding missing assertions catches the original bug (no sequence fools all 4)
    const payCaught = findCounterexample({
      domain: 'payments',
      variant: 'original',
      selectedAssertions: [
        'total_amount',
        'capture_count',
        'each_shipment_captured_once',
        'no_duplicate_operation',
      ],
      maxLength: 3,
    });
    expect(payCaught.found).toBe(true);
    expect(payCaught.fooledSelectedAssertions).toBe(false);
    expect(payCaught.counterexampleSequence).toEqual(['A', 'A']);
    expect(payCaught.explanation).toContain('Selected assertions caught the defect');

    // Payments: overcorrection blocks second shipment B
    const payOver = findCounterexample({
      domain: 'payments',
      variant: 'overcorrection',
      selectedAssertions: ['no_duplicate_operation'],
      maxLength: 3,
    });
    expect(payOver.found).toBe(true);
    expect(payOver.fooledSelectedAssertions).toBe(true);
    expect(payOver.counterexampleSequence).toEqual(['A', 'B']);
    expect(payOver.explanation).toContain('One-capture-per-order limit blocked');

    // Payments: corrected variant has zero counterexamples and passes all unseen validation cases
    const payClean = findCounterexample({
      domain: 'payments',
      variant: 'corrected',
      selectedAssertions: [
        'total_amount',
        'capture_count',
        'each_shipment_captured_once',
        'no_duplicate_operation',
      ],
      maxLength: 3,
    });
    expect(payClean.found).toBe(false);
    expect(payClean.counterexampleSequence).toBeNull();
    expect(payClean.unseenValidationPassed).toBe(payClean.unseenValidationTotal);
    expect(payClean.boundsStatement).toContain('No counterexample found');
  });

  it('evaluates Inventory and Scheduling variants across original, overcorrection, and corrected', () => {
    // Inventory: fooled with weak assertions
    const invFooled = findCounterexample({
      domain: 'inventory',
      variant: 'original',
      selectedAssertions: ['stock_non_negative', 'reserved_units_match'],
      maxLength: 3,
    });
    expect(invFooled.found).toBe(true);
    expect(invFooled.fooledSelectedAssertions).toBe(true);
    expect(invFooled.counterexampleSequence).toEqual(['R1', 'R1', 'R2']);

    // Inventory: overcorrection caught
    const invOver = findCounterexample({
      domain: 'inventory',
      variant: 'overcorrection',
      selectedAssertions: ['second_reservation_preserved'],
      maxLength: 2,
    });
    expect(invOver.found).toBe(true);
    expect(invOver.fooledSelectedAssertions).toBe(false);
    expect(invOver.explanation).toContain('Single-reservation-per-order');

    // Inventory: corrected clean
    const invClean = findCounterexample({
      domain: 'inventory',
      variant: 'corrected',
      selectedAssertions: ['stock_non_negative', 'second_reservation_preserved'],
      maxLength: 3,
    });
    expect(invClean.found).toBe(false);
    expect(invClean.unseenValidationPassed).toBe(invClean.unseenValidationTotal);

    // Scheduling: count-only checks fooled by DST spring/fall drift
    const schedFooled = findCounterexample({
      domain: 'scheduling',
      variant: 'original',
      selectedAssertions: ['occurrence_count_matches', 'non_empty_schedule'],
      maxLength: 2,
    });
    expect(schedFooled.found).toBe(true);
    expect(schedFooled.fooledSelectedAssertions).toBe(true);
    expect(schedFooled.counterexampleSequence).toEqual(['SP']);

    // Scheduling: fall-back branch + retry branch on original & overcorrection & corrected
    const schedFall = evaluatePlaygroundSequence({
      domain: 'scheduling',
      variant: 'original',
      sequence: ['D1', 'FL', 'FL'],
      selectedAssertions: ['local_wall_clock_preserved', 'no_duplicate_on_dst_retry'],
    });
    expect(schedFall.specViolated).toBe(true);
    expect(schedFall.actualLedger).toEqual(['D1@09:00', 'FL@08:00']);

    const schedOver = findCounterexample({
      domain: 'scheduling',
      variant: 'overcorrection',
      selectedAssertions: ['local_wall_clock_preserved'],
      maxLength: 2,
    });
    expect(schedOver.found).toBe(true);
    expect(schedOver.fooledSelectedAssertions).toBe(true);
    expect(schedOver.counterexampleSequence).toEqual(['SP', 'SP']);

    const schedOverD1Retry = evaluatePlaygroundSequence({
      domain: 'scheduling',
      variant: 'overcorrection',
      sequence: ['D1', 'D1'],
      selectedAssertions: ['local_wall_clock_preserved', 'no_duplicate_on_dst_retry'],
    });
    expect(schedOverD1Retry.specViolated).toBe(false);

    const schedClean = findCounterexample({
      domain: 'scheduling',
      variant: 'corrected',
      selectedAssertions: ['local_wall_clock_preserved', 'no_duplicate_on_dst_retry'],
      maxLength: 3,
    });
    expect(schedClean.found).toBe(false);
    expect(schedClean.unseenValidationPassed).toBe(schedClean.unseenValidationTotal);

    // Evaluate corrected branch directly for Payments & Inventory to cover violationReason = Matches specification
    const payDirect = evaluatePlaygroundSequence({
      domain: 'payments',
      variant: 'corrected',
      sequence: ['A', 'A', 'B'],
      selectedAssertions: ['each_shipment_captured_once'],
    });
    expect(payDirect.specViolated).toBe(false);
    expect(payDirect.violationReason).toBe('Matches specification.');

    const invDirect = evaluatePlaygroundSequence({
      domain: 'inventory',
      variant: 'corrected',
      sequence: ['R1', 'R1', 'R2'],
      selectedAssertions: ['second_reservation_preserved'],
    });
    expect(invDirect.specViolated).toBe(false);
    expect(invDirect.violationReason).toBe('Matches specification.');
  });
});

describe('Protection loss investigation engine (#6)', () => {
  const baseRev = {
    id: 'rev1',
    provenance: 'ci_confirmed',
    path: 'normal' as const,
    normalBuildPassed: true,
    expectedTests: ['tests/test_retry.py::test_dup'],
    testsSelected: ['tests/test_retry.py::test_dup'],
    originalOutcome: 'fail' as const,
    overcorrectionOutcome: 'fail' as const,
    correctedOutcome: 'pass' as const,
    explanation: 'normal run',
  };

  it('identifies exact discovery gap, exact assertion weakening, interval gaps, and restoration oscillations', () => {
    const res = investigateProtectionLoss({
      holeId: 'HOLE1',
      areaName: 'billing-retry',
      faultVectorName: 'Duplicate retry',
      repairArtifactRef: 'BILL-99',
      isDemo: false,
      revisions: [
        {
          ...baseRev,
          commitSha: 'c001',
          recordedAt: '2026-01-01T00:00:00Z',
          challengeResult: 'pass',
        },
        {
          ...baseRev,
          commitSha: 'c002',
          recordedAt: '2026-01-02T00:00:00Z',
          challengeResult: 'miss',
          testsSelected: [],
          originalOutcome: 'pass',
        },
        {
          ...baseRev,
          commitSha: 'c003',
          recordedAt: '2026-01-03T00:00:00Z',
          challengeResult: 'pass',
        },
        {
          ...baseRev,
          commitSha: 'c004',
          recordedAt: '2026-01-04T00:00:00Z',
          challengeResult: 'unevaluated',
        },
        {
          ...baseRev,
          commitSha: 'c005',
          recordedAt: '2026-01-05T00:00:00Z',
          challengeResult: 'miss',
          originalOutcome: 'pass',
        },
        {
          ...baseRev,
          commitSha: 'c006',
          recordedAt: '2026-01-06T00:00:00Z',
          challengeResult: 'inconclusive',
        },
        {
          ...baseRev,
          commitSha: 'c007',
          recordedAt: '2026-01-07T00:00:00Z',
          challengeResult: 'pass',
        },
      ],
    });

    expect(res.hasMultipleTransitions).toBe(true);
    expect(res.transitions).toHaveLength(4);
    expect(res.transitions[0]).toMatchObject({
      kind: 'lost',
      exactTransition: true,
      mechanism: 'discovery_gap',
    });
    expect(res.transitions[1]).toMatchObject({
      kind: 'restored',
      exactTransition: true,
    });
    expect(res.transitions[2]).toMatchObject({
      kind: 'lost',
      exactTransition: false,
      unevaluatedGapCount: 1,
      mechanism: 'assertion_weakened',
    });
    expect(res.transitions[3]).toMatchObject({
      kind: 'restored',
      exactTransition: false,
      unevaluatedGapCount: 1,
    });
    expect(res.mechanism).toBe('assertion_weakened');
    expect(res.headline).toContain('assertion weakened');
    expect(res.narrative).toContain('Observed 4 protection state transitions');
  });

  it('handles exact assertion weakening, interval discovery gap, latest-miss without prior pass, inconclusive control, and empty history', () => {
    const exactWeak = investigateProtectionLoss({
      holeId: 'H2',
      areaName: 'a',
      faultVectorName: 'f',
      repairArtifactRef: null,
      isDemo: true,
      revisions: [
        { ...baseRev, commitSha: 'a1', recordedAt: '2026-01-01T00:00:00Z', challengeResult: 'pass' },
        { ...baseRev, commitSha: 'a2', recordedAt: '2026-01-02T00:00:00Z', challengeResult: 'miss' },
      ],
    });
    expect(exactWeak.transitions[0]?.summary).toContain('while every normal test still ran');

    const gapDiscovery = investigateProtectionLoss({
      holeId: 'H3',
      areaName: 'a',
      faultVectorName: 'f',
      repairArtifactRef: null,
      isDemo: true,
      revisions: [
        { ...baseRev, commitSha: 'b1', recordedAt: '2026-01-01T00:00:00Z', challengeResult: 'pass' },
        { ...baseRev, commitSha: 'b2', recordedAt: '2026-01-02T00:00:00Z', challengeResult: 'unevaluated' },
        {
          ...baseRev,
          commitSha: 'b3',
          recordedAt: '2026-01-03T00:00:00Z',
          challengeResult: 'miss',
          testsSelected: [],
        },
      ],
    });
    expect(gapDiscovery.mechanism).toBe('discovery_gap');
    expect(gapDiscovery.headline).toContain('tests dropped from discovery');
    expect(gapDiscovery.transitions[0]?.summary).toContain('missing tests in normal discovery');

    const latestMissOnly = investigateProtectionLoss({
      holeId: 'H4',
      areaName: null,
      faultVectorName: null,
      repairArtifactRef: null,
      isDemo: false,
      revisions: [
        {
          ...baseRev,
          commitSha: 'd1',
          recordedAt: '2026-01-01T00:00:00Z',
          challengeResult: 'miss',
          explanation: 'Initial run missed defect.',
        },
      ],
    });
    expect(latestMissOnly.mechanism).toBe('assertion_weakened');
    expect(latestMissOnly.headline).toContain('did not reject');
    expect(latestMissOnly.narrative).toBe('Initial run missed defect.');

    const inconclusiveOnly = investigateProtectionLoss({
      holeId: 'H5',
      areaName: null,
      faultVectorName: null,
      repairArtifactRef: null,
      isDemo: false,
      revisions: [
        { ...baseRev, commitSha: 'e1', recordedAt: '2026-01-01T00:00:00Z', challengeResult: 'inconclusive' },
      ],
    });
    expect(inconclusiveOnly.mechanism).toBe('control_broken');

    const empty = investigateProtectionLoss({
      holeId: 'H6',
      areaName: null,
      faultVectorName: null,
      repairArtifactRef: null,
      isDemo: false,
      revisions: [
        {
          ...baseRev,
          path: 'direct',
          commitSha: 'f1',
          recordedAt: '2026-01-01T00:00:00Z',
          challengeResult: 'pass',
        },
      ],
    });
    expect(empty.mechanism).toBe('none');
    expect(empty.headline).toContain('No normal-build replay history');
  });
});

describe('Protection Claim Card & Evidence Freshness (#12)', () => {
  const now = Date.parse('2026-05-01T00:00:00Z');

  it('evaluates freshness states cleanly including stale age threshold and protection_lost', () => {
    expect(
      evaluateEvidenceFreshness({ status: 'inconclusive', lastCheckedAt: null, nowMs: now }).freshness,
    ).toBe('inconclusive');
    expect(
      evaluateEvidenceFreshness({
        status: 'needs_recheck',
        lastCheckedAt: '2026-04-30T00:00:00Z',
        nowMs: now,
      }).freshness,
    ).toBe('stale');
    expect(
      evaluateEvidenceFreshness({ status: 'unverified', lastCheckedAt: null, nowMs: now }).freshness,
    ).toBe('unverified');
    expect(
      evaluateEvidenceFreshness({
        status: 'protected',
        lastCheckedAt: '2026-01-01T00:00:00Z',
        nowMs: now,
      }).freshness,
    ).toBe('stale');
    expect(
      evaluateEvidenceFreshness({
        status: 'protection_lost',
        lastCheckedAt: '2026-04-30T00:00:00Z',
        nowMs: now,
      }),
    ).toEqual({
      freshness: 'fresh',
      reason: 'Current evidence shows protection is lost.',
    });
    expect(
      evaluateEvidenceFreshness({
        status: 'protected',
        lastCheckedAt: '2026-04-30T00:00:00Z',
        nowMs: now,
      }).freshness,
    ).toBe('fresh');
  });

  it('keeps historical milestones separate from current state across all scopes and completeness states', () => {
    const mkSg = (
      id: string,
      status: 'protected' | 'protection_lost' | 'needs_recheck' | 'inconclusive' | 'unverified',
      repoRef: string | null = 'demo/billing',
      reason: string | null = null,
    ) => ({
      id,
      holeId: 'H1',
      kind: 'test' as const,
      identifier: 'tests/test_retry.py::test_dup',
      repoRef,
      status,
      reason,
      lastPassAt: null,
      firstMissAt: null,
      lastCheckedAt: '2026-04-30T00:00:00Z',
    });

    const lostCard = buildProtectionClaimCard({
      title: 'Retry capture',
      patchedAt: '2026-04-01T00:00:00Z',
      demonstratedAt: '2026-04-02T00:00:00Z',
      observedAt: '2026-04-03T00:00:00Z',
      challengeRevision: 2,
      evidence: [
        {
          id: 'E1',
          label: 'patched',
          provenance: 'ci_confirmed',
          ref: null,
          recordedAt: '2026-04-01T00:00:00Z',
        },
        {
          id: 'E2',
          label: 'demonstrated',
          provenance: 'ci_confirmed',
          ref: null,
          recordedAt: '2026-04-02T00:00:00Z',
        },
        {
          id: 'E3',
          label: 'observed',
          provenance: 'test_failure',
          ref: null,
          recordedAt: '2026-04-03T00:00:00Z',
        },
      ],
      safeguards: [mkSg('SG1', 'protection_lost', 'demo/billing', 'Tests dropped')],
      latestReplay: {
        path: 'normal',
        provenance: 'ci_confirmed',
        result: 'miss',
        originalOutcome: 'pass',
        overcorrectionOutcome: 'pass',
        correctedOutcome: 'fail',
        recordedAt: '2026-04-30T00:00:00Z',
      },
      nowMs: now,
    });
    expect(lostCard.currentState).toBe('lost');
    expect(lostCard.historicalMilestones).toHaveLength(3);
    expect(lostCard.verificationScope).toBe('normal_build');
    expect(lostCard.originalDefect).toBe('survived');
    expect(lostCard.overcorrection).toBe('survived');
    expect(lostCard.legitimateBehavior).toBe('broken');
    expect(lostCard.evidenceCompleteness).toBe('complete');

    const observedCard = buildProtectionClaimCard({
      title: 'Observed',
      patchedAt: '2026-04-20T00:00:00Z',
      demonstratedAt: '2026-04-21T00:00:00Z',
      observedAt: '2026-04-25T00:00:00Z',
      challengeRevision: 1,
      evidence: [],
      safeguards: [mkSg('SG2', 'protected', 'demo/r')],
      latestReplay: {
        path: 'direct',
        provenance: 'recorded',
        result: 'pass',
        originalOutcome: 'fail',
        overcorrectionOutcome: 'fail',
        correctedOutcome: 'pass',
        recordedAt: '2026-04-29T00:00:00Z',
      },
      nowMs: now,
    });
    expect(observedCard.currentState).toBe('observed');
    expect(observedCard.verificationScope).toBe('recorded');
    expect(observedCard.originalDefect).toBe('rejected');
    expect(observedCard.overcorrection).toBe('rejected');
    expect(observedCard.legitimateBehavior).toBe('preserved');

    const directScope = buildProtectionClaimCard({
      title: 'Direct',
      patchedAt: null,
      demonstratedAt: '2026-04-25T00:00:00Z',
      observedAt: null,
      challengeRevision: 1,
      evidence: [],
      safeguards: [mkSg('SG3', 'protected', null)],
      latestReplay: {
        path: 'direct',
        provenance: 'ci_confirmed',
        result: 'queued',
        originalOutcome: 'unchecked',
        overcorrectionOutcome: 'unchecked',
        correctedOutcome: 'unchecked',
        recordedAt: '2026-04-29T00:00:00Z',
      },
      nowMs: now,
    });
    expect(directScope.currentState).toBe('demonstrated');
    expect(directScope.verificationScope).toBe('direct_run');
    expect(directScope.evidenceCompleteness).toBe('partial');

    const localScope = buildProtectionClaimCard({
      title: 'Local',
      patchedAt: '2026-04-25T00:00:00Z',
      demonstratedAt: null,
      observedAt: null,
      challengeRevision: 1,
      evidence: [],
      safeguards: [mkSg('SG4', 'protected', null)],
      latestReplay: {
        path: 'local',
        provenance: 'attested',
        result: 'pass',
        originalOutcome: 'fail',
        overcorrectionOutcome: 'fail',
        correctedOutcome: 'pass',
        recordedAt: '2026-04-29T00:00:00Z',
      },
      nowMs: now,
    });
    expect(localScope.currentState).toBe('patched');
    expect(localScope.verificationScope).toBe('local_attested');

    const staleInconclusiveProposed = [
      buildProtectionClaimCard({
        title: 'Stale',
        patchedAt: null,
        demonstratedAt: null,
        observedAt: null,
        challengeRevision: null,
        evidence: [
          { id: 'E', label: 'patched', provenance: 'ci_confirmed', ref: null, recordedAt: '2026-04-20T00:00:00Z' },
        ],
        safeguards: [mkSg('S1', 'needs_recheck', null)],
        nowMs: now,
      }),
      buildProtectionClaimCard({
        title: 'Inconclusive',
        patchedAt: null,
        demonstratedAt: null,
        observedAt: null,
        challengeRevision: null,
        evidence: [
          { id: 'E', label: 'patched', provenance: 'attested', ref: null, recordedAt: '2026-04-20T00:00:00Z' },
        ],
        safeguards: [mkSg('S2', 'inconclusive', null)],
        nowMs: now,
      }),
      buildProtectionClaimCard({
        title: 'Proposed',
        patchedAt: null,
        demonstratedAt: null,
        observedAt: null,
        challengeRevision: null,
        evidence: [],
        safeguards: [],
        nowMs: now,
      }),
    ];
    expect(staleInconclusiveProposed[0]!.currentState).toBe('stale');
    expect(staleInconclusiveProposed[0]!.verificationScope).toBe('normal_build');
    expect(staleInconclusiveProposed[1]!.currentState).toBe('inconclusive');
    expect(staleInconclusiveProposed[1]!.verificationScope).toBe('local_attested');
    expect(staleInconclusiveProposed[2]!.currentState).toBe('proposed');
    expect(staleInconclusiveProposed[2]!.verificationScope).toBe('unverified');
    expect(staleInconclusiveProposed[2]!.evidenceCompleteness).toBe('unavailable');
  });
});

describe('Cross-team verification matrix (#2), Decision drift (#9), Dependencies (#4), Timeline (#11), Privacy (#13)', () => {
  it('enforces sharedApproved privacy boundary and redacts commitSha outside viewer projects', () => {
    const matrix = buildCrossTeamVerificationMatrix({
      challengeId: 'CH1',
      challengeRevision: 2,
      areaName: 'billing-retry',
      examples: [
        { label: 'Duplicate retry', sequence: ['A', 'A'], expected: ['A'] },
        { label: 'Split shipment', sequence: ['A', 'B'], expected: ['A', 'B'] },
      ],
      teams: [
        { projectId: 'BILL', teamLabel: 'Billing' },
        { projectId: 'REFUND', teamLabel: 'Refunds' },
        { projectId: 'SECRET', teamLabel: 'SecretTeam' },
      ],
      records: [
        {
          projectId: 'BILL',
          teamLabel: 'Billing',
          exampleIndex: 0,
          outcome: 'passed',
          provenance: 'ci_confirmed',
          challengeRevision: 2,
          verifiedAt: '2026-04-01T00:00:00Z',
          sharedApproved: false,
          commitSha: 'bill123',
        },
        {
          projectId: 'REFUND',
          teamLabel: 'Refunds',
          exampleIndex: 0,
          outcome: 'passed',
          provenance: 'ci_confirmed',
          challengeRevision: 2,
          verifiedAt: '2026-04-01T00:00:00Z',
          sharedApproved: true,
          commitSha: 'refund999',
        },
        {
          projectId: 'SECRET',
          teamLabel: 'SecretTeam',
          exampleIndex: 0,
          outcome: 'failed',
          provenance: 'attested',
          challengeRevision: 2,
          verifiedAt: '2026-04-01T00:00:00Z',
          sharedApproved: false,
          commitSha: 'secret777',
        },
      ],
      viewerAccessibleProjectIds: new Set(['BILL']),
      isDemo: false,
    });

    const row0 = matrix.rows[0]!;
    // Accessible team sees full details including commitSha
    expect(row0.cells[0]).toMatchObject({
      projectId: 'BILL',
      outcome: 'passed',
      viewerCanInspectDetails: true,
      commitSha: 'bill123',
    });
    // Non-accessible team with sharedApproved=true shows outcome but redacts commitSha
    expect(row0.cells[1]).toMatchObject({
      projectId: 'REFUND',
      outcome: 'passed',
      sharedApproved: true,
      viewerCanInspectDetails: false,
      commitSha: null,
    });
    // Non-accessible team with sharedApproved=false is completely hidden as unverified
    expect(row0.cells[2]).toMatchObject({
      projectId: 'SECRET',
      outcome: 'unverified',
      sharedApproved: false,
      viewerCanInspectDetails: false,
      commitSha: null,
    });
  });

  it('classifies Confluence decision drift transiently without false alarms on editorial edits', () => {
    const noPrev = classifyDecisionDrift({
      previousText: null,
      currentText: 'Orders must never duplicate captures.',
      existingExamples: [],
    });
    expect(noPrev.classification).toBe('pending_review');

    const editorial = classifyDecisionDrift({
      previousText: 'Orders must allow split shipment captures independently.',
      currentText: 'Customer orders must allow split shipment captures independently in production.',
      existingExamples: [],
    });
    expect(editorial.classification).toBe('editorial');
    expect(editorial.changedNormativeTerms).toEqual([]);

    const substantiveSplit = classifyDecisionDrift({
      previousText: 'Orders allow only a single capture per order.',
      currentText: 'Orders allow multiple independent split shipment captures per order.',
      existingExamples: [],
    });
    expect(substantiveSplit.classification).toBe('substantive');
    expect(substantiveSplit.proposedExamples).toHaveLength(2);
    expect(substantiveSplit.changedNormativeTerms.length).toBeGreaterThan(0);

    const existing = [{ label: 'Keep existing', sequence: ['X'], expected: ['X'] }];
    const substantiveGenericWithExisting = classifyDecisionDrift({
      previousText: 'Retention cap is 30 days.',
      currentText: 'Retention cap is 90 days.',
      existingExamples: existing,
    });
    expect(substantiveGenericWithExisting.classification).toBe('substantive');
    expect(substantiveGenericWithExisting.proposedExamples).toEqual(existing);

    const substantiveGenericEmpty = classifyDecisionDrift({
      previousText: 'Timeout minimum is 5 seconds.',
      currentText: 'Timeout minimum is 15 seconds.',
      existingExamples: [],
    });
    expect(substantiveGenericEmpty.classification).toBe('substantive');
    expect(substantiveGenericEmpty.proposedExamples).toHaveLength(1);
  });

  it('builds live organizational dependency graph, sorting open work at risk by severity', () => {
    const dep = buildDependencyIntelligence({
      projectId: 'BILL',
      graphAvailable: true,
      graphFallbackNotice: null,
      restrictedCount: 1,
      nearMisses: [
        {
          id: 'NM1',
          consequence: 'Double capture',
          areaName: 'billing-retry',
          safeguardStatus: 'protection_lost',
          isDemo: true,
        },
        {
          id: 'NM2',
          consequence: 'Timeout',
          areaName: 'billing-auth',
          safeguardStatus: 'protected',
          isDemo: false,
        },
      ],
      affectedTeams: [
        {
          projectId: 'REFUND',
          areaName: 'billing-retry',
          directness: 'direct_graph',
          reason: 'Shared ledger contract',
          supportingRecordRef: 'conf:1',
          hasException: true,
          exceptionSummary: 'Split shipment allowed',
          safeguardStatus: 'protected',
          isDemo: true,
        },
        {
          projectId: 'CHECKOUT',
          areaName: 'billing-retry',
          directness: 'area_clue_fallback',
          reason: 'Area clue match',
          supportingRecordRef: null,
          hasException: false,
          exceptionSummary: null,
          safeguardStatus: 'unverified',
          isDemo: false,
        },
      ],
      openWorkItems: [
        {
          issueKey: 'BILL-20',
          summary: 'Unverified change',
          projectId: 'BILL',
          areaName: 'billing-retry',
          directness: 'subscription',
          safeguardStatus: 'unverified',
          supportingRecordRef: null,
          isDemo: false,
        },
        {
          issueKey: 'BILL-10',
          summary: 'Lost protection change',
          projectId: 'BILL',
          areaName: 'billing-retry',
          directness: 'direct_graph',
          safeguardStatus: 'protection_lost',
          supportingRecordRef: 'HOLE1',
          isDemo: true,
        },
        {
          issueKey: 'BILL-15',
          summary: 'Needs recheck change',
          projectId: 'BILL',
          areaName: 'billing-retry',
          directness: 'area_clue_fallback',
          safeguardStatus: 'needs_recheck',
          supportingRecordRef: null,
          isDemo: false,
        },
        {
          issueKey: 'BILL-30',
          summary: 'Protected change',
          projectId: 'BILL',
          areaName: 'billing-auth',
          directness: 'direct_graph',
          safeguardStatus: 'protected',
          supportingRecordRef: null,
          isDemo: false,
        },
      ],
      revisedRules: [
        {
          challengeId: 'CH1',
          revision: 2,
          label: 'Retry capture rule',
          projectId: 'BILL',
          isDemo: true,
        },
      ],
    });

    expect(dep.hasDemoData).toBe(true);

    const fallbackDep = buildDependencyIntelligence({
      projectId: 'BILL',
      graphAvailable: false,
      graphFallbackNotice: "Couldn't check the Teamwork Graph; used Jira data.",
      restrictedCount: 0,
      nearMisses: [
        {
          id: 'NM1',
          consequence: 'Double capture',
          areaName: 'billing-retry',
          safeguardStatus: 'protection_lost',
          isDemo: false,
        },
      ],
      affectedTeams: [],
      openWorkItems: [],
      revisedRules: [],
    });
    expect(fallbackDep.edges.every((e) => e.directness === 'area_clue_fallback')).toBe(true);
    expect(dep.restrictedCount).toBe(1);
    expect(dep.openWorkAtRisk.map((w) => w.issueKey)).toEqual(['BILL-10', 'BILL-15', 'BILL-20']);
    expect(dep.nodes.some((n) => n.kind === 'policy')).toBe(true);
    expect(dep.nodes.some((n) => n.kind === 'revised_rule')).toBe(true);
    expect(dep.edges.some((e) => e.fromId === 'policy:REFUND' && e.toId === 'rule:CH1:r2')).toBe(true);
  });

  it('builds chronological deidentified pattern timeline and privacy inspection summary', () => {
    const tl = buildPatternTimeline({
      projectId: 'BILL',
      faultVectorName: 'Duplicate retry',
      currentStatus: 'protection_lost',
      rawEvents: [
        {
          id: 'e2',
          occurredAt: '2026-02-01T00:00:00Z',
          kind: 'protection_lost',
          title: 'Protection disappeared',
          description: 'Moved out of normal build',
          faultVectorName: 'Duplicate retry',
          defenseLayerName: 'Automated tests',
          safeguardStatusAtPoint: 'protection_lost',
          isDemo: true,
        },
        {
          id: 'e1',
          occurredAt: '2026-01-01T00:00:00Z',
          kind: 'near_miss_confirmed',
          title: 'Near miss confirmed',
          description: 'Caught in review',
          faultVectorName: 'Duplicate retry',
          defenseLayerName: 'Code review',
          safeguardStatusAtPoint: 'unverified',
          isDemo: true,
        },
      ],
    });
    expect(tl.events.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(tl.events[0]!.isCurrent).toBe(false);
    expect(tl.events[1]!.isCurrent).toBe(true);
    expect(tl.historicalMilestones).toEqual([
      { label: 'Protection disappeared', occurredAt: '2026-02-01T00:00:00Z' },
    ]);
    expect(tl.hasDemoData).toBe(true);

    const privInTeam = buildPrivacyInspection({
      viewerInTeam: true,
      accessibleSourcesCount: 4,
      restrictedSourcesCount: 1,
      deidentifiedLessonsCount: 2,
    });
    expect(privInTeam.rows.length).toBe(7);
    expect(privInTeam.viewerAccessSummary).toContain('team-level access');
    expect(privInTeam.viewerAccessSummary).toContain('2 explicitly approved');

    const privOutside = buildPrivacyInspection({
      viewerInTeam: false,
      accessibleSourcesCount: 0,
      restrictedSourcesCount: 3,
      deidentifiedLessonsCount: 0,
    });
    expect(privOutside.viewerAccessSummary).toContain('outside the project team');
    expect(privOutside.viewerAccessSummary).not.toContain('shared lesson');
  });

  it('decodes stored replay steps independently of order, keeps direct separate, marks failed patches/timeouts unchecked, and preserves creation ordering in investigateProtectionLoss', () => {
    const steps = [
      { versionKey: 'original', path: 'normal', patchDidNotApply: false, testsSelected: ['t1'], failedTests: [] },
      { versionKey: 'overcorrection', path: 'normal', patchDidNotApply: false, testsSelected: ['t1'], failedTests: ['t1'] },
      { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: ['t1'], failedTests: [] },
      { versionKey: 'original', path: 'direct', patchDidNotApply: false, testsSelected: ['t2', 't3', 't4'], failedTests: ['t2'] },
      { versionKey: 'overcorrection', path: 'direct', patchDidNotApply: false, testsSelected: ['t2', 't3', 't4'], failedTests: ['t3'] },
      { versionKey: 'corrected', path: 'direct', patchDidNotApply: false, testsSelected: ['t2', 't3', 't4'], failedTests: [] },
    ];
    const forward = decodeStoredReplay({
      perVersion: steps,
      rowPath: 'normal',
      rowResult: 'miss',
      expectedSafeguardTests: ['t1', 't2', 't3', 't4'],
    });
    const reversed = decodeStoredReplay({
      perVersion: [...steps].reverse(),
      rowPath: 'normal',
      rowResult: 'miss',
      expectedSafeguardTests: ['t1', 't2', 't3', 't4'],
    });
    expect(forward).toEqual(reversed);
    expect(forward.normal?.testsSelected).toEqual(['t1']);
    expect(forward.direct?.testsSelected).toEqual(['t2', 't3', 't4']);
    expect(forward.normal?.originalOutcome).toBe('pass');
    expect(forward.direct?.originalOutcome).toBe('fail');

    const patchFail = decodeStoredReplay({
      perVersion: [
        { versionKey: 'original', path: 'normal', patchDidNotApply: true, testsSelected: [], failedTests: [] },
        { versionKey: 'overcorrection', path: 'normal', patchDidNotApply: false, errorOrTimeout: true, testsSelected: [], failedTests: [] },
        { versionKey: 'corrected', path: 'normal', patchDidNotApply: false, testsSelected: ['t1'], failedTests: [] },
      ],
      rowPath: 'normal',
      rowResult: 'inconclusive',
    });
    expect(patchFail.normal?.originalOutcome).toBe('unchecked');
    expect(patchFail.normal?.overcorrectionOutcome).toBe('unchecked');
    expect(patchFail.normal?.correctedOutcome).toBe('pass');
    expect(patchFail.normal?.challengeResult).toBe('inconclusive');

    const queued = decodeStoredReplay({
      perVersion: null,
      rowPath: 'normal',
      rowResult: 'queued',
    });
    expect(queued.normal?.challengeResult).toBe('unevaluated');
    expect(queued.normal?.originalOutcome).toBe('unchecked');

    const local = decodeStoredReplay({
      perVersion: {
        original: { outcome: 'fail', testsSelected: ['t1'] },
        overcorrection: { outcome: 'fail', testsSelected: ['t1'] },
        corrected: { outcome: 'pass', testsSelected: ['t1'] },
      },
      rowPath: 'local',
      rowResult: 'pass',
    });
    expect(local.local?.challengeResult).toBe('pass');
    expect(local.normal).toBeNull();

    const orderedInv = investigateProtectionLoss({
      holeId: '01HOLE_ORDER_TEST_00000001',
      areaName: 'billing',
      faultVectorName: 'retry',
      challengeRevision: 1,
      repairArtifactRef: null,
      isDemo: false,
      revisions: [
        {
          id: 'r2',
          commitSha: 'newer_miss',
          createdAt: '2026-12-14T09:10:00.000Z',
          recordedAt: '2026-12-14T09:12:00.000Z',
          normalBuildPassed: null,
          challengeResult: 'miss',
          path: 'normal',
          testsSelected: ['t1'],
          expectedTests: ['t1'],
          originalOutcome: 'pass',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          explanation: 'newer miss',
          provenance: 'ci_confirmed',
        },
        {
          id: 'r1',
          commitSha: 'older_pass',
          createdAt: '2026-12-14T09:00:00.000Z',
          recordedAt: '2026-12-14T09:20:00.000Z',
          normalBuildPassed: null,
          challengeResult: 'pass',
          path: 'normal',
          testsSelected: ['t1'],
          expectedTests: ['t1'],
          originalOutcome: 'fail',
          overcorrectionOutcome: 'fail',
          correctedOutcome: 'pass',
          explanation: 'older pass finishing late',
          provenance: 'ci_confirmed',
        },
      ],
    });
    expect(orderedInv.revisions.map((r) => r.commitSha)).toEqual(['older_pass', 'newer_miss']);
    expect(orderedInv.transitions).toHaveLength(1);
    expect(orderedInv.transitions[0]?.kind).toBe('lost');
  });
});
