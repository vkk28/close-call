import { describe, expect, it } from 'vitest';
import type { ChallengeVersionSpec, DrillResultsMap } from '@close-call/contracts';
import { sanitizeDrillExcerpt, validateDrillResults } from './drills/validate.js';
import {
  deriveHoleLabels,
  validateEvidenceEntry,
  type EvidenceRecordInput,
} from './evidence/labels.js';
import {
  transitionSafeguardStatus,
  type SafeguardStatusEvent,
  type SafeguardStatusState,
} from './evidence/status.js';
import { renderGuardrailFormats } from './guardrails/render.js';
import { sanitizeGuardrailText } from './guardrails/sanitize.js';
import { interpretReplayResults, type ReplayStepInput } from './replays/interpret.js';

const earlier = '2026-12-01T00:00:00.000Z';
const checkedAt = '2026-12-02T00:00:00.000Z';
const later = '2026-12-03T00:00:00.000Z';
const protectedState: SafeguardStatusState = {
  status: 'protected',
  reason: null,
  lastPassAt: earlier,
  lastCheckedAt: earlier,
  firstMissAt: null,
};
const report = {
  type: 'test_report',
  checkedAt,
  totalCases: 5,
  previousTotalCases: 10,
  present: true,
  passed: true,
  hasActiveChallenge: true,
} as const;

describe('Safeguard history across repeated reports and replays', () => {
  const cases: [string, SafeguardStatusEvent, SafeguardStatusState['status']][] = [
    ['a complete half-sized report', report, 'protected'],
    ['a smaller report', { ...report, totalCases: 4 }, 'inconclusive'],
    ['a missing test', { ...report, present: false, passed: false }, 'protection_lost'],
    ['a failing baseline', { ...report, passed: false }, 'inconclusive'],
    ['a dependency edit', { type: 'dependency_changed', checkedAt, reason: '' }, 'needs_recheck'],
    ['a passing replay', { type: 'replay', checkedAt, normalOutcome: 'pass' }, 'protected'],
    [
      'a broken control',
      { type: 'replay', checkedAt, normalOutcome: 'inconclusive' },
      'inconclusive',
    ],
    [
      'a discovery miss',
      { type: 'replay', checkedAt, normalOutcome: 'miss', directOutcome: 'pass' },
      'protection_lost',
    ],
  ];
  it.each(cases)('refreshes the timestamp without a second change for %s', (_, event, expected) => {
    const first = transitionSafeguardStatus(protectedState, event);
    expect(first.changed).toBe(true);
    expect(first.next.status).toBe(expected);
    const repeat = transitionSafeguardStatus(first.next, { ...event, checkedAt: later });
    expect(repeat.changed).toBe(false);
    expect(repeat.next).toMatchObject({
      status: expected,
      reason: first.next.reason,
      lastCheckedAt: later,
      firstMissAt: expected === 'protection_lost' ? checkedAt : null,
    });
    expect(repeat.earnsPatchedCiConfirmed).toBe(
      event.type === 'test_report' && expected === 'protected',
    );
    expect(repeat.earnsDemonstratedCiConfirmed).toBe(
      event.type === 'replay' && expected === 'protected',
    );
  });

  it('preserves a known loss when a test reappears without a normal replay, even for an undated loss', () => {
    const result = transitionSafeguardStatus(
      { ...protectedState, status: 'protection_lost' },
      report,
    );
    expect(result).toMatchObject({
      next: { status: 'protection_lost', firstMissAt: checkedAt, lastPassAt: checkedAt },
      earnsPatchedCiConfirmed: true,
      earnsDemonstratedCiConfirmed: false,
    });
  });

  it('keeps specific dependency and control failures distinguishable', () => {
    const edited = transitionSafeguardStatus(protectedState, {
      type: 'dependency_changed',
      checkedAt,
      reason: 'Rule changed',
    });
    expect(edited.next.reason).toBe('Rule changed');
    const replay = transitionSafeguardStatus(edited.next, {
      type: 'replay',
      checkedAt: later,
      normalOutcome: 'inconclusive',
      inconclusiveReason: 'Control timed out',
    });
    expect(replay.next).toMatchObject({ reason: 'Control timed out', lastPassAt: earlier });
  });

  it('never allows an inconclusive replay or incomplete test report to clear an active protection_lost alert', () => {
    const lostState: SafeguardStatusState = {
      status: 'protection_lost',
      reason: 'assertion weakened — every expected test ran, yet the defect passed undetected',
      lastPassAt: earlier,
      firstMissAt: checkedAt,
      lastCheckedAt: checkedAt,
      previousTotalCases: 4,
    };
    const incReplay = transitionSafeguardStatus(lostState, {
      type: 'replay',
      checkedAt: later,
      normalOutcome: 'inconclusive',
      inconclusiveReason: 'Patch did not apply cleanly for version "original".',
    });
    expect(incReplay.next.status).toBe('protection_lost');
    expect(incReplay.next.firstMissAt).toBe(checkedAt);
    expect(incReplay.next.reason).toContain('assertion weakened');

    const incReport = transitionSafeguardStatus(lostState, {
      type: 'test_report',
      checkedAt: later,
      totalCases: 0,
      previousTotalCases: 4,
      present: false,
      passed: false,
      hasActiveChallenge: true,
    });
    expect(incReport.next.status).toBe('protection_lost');
    expect(incReport.next.firstMissAt).toBe(checkedAt);

    // Explicit missReason is preserved on protection_lost transitions
    const weakened = transitionSafeguardStatus(protectedState, {
      type: 'replay',
      checkedAt: later,
      normalOutcome: 'miss',
      missReason: 'assertion weakened — every expected test ran, yet the defect passed undetected',
    });
    expect(weakened.next.status).toBe('protection_lost');
    expect(weakened.next.reason).toContain('assertion weakened');
  });
});

