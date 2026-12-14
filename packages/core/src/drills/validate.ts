import crypto from 'node:crypto';
import type {
  ChallengeVersionSpec,
  DrillResultsMap,
  FireDrillOutcome,
} from '@close-call/contracts';

export function generateDrillToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashDrillToken(token);
  return { token, tokenHash };
}

export function hashDrillToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hashPayloadCanonical(value: unknown): string {
  const stable = JSON.stringify(value);
  return crypto.createHash('sha256').update(stable, 'utf8').digest('hex');
}

export function sanitizeDrillExcerpt(raw: string): string {
  // Strip ANSI escape codes & non-printable control chars, cap at 2048 bytes
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/\x1b\[[0-9;]*m/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  const buf = Buffer.from(clean, 'utf8');
  return buf.length <= 2048 ? clean : buf.subarray(0, 2048).toString('utf8');
}

export interface DrillValidationOutcome {
  outcome: FireDrillOutcome;
  failingVersion: string | null;
  reason: string;
}

/**
 * Three-way fire drill validation (section 3.7):
 * - Any error or timeout makes the whole drill `inconclusive`.
 * - Every version must report the EXACT SAME selected test set (sorted).
 * - A version expecting `fail` must fail, with >=1 intended test failing and NO unintended tests failing.
 * - The `corrected` version expecting `pass` must pass with 0 failed tests.
 */
export function validateDrillResults(
  versionSpecs: ChallengeVersionSpec[],
  results: DrillResultsMap,
): DrillValidationOutcome {
  const expectedKeys = versionSpecs.map((v) => v.key);
  if (
    expectedKeys.length !== 3 ||
    new Set(expectedKeys).size !== 3 ||
    versionSpecs.some((spec) =>
      spec.key === 'corrected'
        ? spec.expect !== 'pass'
        : spec.expect !== 'fail' || spec.intendedTests.length === 0,
    )
  ) {
    return {
      outcome: 'inconclusive',
      failingVersion: null,
      reason: 'A drill requires two intended failures and a passing corrected control.',
    };
  }
  for (const key of expectedKeys) {
    if (!results[key]) {
      return {
        outcome: 'inconclusive',
        failingVersion: key,
        reason: `Missing drill result for version "${key}".`,
      };
    }
  }

  // 1. Check errors / timeouts first
  for (const spec of versionSpecs) {
    const res = results[spec.key]!;
    if (res.outcome === 'error' || res.outcome === 'timeout') {
      return {
        outcome: 'inconclusive',
        failingVersion: spec.key,
        reason: `Version "${spec.key}" ended with ${res.outcome}; syntax errors, broken fixtures, and timeouts never earn credit.`,
      };
    }
  }

  // 2. Check identical test selection across all versions
  let referenceSelection: string | null = null;
  for (const spec of versionSpecs) {
    const res = results[spec.key]!;
    const selected = new Set(res.testsSelected);
    if (
      selected.size !== res.testsSelected.length ||
      res.failedTests.some((id) => !selected.has(id))
    ) {
      return {
        outcome: 'inconclusive',
        failingVersion: spec.key,
        reason: 'Invalid test selection or failure outside the selected tests.',
      };
    }
    const sorted = JSON.stringify([...selected].sort());
    if (res.testsSelected.length === 0) {
      return {
        outcome: 'inconclusive',
        failingVersion: spec.key,
        reason: `Version "${spec.key}" selected zero tests.`,
      };
    }
    if (referenceSelection === null) {
      referenceSelection = sorted;
    } else if (sorted !== referenceSelection) {
      return {
        outcome: 'inconclusive',
        failingVersion: spec.key,
        reason: 'Selected test sets differed between versions.',
      };
    }
  }

  // 3. Validate each version against its expected behavior & intended tests
  for (const spec of versionSpecs) {
    const res = results[spec.key]!;
    if (spec.expect === 'pass') {
      if (res.outcome !== 'pass' || res.failedTests.length > 0) {
        return {
          outcome: 'failed',
          failingVersion: spec.key,
          reason: `Expected version "${spec.key}" to pass, but it reported ${res.outcome} (${res.failedTests.join(', ') || 'no failed test IDs'}).`,
        };
      }
    } else {
      // spec.expect === 'fail'
      if (res.outcome !== 'fail' || res.failedTests.length === 0) {
        return {
          outcome: 'failed',
          failingVersion: spec.key,
          reason: `Expected version "${spec.key}" to fail, but it passed undetected.`,
        };
      }
      const intendedSet = new Set(spec.intendedTests);
      const hasIntendedFailure = res.failedTests.some((t) => intendedSet.has(t));
      const unexpectedFailures = res.failedTests.filter((t) => !intendedSet.has(t));
      if (!hasIntendedFailure) {
        return {
          outcome: 'failed',
          failingVersion: spec.key,
          reason: `Version "${spec.key}" failed, but none of the intended assertions failed.`,
        };
      }
      if (unexpectedFailures.length > 0) {
        return {
          outcome: 'failed',
          failingVersion: spec.key,
          reason: `Version "${spec.key}" failed unintended test(s): ${unexpectedFailures.join(', ')}.`,
        };
      }
    }
  }

  return {
    outcome: 'demonstrated',
    failingVersion: null,
    reason: 'All versions matched expected outcomes with identical test selection.',
  };
}
