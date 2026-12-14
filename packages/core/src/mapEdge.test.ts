import { describe, expect, it } from 'vitest';
import { DEFAULT_FAULT_VECTORS, DEFAULT_LAYERS } from '@close-call/contracts';
import {
  aggregateDefenseMap,
  assembleExposureAnswers,
  assertTeamOnlyAccess,
  buildExposureComparisonMessages,
  computeExcludePersonExposure,
  computeRuleCheckVerdict,
  containsNoBlameFields,
  filterConclusionByVisibility,
  isCloseCallVisibleToViewer,
  validateContrastPair,
  type AggregateCloseCallInput,
  type AggregateMapParams,
  type ScoredCaseRun,
} from './index.js';

const layers = DEFAULT_LAYERS.map((layer) => ({
  ...layer,
  id: layer.keyName,
  projectId: 'BILL',
  active: true,
}));
const faultVectors = DEFAULT_FAULT_VECTORS.map((vector) => ({
  ...vector,
  id: vector.keyName,
  projectId: 'BILL',
  active: true,
}));
const vector = 'retry_idempotency';
function save(
  id: string,
  overrides: Partial<AggregateCloseCallInput> = {},
): AggregateCloseCallInput {
  return {
    id,
    areaId: null,
    faultVectorId: vector,
    impactClass: 'money',
    saveLayerId: 'human_review',
    agentAuthored: true,
    aiReviewPassed: null,
    path: [
      { layerId: 'tests', outcome: 'passed' },
      { layerId: 'ai_review', outcome: 'passed' },
      { layerId: 'human_review', outcome: 'stopped' },
    ],
    catcherKey: 'account-1',
    catcherName: 'Test reviewer',
    catcherHidden: false,
    confidential: false,
    isDemo: false,
    demoCatcherName: null,
    ...overrides,
  };
}

function map(overrides: Partial<AggregateMapParams>) {
  return aggregateDefenseMap({
    projectId: 'BILL',
    areaId: null,
    areaName: null,
    windowDays: 90,
    minCellCount: 3,
    minMapCount: 5,
    concentrationThreshold: 0.5,
    layers,
    faultVectors,
    closeCalls: [],
    escapes: [],
    holes: [],
    protectionLostCards: [],
    restrictedCount: 0,
    viewerInTeam: true,
    ...overrides,
  });
}

