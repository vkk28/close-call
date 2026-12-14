import type { ProtectionStatus } from '@close-call/contracts';

export interface SafeguardStatusState {
  status: ProtectionStatus;
  reason: string | null;
  lastPassAt: string | null;
  firstMissAt: string | null;
  lastCheckedAt: string | null;
  previousTotalCases?: number | null;
}

export type SafeguardStatusEvent =
  | {
      type: 'test_report';
      checkedAt: string;
      totalCases: number;
      previousTotalCases: number | null;
      present: boolean;
      passed: boolean;
      hasActiveChallenge: boolean;
    }
  | {
      type: 'replay';
      checkedAt: string;
      normalOutcome: 'pass' | 'miss' | 'inconclusive';
      directOutcome?: 'pass' | 'miss' | 'inconclusive' | null;
      missReason?: string | null;
      inconclusiveReason?: string | null;
    }
  | {
      type: 'dependency_changed';
      checkedAt: string;
      reason: string;
    }
  | {
      type: 'no_runner';
      checkedAt: string;
    };

export interface StatusTransitionOutput {
  next: SafeguardStatusState;
  changed: boolean;
  /** True only when a test was present and passed in main branch report -> Patched (ci_confirmed). */
  earnsPatchedCiConfirmed: boolean;
  /** True only when a full normal-path replay passed -> Demonstrated (ci_confirmed). Never adds Observed. */
  earnsDemonstratedCiConfirmed: boolean;
}

export function isReportIncomplete(totalCases: number, previousTotalCases: number | null): boolean {
  if (totalCases <= 0) return true;
  if (previousTotalCases !== null && previousTotalCases > 0 && totalCases < previousTotalCases * 0.5) {
    return true;
  }
  return false;
}

