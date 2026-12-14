import { describe, expect, it } from 'vitest';
import type { BlindInterpretation, BlindObservableEvidence } from '@close-call/contracts';
import {
  BLIND_CHALLENGE_SCENARIOS,
  diagnoseBlindEvidence,
  getBlindChallengeCatalog,
  pickRandomBlindScenario,
} from './demo/blindChallenge.js';

describe('Package 5 — Blind challenge observable-evidence diagnosis', () => {
  it('diagnoses all 7 required hidden-change outcomes plus the independent inventory domain scenario', () => {
    const expectedById: Record<string, BlindInterpretation> = {
      'blind-01': 'no_loss_harmless_change',
      'blind-02': 'discovery_gap',
      'blind-03': 'assertion_weakened',
      'blind-04': 'overcorrection_detected',
      'blind-05': 'revalidation_required',
      'blind-06': 'inconclusive',
      'blind-07': 'protection_demonstrated',
      'blind-08': 'assertion_weakened',
    };

    const catalog = getBlindChallengeCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(8);
    expect(catalog.some((s) => s.domain === 'inventory')).toBe(true);

    for (const scenario of catalog) {
      const result = diagnoseBlindEvidence(scenario.observableEvidence);
      expect(result.interpretation).toBe(expectedById[scenario.id]);
      expect(result.reasoningSteps.length).toBeGreaterThan(0);
      // Pre-reveal masked labels must never leak the hidden change title
      expect(scenario.maskedLabel.toLowerCase()).not.toContain('weakened');
      expect(scenario.maskedLabel.toLowerCase()).not.toContain('moved');
      expect(scenario.maskedLabel.toLowerCase()).not.toContain('formatting');
    }
  });

  it('depends ONLY on observable evidence (invariant under fixture relabeling and responsive to independent evidence mutations)', () => {
    // 1. Relabeling test: take scenario #3 (weakened assertion) and attach scenario #1's (harmless formatting)
    // metadata/reveal; diagnosis must remain assertion_weakened because ONLY observableEvidence is read.
    const weakened = BLIND_CHALLENGE_SCENARIOS.find((s) => s.id === 'blind-03')!;
    const harmless = BLIND_CHALLENGE_SCENARIOS.find((s) => s.id === 'blind-01')!;
    const relabeled = {
      ...harmless,
      id: 'fake-harmless-label',
      maskedLabel: 'Harmless formatting control',
      observableEvidence: structuredClone(weakened.observableEvidence),
    };
    expect(diagnoseBlindEvidence(relabeled.observableEvidence).interpretation).toBe(
      'assertion_weakened',
    );

    // 2. Independent evidence mutation test: mutate harmless formatting's evidence directly
    const base: BlindObservableEvidence = structuredClone(harmless.observableEvidence);
    expect(diagnoseBlindEvidence(base).interpretation).toBe('no_loss_harmless_change');

    // Drop a test + let original pass -> discovery_gap
    expect(
      diagnoseBlindEvidence({
        ...base,
        selectedTests: [base.expectedTests[0]!],
        originalOutcome: 'pass',
        specChangeClassification: 'none',
      }).interpretation,
    ).toBe('discovery_gap');

    // Keep all tests selected, directOriginalOutcome = fail, originalOutcome = pass -> discovery_gap
    expect(
      diagnoseBlindEvidence({
        ...base,
        originalOutcome: 'pass',
        directOriginalOutcome: 'fail',
        specChangeClassification: 'none',
      }).interpretation,
    ).toBe('discovery_gap');

    // Keep all tests selected, original passes -> assertion_weakened
    expect(
      diagnoseBlindEvidence({
        ...base,
        originalOutcome: 'pass',
        directOriginalOutcome: 'pass',
        specChangeClassification: 'none',
      }).interpretation,
    ).toBe('assertion_weakened');

    // Patch error -> inconclusive
    expect(
      diagnoseBlindEvidence({
        ...base,
        patchError: true,
      }).interpretation,
    ).toBe('inconclusive');

    // Failing corrected baseline -> inconclusive
    expect(
      diagnoseBlindEvidence({
        ...base,
        normalBuildPassed: false,
        correctedOutcome: 'fail',
      }).interpretation,
    ).toBe('inconclusive');

    // Overcorrection passes without proposedFixRejectedValidException flag -> still overcorrection_detected
    expect(
      diagnoseBlindEvidence({
        ...base,
        overcorrectionOutcome: 'pass',
        specChangeClassification: 'none',
      }).interpretation,
    ).toBe('overcorrection_detected');
  });

  it('supports deterministic and random blind case selection while excluding the current case', () => {
    const first = pickRandomBlindScenario(0);
    const second = pickRandomBlindScenario(0, first.id);
    expect(second.id).not.toBe(first.id);
    const fallback = pickRandomBlindScenario(undefined, 'non-existent');
    expect(BLIND_CHALLENGE_SCENARIOS.some((s) => s.id === fallback.id)).toBe(true);
  });
});