describe('Defense map with incomplete history', () => {
  it('keeps Users visible with no active layers and reports independent fallback notices', () => {
    const model = map({
      layers: layers.map((l) => ({ ...l, active: false })),
      graphUnavailable: true,
      budgetExhausted: true,
      closeCalls: [save('unassigned', { saveLayerId: null, path: [], catcherKey: null })],
      escapes: [
        { id: 'escape', areaId: null, faultVectorId: vector, hasForeshadowing: true, isDemo: true },
      ],
    });
    expect(model.slices).toEqual([
      expect.objectContaining({ isUsersSlice: true, ordinal: 1, stoppedCount: 1 }),
    ]);
    expect(model.beams).toEqual([]);
    expect(model.notices).toEqual([
      'recorded_only',
      'not_enough_data',
      'graph_unavailable',
      'budget_exhausted',
    ]);
    expect(model.hasDemoData).toBe(true);
    expect(model.totals).toMatchObject({
      recordedCloseCalls: 1,
      incidentsWithForeshadowing: 1,
      aiBlindSpots: 0,
      catchConcentration: null,
      savesByKind: { human: 0, automated: 0, ai: 0, operational: 0 },
    });
  });

  it('counts a blind spot from the path only when AI passed and a later human stopped it', () => {
    const closeCalls = [
      save('missed'),
      save('minor', { impactClass: 'minor' }),
      save('caught', {
        saveLayerId: 'ai_review',
        path: [{ layerId: 'ai_review', outcome: 'stopped' }],
      }),
      save('unassigned', {
        saveLayerId: null,
        path: [{ layerId: 'ai_review', outcome: 'passed' }],
      }),
      save('unknown', { path: [{ layerId: 'human_review', outcome: 'stopped' }] }),
    ];
    expect(map({ closeCalls }).totals).toMatchObject({ aiBlindSpots: 1, agentAuthoredCount: 4 });
    expect(map({ closeCalls, includeMinor: true }).totals).toMatchObject({
      aiBlindSpots: 2,
      agentAuthoredCount: 5,
    });
  });

  it('selects the worst status within each cell while keeping evidence labels independent', () => {
    const evidence = {
      areaId: null,
      faultVectorId: vector,
      layerId: 'tests',
      patchedAt: null,
      demonstratedAt: null,
      observedAt: null,
      isDemo: false,
    };
    const model = map({
      closeCalls: [save('a'), save('b'), save('c')],
      holes: [
        {
          ...evidence,
          id: 'one',
          closeCallId: 'a',
          safeguardStatuses: ['protected', 'needs_recheck'],
        },
        {
          ...evidence,
          id: 'two',
          closeCallId: 'b',
          patchedAt: '2026-09-01',
          demonstratedAt: '2026-09-02',
          safeguardStatuses: ['protection_lost', 'protected'],
        },
        {
          ...evidence,
          id: 'three',
          closeCallId: 'c',
          layerId: 'ai_review',
          observedAt: '2026-09-03',
          safeguardStatuses: ['inconclusive', 'unverified'],
        },
      ],
    });
    const cell = (layer: string) =>
      model.cells.find((c) => c.layerId === layer && c.faultVectorId === vector);
    expect(cell('tests')).toMatchObject({
      protectionStatus: 'protection_lost',
      patchedCount: 1,
      demonstratedCount: 1,
      observedCount: 0,
      openHoleCount: 1,
    });
    expect(cell('ai_review')).toMatchObject({
      protectionStatus: 'inconclusive',
      observedCount: 1,
      patchedCount: 0,
    });
    expect(model.totals.holesByLabel).toEqual({ patched: 1, demonstrated: 1, observed: 1 });
    expect(model.totals.openHoles).toBe(2);
  });

  it('never attributes hidden or confidential records and suppresses review workload outside the team', () => {
    const closeCalls = [
      save('a', { catcherName: '  ' }),
      save('b', { catcherHidden: true }),
      save('c', { confidential: true }),
      save('d', { catcherKey: null }),
    ];
    const inside = map({ closeCalls, topCatcherReviewSharePercent: 45 });
    expect(inside.totals.catchConcentration).toMatchObject({
      topCatcherDisplay: 'one person',
      totalAttributedSaves: 1,
      reviewSharePercent: 45,
      flagged: false,
    });
    const outside = map({ closeCalls, viewerInTeam: false, topCatcherReviewSharePercent: 45 });
    expect(outside.totals.catchConcentration?.reviewSharePercent).toBeNull();
    expect(outside.catchersForExcludeView).toEqual([]);
    expect(JSON.stringify(outside)).not.toMatch(/account-1|Test reviewer/);
    expect(() => assertTeamOnlyAccess(true, 'Exposure')).not.toThrow();
    expect(() => assertTeamOnlyAccess(false, 'Exposure')).toThrow(/restricted/);
    expect(containsNoBlameFields({ lane: { details: [{ introducedBy: 'someone' }] } })).toBe(false);
  });

  it('ignores missing and obsolete layer IDs as evidence of a later defense', () => {
    const result = computeExcludePersonExposure({
      catcherKey: 'account-1',
      catcherDisplay: 'Test reviewer',
      layers,
      faultVectors,
      closeCalls: [
        save('missing', { saveLayerId: null }),
        save('obsolete', { saveLayerId: 'retired' }),
        save('human'),
        save('minor', { saveLayerId: 'staging', impactClass: 'minor' }),
      ],
    });
    expect(result.byFaultVector).toEqual([
      expect.objectContaining({
        savesByCatcher: 3,
        noOtherRecordedDefenseAfter: 1,
        closeCallIds: ['human'],
      }),
    ]);
  });
});

