import { describe, expect, it } from 'vitest';
import { runOfflineEvaluation } from './run-rules.js';
import { filterPreChangeKnowledge, runHistoricalBlindValidation } from './historical-blind.js';
import { analyzeImpactStudy } from './study-analyzer.js';

describe('M6 offline evaluation suite', () => {
  it('runs cleanly across 300 threads, 40 diffs, and 20 rule-fix pairs with strong recall and 100% citation guard', () => {
    const res = runOfflineEvaluation();
    expect(res.totalComments).toBe(300);
    expect(res.diffs.total).toBe(40);
    expect(res.ruleFixPairs.total).toBe(20);
    // Stage 1 must achieve high recall on real close calls and skip 100% of plain questions & AI style noise
    expect(res.stage1.tp).toBe(res.realTotal);
    expect(res.stage1.plainQuestionsSkipped).toBe(res.stage1.plainQuestionsTotal);
    expect(res.stage1.aiNoiseSkipped).toBe(res.stage1.aiNoiseTotal);
    // Diff filter catches all 20 risky fixes and rejects all 20 style-only diffs
    expect(res.diffs.tp).toBe(20);
    expect(res.diffs.fp).toBe(0);
    // Citation guard blocks 20/20 fabricated quotes
    expect(res.ruleFixPairs.fabricatedBlocked).toBe(20);
    expect(res.ruleFixPairs.citationGuardPass).toBe(20);
    // Sample exercise verifies same-$60-different-ledger and A,A,A edit
    expect(res.sampleExercise.aabSameTotalDifferentLedger).toBe(true);
    expect(res.sampleExercise.aaaExpectedCount).toBe(1);
    // Historical blind validation is attached with 60 held-out cases and zero leakage
    expect(res.historicalBlind.totalCases).toBe(60);
    expect(res.historicalBlind.leakageViolationsTotal).toBe(0);
  });

  it('enforces strict temporal isolation and compares all 5 baseline arms in historical blind validation', () => {
    const blind = runHistoricalBlindValidation();
    expect(blind.totalCases).toBe(60);
    expect(blind.leakageViolationsTotal).toBe(0);
    expect(blind.cohortCounts).toEqual({
      historical_near_misses: 10,
      fixed_regressions: 10,
      legitimate_exceptions: 10,
      unrelated_changes: 10,
      unseen_projects: 10,
      changed_requirements: 10,
    });
    expect(blind.arms).toHaveLength(5);

    const byArm = new Map(blind.arms.map((a) => [a.arm, a]));
    const full = byArm.get('full_system_verified')!;
    const llmOrg = byArm.get('llm_with_org_context')!;
    const keyword = byArm.get('keyword_search')!;

    expect(full.falseWarningsPer100Changes).toBe(0);
    expect(full.exceptionsRespected).toEqual({ avoided: 10, total: 10 });
    expect(full.protectionLossesDetected).toEqual({ detected: 10, total: 10 });
    expect(full.outdatedGuidanceCaught).toEqual({ caught: 10, total: 10 });
    expect(full.insufficientEvidenceFlagged).toEqual({ flagged: 2, total: 2 });

    // Verified full system beats LLM+org context on replay losses and policy drift
    expect(llmOrg.protectionLossesDetected.detected).toBe(0);
    expect(llmOrg.outdatedGuidanceCaught.caught).toBe(0);
    expect(keyword.falseWarningsPer100Changes).toBeGreaterThan(0);

    // Direct check of temporal leakage filter: records at or after changeTimestamp are excluded
    const mkRec = (id: string, recordedAt: string) => ({
      id,
      recordedAt,
      projectKey: 'BILL',
      area: 'payment-client',
      faultVector: 'retry',
      clues: ['retry'],
      lesson: 'Lesson',
      proposedFix: null,
      hasApprovedException: false,
      exceptionPattern: null,
      safeguardStatus: 'protected' as const,
    });
    const filtered = filterPreChangeKnowledge(
      [
        mkRec('before', '2026-01-01T00:00:00Z'),
        mkRec('same', '2026-02-01T00:00:00Z'),
        mkRec('future', '2026-03-01T00:00:00Z'),
      ],
      '2026-02-01T00:00:00Z',
    );
    expect(filtered.allowed.map((r) => r.id)).toEqual(['before']);
    expect(filtered.withheldFutureCount).toBe(2);
  });

  it('analyzes anonymized impact study sessions honestly and rejects non-anonymized participant codes', () => {
    const empty = analyzeImpactStudy({});
    expect(empty.status).toBe('protocol_ready_no_human_sessions');
    expect(empty.sampleSizes).toEqual({ studyASessions: 0, studyBSessions: 0, studyCSessions: 0 });
    expect(empty.studyA.medianSecondsDelta).toBeNull();
    expect(empty.limitations[0]).toContain('No independent human study sessions');

    const analyzed = analyzeImpactStudy({
      studyVersion: '2026.1',
      studyA: [
        {
          participantCode: 'P01',
          arm: 'ordinary_tools',
          order: 'control_first',
          secondsToDiagnose: 400,
          diagnosedCorrectly: false,
          proposedOvercorrection: true,
          preservedLegitimateException: false,
        },
        {
          participantCode: 'P02',
          arm: 'ordinary_tools',
          order: 'close_call_first',
          secondsToDiagnose: 300,
          diagnosedCorrectly: true,
          proposedOvercorrection: false,
          preservedLegitimateException: true,
        },
        {
          participantCode: 'P01',
          arm: 'close_call',
          order: 'control_first',
          secondsToDiagnose: 120,
          diagnosedCorrectly: true,
          proposedOvercorrection: false,
          preservedLegitimateException: true,
        },
        {
          participantCode: 'P02',
          arm: 'close_call',
          order: 'close_call_first',
          secondsToDiagnose: 100,
          diagnosedCorrectly: true,
          proposedOvercorrection: false,
          preservedLegitimateException: true,
        },
      ],
      studyB: [
        {
          participantCode: 'P03',
          discoveredPriorLessonWithoutDirectContact: true,
          appliedLessonCorrectly: true,
          falseWarningRaised: false,
        },
      ],
      studyC: [
        {
          participantCode: 'P04',
          secondsToFirstInsight: 48,
          completedCoreWorkflow: true,
          understoodProtectionStates: true,
          confusionNotes: ['Wanted a tooltip on stale state'],
        },
      ],
    });
    expect(analyzed.status).toBe('analyzed');
    expect(analyzed.studyA.ordinaryTools.medianSecondsToDiagnose).toBe(350);
    expect(analyzed.studyA.closeCall.medianSecondsToDiagnose).toBe(110);
    expect(analyzed.studyA.medianSecondsDelta).toBe(240);
    expect(analyzed.studyB.discoveredWithoutContact).toBe(1);
    expect(analyzed.studyC.medianSecondsToFirstInsight).toBe(48);
    expect(analyzed.studyC.confusionNotesCount).toBe(1);

    // Reject identifying participant names/emails
    expect(() =>
      analyzeImpactStudy({
        studyB: [
          {
            participantCode: 'alice@example.com',
            discoveredPriorLessonWithoutDirectContact: true,
            appliedLessonCorrectly: true,
            falseWarningRaised: false,
          },
        ],
      }),
    ).toThrow();
  });
});
