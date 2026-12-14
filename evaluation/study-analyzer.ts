import { z } from 'zod';

/**
 * Anonymized impact study analyzer (#15) for Study A, Study B, and Study C.
 * Accepts ONLY de-identified participant codes (never names, emails, or account IDs).
 * Computes exact denominators, medians, paired comparisons, and limitations honestly.
 */

export const StudyARecordSchema = z.object({
  participantCode: z.string().regex(/^P\d{2,4}$/, 'Use anonymized code like P01'),
  arm: z.enum(['ordinary_tools', 'close_call']),
  order: z.enum(['control_first', 'close_call_first']),
  secondsToDiagnose: z.number().nonnegative(),
  diagnosedCorrectly: z.boolean(),
  proposedOvercorrection: z.boolean(),
  preservedLegitimateException: z.boolean(),
});

export const StudyBRecordSchema = z.object({
  participantCode: z.string().regex(/^P\d{2,4}$/),
  discoveredPriorLessonWithoutDirectContact: z.boolean(),
  appliedLessonCorrectly: z.boolean(),
  falseWarningRaised: z.boolean(),
});

export const StudyCRecordSchema = z.object({
  participantCode: z.string().regex(/^P\d{2,4}$/),
  secondsToFirstInsight: z.number().nonnegative(),
  completedCoreWorkflow: z.boolean(),
  understoodProtectionStates: z.boolean(),
  confusionNotes: z.array(z.string().max(240)).default([]),
});

export const StudyDatasetSchema = z.object({
  studyVersion: z.string().default('2026.1'),
  studyA: z.array(StudyARecordSchema).default([]),
  studyB: z.array(StudyBRecordSchema).default([]),
  studyC: z.array(StudyCRecordSchema).default([]),
});
export type StudyDataset = z.infer<typeof StudyDatasetSchema>;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1]! + sorted[mid]!) / 2).toFixed(1))
    : Number(sorted[mid]!.toFixed(1));
}

export function analyzeImpactStudy(rawInput: unknown) {
  const data = StudyDatasetSchema.parse(rawInput ?? {});
  const totalSessions = data.studyA.length + data.studyB.length + data.studyC.length;

  const summarizeArmA = (arm: 'ordinary_tools' | 'close_call') => {
    const rows = data.studyA.filter((r) => r.arm === arm);
    return {
      n: rows.length,
      medianSecondsToDiagnose: median(rows.map((r) => r.secondsToDiagnose)),
      diagnosedCorrectly: rows.filter((r) => r.diagnosedCorrectly).length,
      proposedOvercorrection: rows.filter((r) => r.proposedOvercorrection).length,
      preservedLegitimateException: rows.filter((r) => r.preservedLegitimateException).length,
    };
  };

  const studyAControl = summarizeArmA('ordinary_tools');
  const studyATreatment = summarizeArmA('close_call');

  const studyBSummary = {
    n: data.studyB.length,
    discoveredWithoutContact: data.studyB.filter(
      (r) => r.discoveredPriorLessonWithoutDirectContact,
    ).length,
    appliedCorrectly: data.studyB.filter((r) => r.appliedLessonCorrectly).length,
    falseWarnings: data.studyB.filter((r) => r.falseWarningRaised).length,
  };

  const studyCSummary = {
    n: data.studyC.length,
    medianSecondsToFirstInsight: median(data.studyC.map((r) => r.secondsToFirstInsight)),
    completedCoreWorkflow: data.studyC.filter((r) => r.completedCoreWorkflow).length,
    understoodProtectionStates: data.studyC.filter((r) => r.understoodProtectionStates).length,
    confusionNotesCount: data.studyC.reduce((acc, r) => acc + r.confusionNotes.length, 0),
  };

  return {
    studyVersion: data.studyVersion,
    status:
      totalSessions === 0
        ? ('protocol_ready_no_human_sessions' as const)
        : ('analyzed' as const),
    sampleSizes: {
      studyASessions: data.studyA.length,
      studyBSessions: data.studyB.length,
      studyCSessions: data.studyC.length,
    },
    studyA: {
      ordinaryTools: studyAControl,
      closeCall: studyATreatment,
      medianSecondsDelta:
        studyAControl.medianSecondsToDiagnose !== null &&
        studyATreatment.medianSecondsToDiagnose !== null
          ? Number(
              (
                studyAControl.medianSecondsToDiagnose -
                studyATreatment.medianSecondsToDiagnose
              ).toFixed(1),
            )
          : null,
    },
    studyB: studyBSummary,
    studyC: studyCSummary,
    limitations: [
      totalSessions === 0
        ? 'No independent human study sessions have been imported yet; protocol and analyzer are ready to run.'
        : 'Results reflect consented pilot participants on structured benchmark tasks and should not be extrapolated to arbitrary production incident rates.',
    ],
  };
}