describe('Independent evidence labels', () => {
  const entry: EvidenceRecordInput = {
    id: 'e1',
    holeId: 'h1',
    safeguardId: 's1',
    label: 'patched',
    provenance: 'ci_confirmed',
    ref: null,
    recordedAt: checkedAt,
  };

  it('requires a registered test for observed failures and actual distribution for patched rules', () => {
    const failure = { ...entry, label: 'observed', provenance: 'test_failure' } as const;
    expect(validateEvidenceEntry({ ...failure, safeguardId: null }).valid).toBe(false);
    expect(validateEvidenceEntry(failure).valid).toBe(true);
    const rule = { ...entry, safeguardKind: 'rule' } as const;
    expect(validateEvidenceEntry(rule).valid).toBe(false);
    expect(validateEvidenceEntry({ ...rule, provenance: 'served' }).valid).toBe(true);
    expect(validateEvidenceEntry({ ...rule, provenance: 'repo_file' }).valid).toBe(true);
  });

  it('excludes unconfirmed attestations and mismatched provenance even when they are the only records', () => {
    const labels = deriveHoleLabels([
      { ...entry, label: 'demonstrated', provenance: 'attested', humanConfirmed: false },
      { ...entry, id: 'e2', label: 'observed', provenance: 'recorded' },
    ]);
    expect(labels).toEqual({
      activeLabels: [],
      patchedAt: null,
      demonstratedAt: null,
      observedAt: null,
      provenancesByLabel: { patched: [], demonstrated: [], observed: [] },
    });
  });

  it('keeps the latest date per label and deduplicates provenance despite out-of-order delivery', () => {
    const demonstrated = {
      ...entry,
      label: 'demonstrated',
      provenance: 'attested',
      humanConfirmed: true,
    } as const;
    const observed = { ...entry, label: 'observed', provenance: 'test_failure' } as const;
    const history = [entry, demonstrated, observed].flatMap((record, i) =>
      [checkedAt, later, earlier].map((at, j) => ({ ...record, id: 'e' + i + j, recordedAt: at })),
    );
    expect(deriveHoleLabels(history)).toEqual({
      patchedAt: later,
      demonstratedAt: later,
      observedAt: later,
      activeLabels: ['patched', 'demonstrated', 'observed'],
      provenancesByLabel: {
        patched: ['ci_confirmed'],
        demonstrated: ['attested'],
        observed: ['test_failure'],
      },
    });
  });
});

const versionSpecs: ChallengeVersionSpec[] = [
  { key: 'original', expect: 'fail', intendedTests: ['retry'] },
  { key: 'overcorrection', expect: 'fail', intendedTests: ['split'] },
  { key: 'corrected', expect: 'pass', intendedTests: [] },
];
const testsSelected = ['retry', 'split'];
const valid: DrillResultsMap = {
  original: { testsSelected, failedTests: ['retry'], outcome: 'fail', excerpt: '' },
  overcorrection: {
    testsSelected: ['split', 'retry'],
    failedTests: ['split'],
    outcome: 'fail',
    excerpt: '',
  },
  corrected: { testsSelected, failedTests: [], outcome: 'pass', excerpt: '' },
};

