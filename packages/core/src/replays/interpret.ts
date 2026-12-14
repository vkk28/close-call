import type {
  ChallengeVersionKey,
  ChallengeVersionSpec,
  DrillResultsMap,
  ReplayResult,
} from '@close-call/contracts';
import { validateDrillResults } from '../drills/validate.js';

export interface ReplayStepInput {
  versionKey: ChallengeVersionKey;
  path: 'normal' | 'direct';
  patchDidNotApply: boolean;
  errorOrTimeout?: boolean;
  testsSelected: string[];
  failedTests: string[];
}

export interface ReplayInterpretation {
  result: Exclude<ReplayResult, 'queued'>;
  normalOutcome: 'pass' | 'miss' | 'inconclusive';
  directOutcome: 'pass' | 'miss' | 'inconclusive' | null;
  reason: string;
  selectionDiff: {
    expected: string[];
    selected: string[];
    missing: string[];
  };
}

function evaluateSinglePath(
  specs: ChallengeVersionSpec[],
  steps: ReplayStepInput[],
): { outcome: 'pass' | 'miss' | 'inconclusive'; reason: string } {
  if (new Set(steps.map((s) => s.versionKey)).size !== steps.length) {
    return { outcome: 'inconclusive', reason: 'Duplicate replay step for a version.' };
  }
  for (const s of steps) {
    if (s.patchDidNotApply) {
      return {
        outcome: 'inconclusive',
        reason: `Patch did not apply cleanly for version "${s.versionKey}".`,
      };
    }
    if (s.errorOrTimeout) {
      return {
        outcome: 'inconclusive',
        reason: `Step error or timeout on version "${s.versionKey}".`,
      };
    }
  }

  const map: Partial<DrillResultsMap> = {};
  for (const s of steps) {
    map[s.versionKey] = {
      testsSelected: s.testsSelected,
      outcome: s.failedTests.length > 0 ? 'fail' : 'pass',
      failedTests: s.failedTests,
      excerpt: '',
    };
  }

  // Control check: corrected version must pass (section 3.8)
  const correctedStep = steps.find((s) => s.versionKey === 'corrected');
  if (!correctedStep || correctedStep.failedTests.length > 0) {
    return {
      outcome: 'inconclusive',
      reason: 'Baseline corrected version did not pass.',
    };
  }

  const drillEval = validateDrillResults(specs, map as DrillResultsMap);
  if (drillEval.outcome === 'demonstrated') {
    return { outcome: 'pass', reason: drillEval.reason };
  }
  if (drillEval.outcome === 'inconclusive') {
    return { outcome: 'inconclusive', reason: drillEval.reason };
  }
  return { outcome: 'miss', reason: drillEval.reason };
}

export function interpretReplayResults(params: {
  versionSpecs: ChallengeVersionSpec[];
  expectedSafeguardTests: string[];
  steps: ReplayStepInput[];
}): ReplayInterpretation {
  const normalSteps = params.steps.filter((s) => s.path === 'normal');
  const directSteps = params.steps.filter((s) => s.path === 'direct');

  const normalSelected = Array.from(
    new Set(normalSteps.flatMap((s) => s.testsSelected)),
  ).sort();
  const expectedSorted = [...params.expectedSafeguardTests].sort();
  const selectedSet = new Set(normalSelected);
  const missing = expectedSorted.filter((t) => !selectedSet.has(t));

  const normalEval = evaluateSinglePath(params.versionSpecs, normalSteps);
  const directEval =
    directSteps.length > 0 ? evaluateSinglePath(params.versionSpecs, directSteps) : null;

  let reason = normalEval.reason;
  if (normalEval.outcome === 'miss') {
    if (directEval?.outcome === 'pass') {
      reason = 'tests not selected in the normal build';
    } else if (directEval?.outcome === 'miss') {
      reason = 'the test no longer catches it';
    } else if (missing.length > 0) {
      reason = 'tests not selected in the normal build';
    } else if (expectedSorted.length > 0 && missing.length === 0) {
      reason = 'assertion weakened — every expected test ran, yet the defect passed undetected';
    }
  }

  return {
    result: normalEval.outcome,
    normalOutcome: normalEval.outcome,
    directOutcome: directEval ? directEval.outcome : null,
    reason,
    selectionDiff: {
      expected: expectedSorted,
      selected: normalSelected,
      missing,
    },
  };
}
