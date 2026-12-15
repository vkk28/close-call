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

export type VariantOutcome = 'pass' | 'fail' | 'unchecked';

export interface DecodedReplayPath {
  path: 'normal' | 'direct' | 'local';
  challengeResult: 'pass' | 'miss' | 'inconclusive' | 'unevaluated';
  testsSelected: string[];
  originalOutcome: VariantOutcome;
  overcorrectionOutcome: VariantOutcome;
  correctedOutcome: VariantOutcome;
  explanation: string;
  recordedNormalBuildPassed: boolean | null;
  recordedOrdinaryTotalCases: number | null;
}

export interface DecodeStoredReplayParams {
  perVersion: unknown;
  rowPath: 'normal' | 'direct' | 'local';
  rowResult: string;
  rowReason?: string | null;
  versionSpecs?: ChallengeVersionSpec[];
  expectedSafeguardTests?: string[];
}

export interface DecodedStoredReplay {
  normal: DecodedReplayPath | null;
  direct: DecodedReplayPath | null;
  local: DecodedReplayPath | null;
}

const DEFAULT_VERSION_SPECS: ChallengeVersionSpec[] = [
  { key: 'original', expect: 'fail', intendedTests: [] },
  { key: 'overcorrection', expect: 'fail', intendedTests: [] },
  { key: 'corrected', expect: 'pass', intendedTests: [] },
];

function normalizeStepInput(raw: unknown): ReplayStepInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const versionKey = rec['versionKey'];
  if (versionKey !== 'original' && versionKey !== 'overcorrection' && versionKey !== 'corrected') {
    return null;
  }
  const path = rec['path'] === 'direct' ? 'direct' : rec['path'] === 'normal' ? 'normal' : null;
  if (!path) return null;
  const testsSelected = Array.isArray(rec['testsSelected'])
    ? rec['testsSelected'].filter((t): t is string => typeof t === 'string')
    : [];
  const failedTests = Array.isArray(rec['failedTests'])
    ? rec['failedTests'].filter((t): t is string => typeof t === 'string')
    : [];
  return {
    versionKey,
    path,
    patchDidNotApply: Boolean(rec['patchDidNotApply']),
    errorOrTimeout: Boolean(rec['errorOrTimeout']),
    testsSelected,
    failedTests,
  };
}

function outcomeFromSteps(
  steps: ReplayStepInput[],
  versionKey: ChallengeVersionKey,
): VariantOutcome {
  const matching = steps.filter((s) => s.versionKey === versionKey);
  if (matching.length !== 1) return 'unchecked';
  const step = matching[0]!;
  if (step.patchDidNotApply || step.errorOrTimeout) return 'unchecked';
  return step.failedTests.length > 0 ? 'fail' : 'pass';
}

function outcomeFromRecordEntry(entry: unknown): VariantOutcome {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'unchecked';
  const rec = entry as Record<string, unknown>;
  if (rec['patchDidNotApply'] === true || rec['errorOrTimeout'] === true) return 'unchecked';
  if (rec['outcome'] === 'pass' || rec['outcome'] === 'fail') return rec['outcome'];
  return 'unchecked';
}

/**
 * Shared single decoder for all stored `replays.per_version` formats:
 * - Bridge `report.replay_result` step arrays (separating `normal` and `direct` steps regardless of order)
 * - Recorded sample runs (`{ perVersion, testsSelected, normalBuildPassed? }`)
 * - Local attested drills (`{ original, overcorrection, corrected }`)
 * - Queued / empty rows (all variants `unchecked`, result `unevaluated`)
 */
