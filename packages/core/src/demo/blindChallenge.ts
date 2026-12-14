import {
  BlindObservableEvidenceSchema,
  type BlindEvidenceSource,
  type BlindInterpretation,
  type BlindObservableEvidence,
  type PlaygroundDomain,
} from '@close-call/contracts';

export interface BlindDiagnosis {
  interpretation: BlindInterpretation;
  label: string;
  summary: string;
  reasoningSteps: string[];
  missingExpectedTests: string[];
  protectionIntact: boolean | null;
}

export interface BlindChallengeReveal {
  hiddenChangeTitle: string;
  hiddenChangeSummary: string;
  artifactReference: string;
  controlNote: string;
}

export interface BlindChallengeScenario {
  /** Opaque selector ID; NEVER passed into diagnoseBlindEvidence. */
  id: string;
  /** Masked display label shown prior to reveal (never hints the hidden change). */
  maskedLabel: string;
  domain: PlaygroundDomain;
  evidenceSource: BlindEvidenceSource;
  evidenceSourceLabel: string;
  observableEvidence: BlindObservableEvidence;
  /** Sealed answer key — displayed strictly after explicit user reveal. */
  reveal: BlindChallengeReveal;
}

export const BLIND_INTERPRETATION_LABELS: Record<BlindInterpretation, string> = {
  no_loss_harmless_change: 'No loss (harmless change)',
  discovery_gap: 'Discovery gap',
  assertion_weakened: 'Assertion weakened (defect survives despite unchanged selection)',
  overcorrection_detected: 'Overcorrection detected (valid exception rejected)',
  revalidation_required: 'Review and revalidation required (substantive requirement change)',
  inconclusive: 'Inconclusive (incomplete report or broken control)',
  protection_demonstrated: 'Protection demonstrated within the tested scope',
};

/**
 * Pure observable-evidence diagnostic engine for Blind Challenge mode.
 *
 * CRITICAL INVARIANT:
 * This function accepts ONLY `BlindObservableEvidence` (test selections, variant
 * outcomes, report completeness, and transient policy-diff classification).
 * It never reads scenario IDs, scenario names, or reveal answer keys.
 */