describe('Exposure without reliable evidence', () => {
  const lesson = 'A retry may repeat a payment.';
  const proposedFix = 'Use an operation key.';
  it('distinguishes missing input from unsupported claims and bounds untrusted documents', () => {
    const [system, user] = buildExposureComparisonMessages({
      lesson,
      proposedFix: null,
      sources: [],
    });
    expect(system?.content).toContain('"applies"');
    expect(user?.content).toContain('Proposed fix: NONE');
    expect(user?.content).toContain('No sources retrieved.');
    const [fitSystem, fitUser] = buildExposureComparisonMessages({
      lesson,
      proposedFix,
      fitOnly: true,
      sources: [
        {
          sourceRef: 'page:2',
          title: 'Billing rules',
          updatedAt: null,
          version: null,
          bodyText: 'a'.repeat(6000) + 'private-tail',
        },
      ],
    });
    expect(fitSystem?.content).not.toContain('"applies"');
    expect(fitUser?.content).toContain('VERSION: n/a');
    expect(fitUser?.content).not.toContain('private-tail');
    const manual = assembleExposureAnswers({
      lesson,
      proposedFix,
      sources: [],
      safeguards: [],
      llmResult: null,
    });
    expect(manual.fit).toMatchObject({
      verdict: 'unknown',
      openQuestion: expect.stringContaining('proposed fix'),
    });
    expect(filterConclusionByVisibility(manual.fit, {})).toEqual(manual.fit);
  });

  it('removes both conclusions if the cited source was never fetched', () => {
    const citation = { sourceRef: 'jira:issue:42', quote: 'unavailable passage' };
    const answers = assembleExposureAnswers({
      lesson,
      proposedFix,
      sources: [],
      safeguards: [],
      llmResult: {
        applies: { verdict: 'yes', explanation: 'Unsupported claim', citations: [citation] },
        fit: { verdict: 'conflicts', explanation: 'Unsupported conflict', citations: [citation] },
      },
    });
    expect(answers.applies).toMatchObject({ verdict: 'unknown', citations: [] });
    expect(answers.fit).toMatchObject({ verdict: 'unknown', citations: [] });
    expect(answers.gaps).toHaveLength(2);
    expect(JSON.stringify(answers)).not.toMatch(/Unsupported|unavailable passage/);
    expect(
      isCloseCallVisibleToViewer({
        sourceRefs: [citation.sourceRef],
        linkedJiraIssueRef: null,
        isBitbucketSourced: false,
        isJsmInternalComment: false,
        isCustomerFacingSurface: false,
        isDemo: false,
        visibility: { [citation.sourceRef]: true },
      }),
    ).toEqual({ visible: true, stubText: null });
  });

  it('rejects a missing comparison before a contrast can be accepted', () => {
    expect(
      validateContrastPair({
        examples: [],
        sharedAttributes: {},
        varyingAttribute: 'operation',
        rationaleShared: 'Retry',
      }),
    ).toMatchObject({ valid: false, examples: [] });
  });
});

describe('Reference reviewer comparisons', () => {
  const clear: ScoredCaseRun['baseline'] = {
    status: 'ok',
    flaggedWithDefectAndConsequence: false,
    flaggedAny: false,
    askedClarifyingQuestion: false,
  };
  it('records fewer false alarms and lost questions separately, without claiming a better catch rate', () => {
    const result = computeRuleCheckVerdict([
      {
        caseId: '1',
        category: 'valid_retry',
        expectedBehavior: 'allow',
        baseline: { ...clear, flaggedAny: true },
        draft: clear,
      },
      {
        caseId: '2',
        category: 'ambiguous',
        expectedBehavior: 'ask',
        baseline: { ...clear, askedClarifyingQuestion: true },
        draft: clear,
      },
    ]);
    expect(result.verdict).toBe('no_improvement');
    expect(result.counts.baseline).toMatchObject({
      falseAlarms: 1,
      validTotal: 1,
      appropriateQuestions: 1,
      ambiguousTotal: 1,
    });
    expect(result.counts.draft).toMatchObject({
      falseAlarms: 0,
      validTotal: 1,
      appropriateQuestions: 0,
      ambiguousTotal: 1,
    });
  });
  it('reports an interrupted draft as incomplete rather than a new miss', () => {
    const result = computeRuleCheckVerdict([
      {
        caseId: '1',
        category: 'duplicate_variant',
        expectedBehavior: 'flag',
        baseline: { ...clear, flaggedAny: true, flaggedWithDefectAndConsequence: true },
        draft: { ...clear, status: 'incomplete' },
      },
    ]);
    expect(result.verdict).toBe('incomplete');
    expect(result.counts.draft).toMatchObject({ newMisses: 0, incomplete: 1, catchesTotal: 1 });
  });
});