describe('Drill controls and replay diagnoses', () => {
  it('strips terminal controls from a short excerpt and preserves line breaks', () => {
    expect(sanitizeDrillExcerpt('\x1b[31mfailed\x1b[0m\x00\nretry')).toBe('failed\nretry');
  });

  it('distinguishes missing results from empty selection and from a valid permutation', () => {
    const partial = { corrected: valid.corrected, original: valid.original };
    expect(validateDrillResults(versionSpecs, partial as DrillResultsMap)).toMatchObject({
      outcome: 'inconclusive',
      failingVersion: 'overcorrection',
      reason: expect.stringMatching(/Missing/),
    });
    expect(
      validateDrillResults(versionSpecs, {
        ...valid,
        corrected: { ...valid.corrected, testsSelected: [] },
      }),
    ).toMatchObject({
      outcome: 'inconclusive',
      failingVersion: 'corrected',
      reason: expect.stringMatching(/zero/),
    });
    expect(validateDrillResults(versionSpecs, valid).outcome).toBe('demonstrated');
  });

  it('rejects unrelated failures whether or not the intended assertion also fails', () => {
    for (const failedTests of [['split'], ['retry', 'split']]) {
      expect(
        validateDrillResults(versionSpecs, {
          ...valid,
          original: { ...valid.original, failedTests },
        }),
      ).toMatchObject({
        outcome: 'failed',
        failingVersion: 'original',
        reason: expect.stringMatching(
          failedTests.length === 1 ? /none of the intended/ : /unintended/,
        ),
      });
    }
    expect(
      validateDrillResults(versionSpecs, {
        ...valid,
        corrected: { ...valid.corrected, outcome: 'fail' },
      }),
    ).toMatchObject({
      outcome: 'failed',
      failingVersion: 'corrected',
      reason: expect.stringMatching(/no failed test IDs/),
    });
  });

  const steps: ReplayStepInput[] = versionSpecs.map(({ key }) => ({
    versionKey: key,
    path: 'normal',
    patchDidNotApply: false,
    testsSelected,
    failedTests: key === 'original' ? [] : valid[key].failedTests,
  }));
  const replay = (input: ReplayStepInput[]) =>
    interpretReplayResults({ versionSpecs, steps: input, expectedSafeguardTests: testsSelected });

  it('reports a missing variant as inconclusive, not a miss', () => {
    expect(replay(steps.slice(1))).toMatchObject({
      result: 'inconclusive',
      directOutcome: null,
      reason: expect.stringContaining('original'),
    });
  });

  it('distinguishes an unconfirmed miss from a test failing to catch the fault on both paths', () => {
    expect(replay(steps)).toMatchObject({
      result: 'miss',
      directOutcome: null,
      reason: expect.stringContaining('passed undetected'),
      selectionDiff: { missing: [] },
    });
    const direct = steps.map((step) => ({ ...step, path: 'direct' as const }));
    expect(replay([...steps, ...direct])).toMatchObject({
      result: 'miss',
      directOutcome: 'miss',
      reason: 'the test no longer catches it',
    });
  });
});

describe('Guardrail output boundaries', () => {
  it('measures the body before adding a single authoritative citation and validates the tag', () => {
    const body = 'a'.repeat(300);
    const result = sanitizeGuardrailText(body + ' When you flag this, cite [CC-R9].', 'CC-R5');
    expect(result.ok).toBe(true);
    expect(result.sanitizedText).toBe(body + '. When you flag this, cite [CC-R5].');
    expect(sanitizeGuardrailText(body + 'b', 'CC-R5').ok).toBe(false);
    expect(sanitizeGuardrailText(' \t\n ', 'CC-R5').ok).toBe(false);
    expect(sanitizeGuardrailText('Keep retries safe.', 'CC-R5\nextra').ok).toBe(false);
  });

  it('does not let a citation by itself count as a rule body', () => {
    expect(sanitizeGuardrailText('When you flag this, cite [CC-R4].', 'CC-R5')).toMatchObject({
      ok: false,
      violations: ['Rule text cannot be empty.'],
    });
  });

  it('gives area-wide instructions the same default scope in every export format', () => {
    const text = 'Check retries. When you flag this, cite [CC-R5].';
    const rendered = renderGuardrailFormats({
      tag: 'CC-R5',
      areaName: 'Payments',
      paths: [],
      text,
    });
    for (const format of Object.values(rendered)) {
      expect(format).toContain('**/*');
      expect(format).toContain(text);
    }
    expect(rendered.coderabbitYaml).toContain('path: "**/*"');
  });
});