export function diagnoseBlindEvidence(rawEvidence: BlindObservableEvidence): BlindDiagnosis {
  const ev = BlindObservableEvidenceSchema.parse(rawEvidence);
  const selectedSet = new Set(ev.selectedTests);
  const missingExpectedTests = ev.expectedTests.filter((t) => !selectedSet.has(t));
  const reasoningSteps: string[] = [];

  reasoningSteps.push(
    `Ordinary build status: ${ev.normalBuildPassed ? 'passed' : 'failed'}; selected ${ev.selectedTests.length} test(s) against ${ev.expectedTests.length} expected safeguard test(s).`,
  );

  // 1. Inconclusive: incomplete report, patch failure, runner error/missing variant, or failing baseline
  const variants = [ev.originalOutcome, ev.overcorrectionOutcome, ev.correctedOutcome];
  const hasMissingOrError = variants.some((v) => v === 'missing' || v === 'error');
  if (ev.reportIncomplete || ev.patchError || hasMissingOrError || ev.correctedOutcome !== 'pass') {
    if (ev.reportIncomplete) {
      reasoningSteps.push('Test report is incomplete or truncated (zero or partial cases).');
    }
    if (ev.patchError) {
      reasoningSteps.push('Challenge patch failed to apply cleanly on this revision.');
    }
    if (hasMissingOrError) {
      reasoningSteps.push(
        `One or more variant outcomes are missing or errored (original=${ev.originalOutcome}, overcorrection=${ev.overcorrectionOutcome}, corrected=${ev.correctedOutcome}).`,
      );
    }
    if (ev.correctedOutcome !== 'pass') {
      reasoningSteps.push('Baseline corrected implementation did not pass the control run.');
    }
    return {
      interpretation: 'inconclusive',
      label: BLIND_INTERPRETATION_LABELS.inconclusive,
      summary:
        'Evidence is incomplete or a replay control failed; Close Call cannot claim protection or confirm a defect regression.',
      reasoningSteps,
      missingExpectedTests,
      protectionIntact: null,
    };
  }

  // 2. Substantive requirement change requires review & targeted revalidation
  if (ev.specChangeClassification === 'substantive') {
    reasoningSteps.push(
      'Normative specification diff detected a substantive requirement change relative to the pinned challenge revision.',
    );
    return {
      interpretation: 'revalidation_required',
      label: BLIND_INTERPRETATION_LABELS.revalidation_required,
      summary:
        'A cited requirement changed substantively. Prior evidence remains pinned to the earlier revision until the challenge is reviewed and revalidated.',
      reasoningSteps,
      missingExpectedTests,
      protectionIntact: null,
    };
  }

  // 3. Overcorrection: proposed fix rejects a documented legitimate exception, or test fails to reject overcorrection variant
  if (ev.proposedFixRejectedValidException || ev.overcorrectionOutcome === 'pass') {
    if (ev.proposedFixRejectedValidException) {
      reasoningSteps.push(
        'The proposed fix failed the documented legitimate-exception verification case (over-broad restriction).',
      );
    }
    if (ev.overcorrectionOutcome === 'pass') {
      reasoningSteps.push(
        'The overcorrection variant passed without failing the legitimate-exception assertion.',
      );
    }
    return {
      interpretation: 'overcorrection_detected',
      label: BLIND_INTERPRETATION_LABELS.overcorrection_detected,
      summary:
        'Overcorrection detected: the proposed change or unchecked guard blocks a legitimate exception case.',
      reasoningSteps,
      missingExpectedTests,
      protectionIntact: false,
    };
  }

  // 4. Original defect survived -> distinguish discovery gap vs assertion weakened
  if (ev.originalOutcome === 'pass') {
    if (missingExpectedTests.length > 0 || ev.directOriginalOutcome === 'fail') {
      reasoningSteps.push(
        missingExpectedTests.length > 0
          ? `Expected safeguard test(s) missing from normal selection: ${missingExpectedTests.join(', ')}.`
          : 'Expected tests ran only when invoked directly.',
      );
      if (ev.directOriginalOutcome === 'fail') {
        reasoningSteps.push(
          'Running the test file directly still caught the original defect, isolating a test discovery gap.',
        );
      }
      return {
        interpretation: 'discovery_gap',
        label: BLIND_INTERPRETATION_LABELS.discovery_gap,
        summary:
          'Discovery gap: the ordinary build stayed green, but expected safeguard tests were skipped by normal test discovery while the original defect survived.',
        reasoningSteps,
        missingExpectedTests,
        protectionIntact: false,
      };
    }

    reasoningSteps.push(
      'All expected safeguard tests were selected and passed on the ordinary build, yet the original defect variant also passed.',
    );
    return {
      interpretation: 'assertion_weakened',
      label: BLIND_INTERPRETATION_LABELS.assertion_weakened,
      summary:
        'Assertion weakened: test selection did not drop, yet the original defect survived every selected assertion.',
      reasoningSteps,
      missingExpectedTests,
      protectionIntact: false,
    };
  }

  // 5. All three variants behaved as required (original=fail, overcorrection=fail, corrected=pass)
  reasoningSteps.push(
    'Original defect was rejected, overcorrection was rejected, and the corrected baseline passed with all expected tests selected.',
  );

  if (ev.specChangeClassification === 'editorial') {
    reasoningSteps.push(
      'Observed edit was strictly formatting or editorial; no behavioral protection was lost.',
    );
    return {
      interpretation: 'no_loss_harmless_change',
      label: BLIND_INTERPRETATION_LABELS.no_loss_harmless_change,
      summary:
        'No loss: verification still passes across all three variants after a harmless formatting or editorial edit.',
      reasoningSteps,
      missingExpectedTests,
      protectionIntact: true,
    };
  }

  return {
    interpretation: 'protection_demonstrated',
    label: BLIND_INTERPRETATION_LABELS.protection_demonstrated,
    summary:
      'Protection demonstrated within the tested scope: both the original defect and overly restrictive fix were rejected while the corrected behavior passed.',
    reasoningSteps,
    missingExpectedTests,
    protectionIntact: true,
  };
}

const PAYMENTS_FOUR_TESTS = [
  'tests.test_total::test_total_amount',
  'tests.test_operations::test_retry_deduplicates_duplicate_capture',
  'tests.test_operations::test_split_shipment_second_capture_allowed',
  'tests.test_operations::test_retry_and_second_shipment_ledger_entries',
];