export function decodeStoredReplay(params: DecodeStoredReplayParams): DecodedStoredReplay {
  const { perVersion, rowPath, rowResult, rowReason } = params;
  const specs =
    params.versionSpecs && params.versionSpecs.length > 0
      ? params.versionSpecs
      : DEFAULT_VERSION_SPECS;
  const expectedTests = params.expectedSafeguardTests ?? [];
  const isQueued = rowResult === 'queued';

  if (Array.isArray(perVersion)) {
    const steps = perVersion
      .map((item) => normalizeStepInput(item))
      .filter((s): s is ReplayStepInput => s !== null);
    const normalSteps = steps.filter((s) => s.path === 'normal');
    const directSteps = steps.filter((s) => s.path === 'direct');
    const interp = interpretReplayResults({
      versionSpecs: specs,
      expectedSafeguardTests: expectedTests,
      steps,
    });

    let normal: DecodedReplayPath | null = null;
    if (normalSteps.length > 0 || (rowPath === 'normal' && directSteps.length === 0)) {
      const normalTests = Array.from(new Set(normalSteps.flatMap((s) => s.testsSelected))).sort();
      const challengeResult: DecodedReplayPath['challengeResult'] = isQueued
        ? 'unevaluated'
        : normalSteps.length === 0
          ? 'inconclusive'
          : interp.normalOutcome;
      normal = {
        path: 'normal',
        challengeResult,
        testsSelected: normalTests,
        originalOutcome: outcomeFromSteps(normalSteps, 'original'),
        overcorrectionOutcome: outcomeFromSteps(normalSteps, 'overcorrection'),
        correctedOutcome: outcomeFromSteps(normalSteps, 'corrected'),
        explanation: isQueued
          ? 'Replay queued; waiting for normal-build results.'
          : rowReason && rowReason.trim().length > 0
            ? rowReason
            : interp.reason,
        recordedNormalBuildPassed: null,
        recordedOrdinaryTotalCases: null,
      };
    }

    let direct: DecodedReplayPath | null = null;
    if (directSteps.length > 0) {
      const directTests = Array.from(new Set(directSteps.flatMap((s) => s.testsSelected))).sort();
      const directEval = evaluateSinglePath(specs, directSteps);
      const directResult: DecodedReplayPath['challengeResult'] = isQueued
        ? 'unevaluated'
        : directEval.outcome;
      direct = {
        path: 'direct',
        challengeResult: directResult,
        testsSelected: directTests,
        originalOutcome: outcomeFromSteps(directSteps, 'original'),
        overcorrectionOutcome: outcomeFromSteps(directSteps, 'overcorrection'),
        correctedOutcome: outcomeFromSteps(directSteps, 'corrected'),
        explanation:
          directEval.outcome === 'pass'
            ? 'Direct file run rejected both defective variants (diagnostic only; does not prove normal-build discovery).'
            : directEval.reason,
        recordedNormalBuildPassed: null,
        recordedOrdinaryTotalCases: null,
      };
    }

    return { normal, direct, local: null };
  }

  const pv =
    perVersion && typeof perVersion === 'object' && !Array.isArray(perVersion)
      ? (perVersion as Record<string, unknown>)
      : {};
  const recordedPerVer =
    pv['perVersion'] && typeof pv['perVersion'] === 'object' && !Array.isArray(pv['perVersion'])
      ? (pv['perVersion'] as Record<string, unknown>)
      : null;

  const pick = (key: ChallengeVersionKey): VariantOutcome => {
    if (recordedPerVer && key in recordedPerVer) {
      return outcomeFromRecordEntry(recordedPerVer[key]);
    }
    return outcomeFromRecordEntry(pv[key]);
  };

  const testsSelected: string[] = Array.isArray(pv['testsSelected'])
    ? pv['testsSelected'].filter((t): t is string => typeof t === 'string')
    : Array.from(
        new Set(
          (['original', 'overcorrection', 'corrected'] as const).flatMap((key) => {
            const entry = (recordedPerVer?.[key] ?? pv[key]) as { testsSelected?: unknown } | undefined;
            return Array.isArray(entry?.testsSelected)
              ? entry.testsSelected.filter((t): t is string => typeof t === 'string')
              : [];
          }),
        ),
      ).sort();

  const challengeResult: DecodedReplayPath['challengeResult'] = isQueued
    ? 'unevaluated'
    : rowResult === 'pass' || rowResult === 'miss' || rowResult === 'inconclusive'
      ? rowResult
      : 'unevaluated';

  const decoded: DecodedReplayPath = {
    path: rowPath,
    challengeResult,
    testsSelected,
    originalOutcome: pick('original'),
    overcorrectionOutcome: pick('overcorrection'),
    correctedOutcome: pick('corrected'),
    explanation: isQueued
      ? 'Replay queued; waiting for normal-build results.'
      : rowReason && rowReason.trim().length > 0
        ? rowReason
        : 'Replay recorded.',
    recordedNormalBuildPassed:
      typeof pv['normalBuildPassed'] === 'boolean' ? pv['normalBuildPassed'] : null,
    recordedOrdinaryTotalCases:
      typeof pv['ordinaryTotalCases'] === 'number' && Number.isInteger(pv['ordinaryTotalCases']) && pv['ordinaryTotalCases'] >= 0
        ? pv['ordinaryTotalCases']
        : null,
  };

  return {
    normal: rowPath === 'normal' ? decoded : null,
    direct: rowPath === 'direct' ? decoded : null,
    local: rowPath === 'local' ? decoded : null,
  };
}
