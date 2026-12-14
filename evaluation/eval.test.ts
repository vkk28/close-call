import fs from 'node:fs';
import path from 'node:path';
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

  it('analyzes anonymized impact study sessions honestly and handles edge cases, incomplete pairs, timeouts, duplicates, and invalid IDs', () => {
    // 1. Empty input & shipped empty study-kit template retain protocol_ready_no_human_sessions
    const empty = analyzeImpactStudy({});
    expect(empty.status).toBe('protocol_ready_no_human_sessions');
    expect(empty.sampleSizes).toEqual({
      studyASessions: 0,
      studyACompletePairs: 0,
      studyAIncompleteParticipants: 0,
      studyBSessions: 0,
      studyCSessions: 0,
    });
    expect(empty.studyA.medianSecondsDelta).toBeNull();
    expect(empty.studyA.pairedComparison.completePairs).toBe(0);
    expect(empty.limitations[0]).toContain('No independent human study sessions');

    const templateJson = JSON.parse(
      fs.readFileSync(path.resolve('docs/study-kit/anonymized-template.json'), 'utf8'),
    ) as unknown;
    expect(analyzeImpactStudy(templateJson).status).toBe('protocol_ready_no_human_sessions');

    // 2. Valid anonymized synthetic fixture (kept strictly in test code, never mixed with real sessions)
    // Includes: 2 complete pairs (P01, P02), 1 incomplete participant (P05 control-only timed out),
    // 1 wrong non-timed-out answer (P01 control), 1 secondary-outcome check, and 1 Study B MCP amendment.
    const analyzed = analyzeImpactStudy({
      studyVersion: '2026.2',
      studyA: [
        {
          participantCode: 'P01',
          arm: 'ordinary_tools',
          order: 'control_first',
          taskId: 'billing_retry',
          secondsToDiagnose: 400,
          diagnosedCorrectly: false,
          proposedOvercorrection: true,
          preservedLegitimateException: false,
        },
        {
          participantCode: 'P02',
          arm: 'ordinary_tools',
          order: 'close_call_first',
          taskId: 'inventory_reservation',
          secondsToDiagnose: 300,
          diagnosedCorrectly: true,
          proposedOvercorrection: false,
          preservedLegitimateException: true,
        },
        {
          participantCode: 'P01',
          arm: 'close_call',
          order: 'control_first',
          taskId: 'inventory_reservation',
          secondsToDiagnose: 120,
          diagnosedCorrectly: true,
          proposedOvercorrection: false,
          preservedLegitimateException: true,
        },
        {
          participantCode: 'P02',
          arm: 'close_call',
          order: 'close_call_first',
          taskId: 'billing_retry',
          secondsToDiagnose: 100,
          diagnosedCorrectly: true,
          proposedOvercorrection: false,
          preservedLegitimateException: true,
        },
        {
          participantCode: 'P05',
          arm: 'ordinary_tools',
          order: 'control_first',
          taskId: 'billing_retry',
          secondsToDiagnose: 600,
          timedOut: true,
          diagnosedCorrectly: false,
          proposedOvercorrection: false,
          preservedLegitimateException: false,
        },
      ],
      studyB: [
        {
          participantCode: 'P03',
          mcpAvailable: true,
          secondsToComplete: 210,
          discoveredPriorLessonWithoutDirectContact: true,
          appliedLessonCorrectly: true,
          falseWarningRaised: false,
        },
        {
          participantCode: 'P06',
          mcpAvailable: false,
          protocolAmendmentId: 'AMEND-B1-NO-MCP',
          secondsToComplete: 320,
          discoveredPriorLessonWithoutDirectContact: true,
          appliedLessonCorrectly: false,
          falseWarningRaised: true,
        },
      ],
      studyC: [
        {
          participantCode: 'P04',
          secondsToFirstInsight: 48,
          completedCoreWorkflow: true,
          understoodProtectionStates: true,
          confusionNotes: ['Wanted a tooltip on stale state'],
          quotePublicationConsent: false,
        },
      ],
    });
    expect(analyzed.status).toBe('analyzed');
    // Overall arm denominators keep P05's incomplete timed-out attempt (3 control, 2 close_call)
    expect(analyzed.studyA.ordinaryTools.n).toBe(3);
    expect(analyzed.studyA.ordinaryTools.timedOutCount).toBe(1);
    expect(analyzed.studyA.ordinaryTools.wrongAnswers).toBe(1);
    expect(analyzed.studyA.ordinaryTools.diagnosedCorrectly).toBe(1);
    expect(analyzed.studyA.ordinaryTools.secondaryCorrectMechanismAndPreservedException).toBe(1);
    expect(analyzed.studyA.ordinaryTools.medianSecondsToDiagnose).toBe(400);

    expect(analyzed.studyA.closeCall.n).toBe(2);
    expect(analyzed.studyA.closeCall.medianSecondsToDiagnose).toBe(110);
    expect(analyzed.studyA.closeCall.secondaryCorrectMechanismAndPreservedException).toBe(2);
    expect(analyzed.studyA.medianSecondsDelta).toBe(290);

    // Paired comparison excludes incomplete P05 from paired delta while listing P05 transparently
    expect(analyzed.studyA.pairedComparison.completePairs).toBe(2);
    expect(analyzed.studyA.pairedComparison.incompleteParticipants).toEqual(['P05']);
    expect(analyzed.studyA.pairedComparison.orderBalance).toEqual({
      control_first: 1,
      close_call_first: 1,
    });
    // Paired time deltas: P01 (400-120=280), P02 (300-100=200) -> median 240
    expect(analyzed.studyA.pairedComparison.medianPairedSecondsDelta).toBe(240);
    expect(analyzed.studyA.pairedComparison.controlSecondarySuccess).toBe(1);
    expect(analyzed.studyA.pairedComparison.closeCallSecondarySuccess).toBe(2);

    expect(analyzed.studyB.n).toBe(2);
    expect(analyzed.studyB.mcpUnavailableCount).toBe(1);
    expect(analyzed.studyB.falseWarnings).toBe(1);
    expect(analyzed.studyC.medianSecondsToFirstInsight).toBe(48);
    expect(analyzed.studyC.confusionNotesCount).toBe(1);
    expect(analyzed.studyC.publishableQuoteConsentCount).toBe(0);
    expect(analyzed.limitations.some((l) => l.includes('incomplete pairs (P05)'))).toBe(true);
    expect(analyzed.limitations.some((l) => l.includes('protocol amendment without external MCP'))).toBe(true);

    // 3. Reject invalid identifiers (emails, names, bad format)
    for (const badId of ['alice@example.com', 'Alice Smith', 'P1', 'P12345', '']) {
      expect(() =>
        analyzeImpactStudy({
          studyB: [
            {
              participantCode: badId,
              discoveredPriorLessonWithoutDirectContact: true,
              appliedLessonCorrectly: true,
              falseWarningRaised: false,
            },
          ],
        }),
      ).toThrow();
    }

    // 4. Reject duplicate participant records (Study A arm, Study A task, Study B, Study C)
    expect(() =>
      analyzeImpactStudy({
        studyA: [
          {
            participantCode: 'P01',
            arm: 'close_call',
            order: 'control_first',
            secondsToDiagnose: 100,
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
        ],
      }),
    ).toThrow(/Duplicate Study A record/);

    expect(() =>
      analyzeImpactStudy({
        studyA: [
          {
            participantCode: 'P01',
            arm: 'ordinary_tools',
            order: 'control_first',
            taskId: 'billing_retry',
            secondsToDiagnose: 200,
            diagnosedCorrectly: true,
            proposedOvercorrection: false,
            preservedLegitimateException: true,
          },
          {
            participantCode: 'P01',
            arm: 'close_call',
            order: 'control_first',
            taskId: 'billing_retry',
            secondsToDiagnose: 100,
            diagnosedCorrectly: true,
            proposedOvercorrection: false,
            preservedLegitimateException: true,
          },
        ],
      }),
    ).toThrow(/Duplicate Study A task assignment/);

    expect(() =>
      analyzeImpactStudy({
        studyB: [
          {
            participantCode: 'P03',
            discoveredPriorLessonWithoutDirectContact: true,
            appliedLessonCorrectly: true,
            falseWarningRaised: false,
          },
          {
            participantCode: 'P03',
            discoveredPriorLessonWithoutDirectContact: false,
            appliedLessonCorrectly: false,
            falseWarningRaised: true,
          },
        ],
      }),
    ).toThrow(/Duplicate Study B record/);

    expect(() =>
      analyzeImpactStudy({
        studyC: [
          {
            participantCode: 'P04',
            secondsToFirstInsight: 40,
            completedCoreWorkflow: true,
            understoodProtectionStates: true,
          },
          {
            participantCode: 'P04',
            secondsToFirstInsight: 50,
            completedCoreWorkflow: true,
            understoodProtectionStates: true,
          },
        ],
      }),
    ).toThrow(/Duplicate Study C record/);

    // 5. Reject impossible timeout/time-limit combinations and undocumented MCP-absent Study B runs
    expect(() =>
      analyzeImpactStudy({
        studyA: [
          {
            participantCode: 'P09',
            arm: 'ordinary_tools',
            order: 'control_first',
            secondsToDiagnose: 700,
            timedOut: true,
            diagnosedCorrectly: false,
            proposedOvercorrection: false,
            preservedLegitimateException: false,
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      analyzeImpactStudy({
        studyA: [
          {
            participantCode: 'P09',
            arm: 'ordinary_tools',
            order: 'control_first',
            secondsToDiagnose: 600,
            timedOut: true,
            diagnosedCorrectly: true,
            proposedOvercorrection: false,
            preservedLegitimateException: false,
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      analyzeImpactStudy({
        studyB: [
          {
            participantCode: 'P08',
            mcpAvailable: false,
            discoveredPriorLessonWithoutDirectContact: true,
            appliedLessonCorrectly: true,
            falseWarningRaised: false,
          },
        ],
      }),
    ).toThrow();
  });
});