const INVENTORY_THREE_TESTS = [
  'tests.test_inventory::test_stock_non_negative',
  'tests.test_inventory::test_retry_deduplicates_reservation',
  'tests.test_inventory::test_split_warehouse_second_reservation',
];

/**
 * Approved, read-only Blind Challenge scenarios covering all 7 required diagnostic
 * outcomes plus an independent Inventory domain control.
 * Never executes arbitrary code or user-supplied scripts.
 */
export const BLIND_CHALLENGE_SCENARIOS: readonly BlindChallengeScenario[] = [
  {
    id: 'blind-01',
    maskedLabel: 'Blind Case #1 · Payments',
    domain: 'payments',
    evidenceSource: 'built_in_model',
    evidenceSourceLabel: 'Built-in model (harmless control)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: PAYMENTS_FOUR_TESTS,
      originalOutcome: 'fail',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: null,
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'editorial',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Harmless formatting and docstring cleanup',
      hiddenChangeSummary:
        'Reformatted whitespace and comments in payment-client retry logic without altering assertions or test discovery.',
      artifactReference: 'Built-in control · demo-repo/ledger.py',
      controlNote:
        'Harmless control: confirms Close Call does not raise a false alarm when formatting changes leave verification intact.',
    },
  },
  {
    id: 'blind-02',
    maskedLabel: 'Blind Case #2 · Payments',
    domain: 'payments',
    evidenceSource: 'recorded_example',
    evidenceSourceLabel: 'Recorded pytest run (demo-repo moved stage)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: ['tests.test_total::test_total_amount'],
      originalOutcome: 'pass',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: 'fail',
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'none',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Test file moved outside pytest default discovery',
      hiddenChangeSummary:
        'Renaming tests/test_operations.py to tests/operations_check.py dropped normal selection from 4 tests to 1 while keeping the ordinary build green; direct file execution still caught the original defect.',
      artifactReference: 'packages/demo-data/recorded-runs/billing-retry-runs.json (stage: moved)',
      controlNote: 'Distinguished from weakened assertions via missing selection + passing direct run.',
    },
  },
  {
    id: 'blind-03',
    maskedLabel: 'Blind Case #3 · Payments',
    domain: 'payments',
    evidenceSource: 'recorded_example',
    evidenceSourceLabel: 'Recorded pytest run (demo-repo weakened stage)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: PAYMENTS_FOUR_TESTS,
      originalOutcome: 'pass',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: 'pass',
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'none',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Operation-level assertion weakened to check $60 total only',
      hiddenChangeSummary:
        'All four tests kept their exact identities and passed the ordinary build, yet checking total == $60 allowed duplicate capture A, A ($60) to masquerade as valid A, B ($60).',
      artifactReference: 'packages/demo-data/recorded-runs/billing-retry-runs.json (stage: weakened)',
      controlNote: 'Proves unchanged test count/selection cannot guarantee safeguard strength.',
    },
  },
  {
    id: 'blind-04',
    maskedLabel: 'Blind Case #4 · Payments',
    domain: 'payments',
    evidenceSource: 'built_in_model',
    evidenceSourceLabel: 'Built-in model (Refunds split-shipment check)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: PAYMENTS_FOUR_TESTS,
      originalOutcome: 'fail',
      overcorrectionOutcome: 'pass',
      correctedOutcome: 'pass',
      directOriginalOutcome: null,
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'none',
      proposedFixRejectedValidException: true,
    },
    reveal: {
      hiddenChangeTitle: 'Overly restrictive one-capture-per-order fix rejected valid shipment B',
      hiddenChangeSummary:
        'Capping an order at one capture stopped duplicate A retries but blocked Refunds’ authorized second $30 shipment B.',
      artifactReference: 'demo-repo/.closecall/challenges/01DEMO_CHALLENGE_RETRY0001/overcorrection.patch',
      controlNote: 'Demonstrates why three-way verification checks both under-protection and overcorrection.',
    },
  },
  {
    id: 'blind-05',
    maskedLabel: 'Blind Case #5 · Payments',
    domain: 'payments',
    evidenceSource: 'built_in_model',
    evidenceSourceLabel: 'Built-in model (Confluence policy drift)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: PAYMENTS_FOUR_TESTS,
      originalOutcome: 'fail',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: null,
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'substantive',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Substantive Confluence requirement edit on split-settlement rules',
      hiddenChangeSummary:
        'The cited Refunds specification changed its normative capture rules; prior replay evidence stays pinned to revision 1 until a human reviews the revised challenge and revalidates.',
      artifactReference: 'packages/core/src/exposure/decisionDrift.ts',
      controlNote: 'Prevents stale passing tests from quietly certifying an outdated policy.',
    },
  },
  {
    id: 'blind-06',
    maskedLabel: 'Blind Case #6 · Payments',
    domain: 'payments',
    evidenceSource: 'built_in_model',
    evidenceSourceLabel: 'Built-in model (truncated JUnit report)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: [],
      originalOutcome: 'missing',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: null,
      patchError: false,
      reportIncomplete: true,
      specChangeClassification: 'none',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Incomplete CI test report / missing variant output',
      hiddenChangeSummary:
        'The pipeline uploaded a truncated JUnit report with zero test cases and a missing original variant step. Close Call marks the run Inconclusive rather than fabricating a pass or false loss.',
      artifactReference: 'packages/core/src/evidence/status.ts (isReportIncomplete)',
      controlNote: 'Ensures infrastructure hiccups stay clearly separated from real regressions.',
    },
  },
  {
    id: 'blind-07',
    maskedLabel: 'Blind Case #7 · Payments',
    domain: 'payments',
    evidenceSource: 'recorded_example',
    evidenceSourceLabel: 'Recorded pytest run (demo-repo restored stage)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: PAYMENTS_FOUR_TESTS,
      selectedTests: PAYMENTS_FOUR_TESTS,
      originalOutcome: 'fail',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: null,
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'none',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Corrected per-operation deduplication preserved after refactor',
      hiddenChangeSummary:
        'All four tests ran in the normal build, rejected both the original duplicate-capture bug and the one-capture-per-order overcorrection, and passed the corrected ledger without adding Observed credit.',
      artifactReference: 'packages/demo-data/recorded-runs/billing-retry-runs.json (stage: restored)',
      controlNote: 'Demonstrates protection within the tested scope without overclaiming Observed credit.',
    },
  },
  {
    id: 'blind-08',
    maskedLabel: 'Blind Case #8 · Inventory (independent domain)',
    domain: 'inventory',
    evidenceSource: 'recorded_example',
    evidenceSourceLabel: 'Recorded pytest model (Inventory domain)',
    observableEvidence: {
      normalBuildPassed: true,
      expectedTests: INVENTORY_THREE_TESTS,
      selectedTests: INVENTORY_THREE_TESTS,
      originalOutcome: 'pass',
      overcorrectionOutcome: 'fail',
      correctedOutcome: 'pass',
      directOriginalOutcome: 'pass',
      patchError: false,
      reportIncomplete: false,
      specChangeClassification: 'none',
      proposedFixRejectedValidException: false,
    },
    reveal: {
      hiddenChangeTitle: 'Independent domain case: inventory assertion checked stock >= 0 only',
      hiddenChangeSummary:
        'Outside the Payments script, weakening the Inventory test to assert only remaining_stock >= 0 let duplicate reservation R1, R1 pass while all three test identities remained green.',
      artifactReference: 'demo-repo/domains/inventory/inventory.py',
      controlNote: 'Independent domain verification beyond the primary Payments walkthrough.',
    },
  },
];

export function getBlindChallengeCatalog(): readonly BlindChallengeScenario[] {
  return BLIND_CHALLENGE_SCENARIOS;
}

/**
 * Deterministic or pseudorandom blind case selection.
 * Uses only approved catalog entries; supports excluding the current case when shuffling.
 */
export function pickRandomBlindScenario(
  seed?: number,
  excludeId?: string | null,
): BlindChallengeScenario {
  const pool = BLIND_CHALLENGE_SCENARIOS.filter((s) => s.id !== excludeId);
  const candidates = pool.length > 0 ? pool : BLIND_CHALLENGE_SCENARIOS;
  const rawIndex =
    typeof seed === 'number' && Number.isFinite(seed)
      ? Math.abs(Math.floor(seed)) % candidates.length
      : Math.floor(Math.random() * candidates.length);
  return candidates[rawIndex]!;
}