export function transitionSafeguardStatus(
  current: SafeguardStatusState,
  event: SafeguardStatusEvent,
): StatusTransitionOutput {
  if (event.type === 'no_runner') {
    const next: SafeguardStatusState = {
      ...current,
      status: 'unverified',
      reason: 'No test report source or replay runner connected',
      lastCheckedAt: event.checkedAt,
    };
    return {
      next,
      changed: next.status !== current.status || next.reason !== current.reason,
      earnsPatchedCiConfirmed: false,
      earnsDemonstratedCiConfirmed: false,
    };
  }

  if (event.type === 'dependency_changed') {
    // Do not downgrade protection_lost to needs_recheck on an unrelated edit; keep protection_lost visible!
    const nextStatus: ProtectionStatus =
      current.status === 'protection_lost' ? 'protection_lost' : 'needs_recheck';
    const next: SafeguardStatusState = {
      ...current,
      status: nextStatus,
      reason:
        nextStatus === 'protection_lost'
          ? current.reason
          : event.reason || 'Underlying test, rule, cited page, or check model changed',
      lastCheckedAt: event.checkedAt,
    };
    return {
      next,
      changed: next.status !== current.status || next.reason !== current.reason,
      earnsPatchedCiConfirmed: false,
      earnsDemonstratedCiConfirmed: false,
    };
  }

  if (event.type === 'test_report') {
    // Guard: incomplete report (0 cases or >50% drop) -> inconclusive, NEVER clears an active protection_lost
    if (isReportIncomplete(event.totalCases, event.previousTotalCases)) {
      const keepLost = current.status === 'protection_lost';
      const next: SafeguardStatusState = {
        ...current,
        status: keepLost ? 'protection_lost' : 'inconclusive',
        reason: keepLost ? current.reason : 'test report incomplete',
        lastCheckedAt: event.checkedAt,
      };
      return {
        next,
        changed: next.status !== current.status || next.reason !== current.reason,
        earnsPatchedCiConfirmed: false,
        earnsDemonstratedCiConfirmed: false,
      };
    }

    if (event.present && event.passed) {
      // Guard (section 3.6): clearing protection_lost when a challenge exists requires a passing normal-path replay!
      if ((current.status === 'protection_lost' || current.firstMissAt !== null) && event.hasActiveChallenge) {
        const next: SafeguardStatusState = {
          ...current,
          status: 'protection_lost',
          firstMissAt: current.firstMissAt ?? event.checkedAt,
          reason: 'Test reappeared in normal build; waiting for normal-path replay to clear loss',
          lastPassAt: event.checkedAt,
          lastCheckedAt: event.checkedAt,
          previousTotalCases: event.totalCases,
        };
        return {
          next,
          changed: next.status !== current.status || next.reason !== current.reason,
          earnsPatchedCiConfirmed: true,
          earnsDemonstratedCiConfirmed: false,
        };
      }

      const next: SafeguardStatusState = {
        ...current,
        status: 'protected',
        reason: 'Safeguard test present and passing in normal build',
        firstMissAt: null,
        lastPassAt: event.checkedAt,
        lastCheckedAt: event.checkedAt,
        previousTotalCases: event.totalCases,
      };
      return {
        next,
        changed: next.status !== current.status || next.reason !== current.reason,
        earnsPatchedCiConfirmed: true,
        earnsDemonstratedCiConfirmed: false,
      };
    }

    if (!event.present) {
      // Missing from complete main-branch report after having been present before -> protection_lost
      if (current.lastPassAt !== null || current.status === 'protected') {
        const next: SafeguardStatusState = {
          ...current,
          status: 'protection_lost',
          reason: 'tests not selected in the normal build',
          firstMissAt: current.firstMissAt ?? event.checkedAt,
          lastCheckedAt: event.checkedAt,
          previousTotalCases: event.totalCases,
        };
        return {
          next,
          changed: next.status !== current.status || next.reason !== current.reason,
          earnsPatchedCiConfirmed: false,
          earnsDemonstratedCiConfirmed: false,
        };
      }

      const next: SafeguardStatusState = {
        ...current,
        status: 'unverified',
        reason: 'Safeguard test has not yet appeared in a main-branch test report',
        lastCheckedAt: event.checkedAt,
        previousTotalCases: event.totalCases,
      };
      return {
        next,
        changed: next.status !== current.status || next.reason !== current.reason,
        earnsPatchedCiConfirmed: false,
        earnsDemonstratedCiConfirmed: false,
      };
    }

    // Present in main branch report but failing
    const next: SafeguardStatusState = {
      ...current,
      status: 'inconclusive',
      reason: 'Baseline safeguard test failed on main branch',
      lastCheckedAt: event.checkedAt,
      previousTotalCases: event.totalCases,
    };
    return {
      next,
      changed: next.status !== current.status || next.reason !== current.reason,
      earnsPatchedCiConfirmed: false,
      earnsDemonstratedCiConfirmed: false,
    };
  }

  // event.type === 'replay'
  if (event.normalOutcome === 'inconclusive') {
    // Only a complete normal-path pass may clear protection_lost; inconclusive or direct-only runs must preserve it.
    const keepLost = current.status === 'protection_lost';
    const next: SafeguardStatusState = {
      ...current,
      status: keepLost ? 'protection_lost' : 'inconclusive',
      reason: keepLost ? current.reason : (event.inconclusiveReason ?? 'Replay controls failed'),
      lastCheckedAt: event.checkedAt,
    };
    return {
      next,
      changed: next.status !== current.status || next.reason !== current.reason,
      earnsPatchedCiConfirmed: false,
      earnsDemonstratedCiConfirmed: false,
    };
  }

  if (event.normalOutcome === 'miss') {
    const diagnosis =
      event.missReason ??
      (event.directOutcome === 'pass'
        ? 'tests not selected in the normal build'
        : 'the test no longer catches it');
    const next: SafeguardStatusState = {
      ...current,
      status: 'protection_lost',
      reason: diagnosis,
      firstMissAt: current.firstMissAt ?? event.checkedAt,
      lastCheckedAt: event.checkedAt,
    };
    return {
      next,
      changed: next.status !== current.status || next.reason !== current.reason,
      earnsPatchedCiConfirmed: false,
      earnsDemonstratedCiConfirmed: false,
    };
  }

  // event.normalOutcome === 'pass' -> clears protection_lost & earns Demonstrated (ci_confirmed), NEVER Observed
  const next: SafeguardStatusState = {
    ...current,
    status: 'protected',
    reason: 'Normal-path replay rejected bad versions and passed corrected version',
    lastPassAt: event.checkedAt,
    firstMissAt: null,
    lastCheckedAt: event.checkedAt,
  };
  return {
    next,
    changed: next.status !== current.status || next.reason !== current.reason,
    earnsPatchedCiConfirmed: false,
    earnsDemonstratedCiConfirmed: true,
  };
}
