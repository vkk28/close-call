import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Anonymized impact study analyzer (#15) for Study C (zero-walkthrough usability),
 * Study A (randomized crossover lost-protection diagnosis), and Study B (cross-team transfer).
 *
 * Scientific honesty & privacy rules:
 * - Accepts ONLY de-identified participant codes (`P01`–`P9999`), never names, emails, or account IDs.
 * - Rejects duplicate participant/arm/task records rather than silently collapsing them.
 * - Keeps timeouts and wrong answers in exact denominators; never silently drops unsuccessful attempts.
 * - Keeps incomplete Study A pairs in overall arm denominators while computing paired deltas strictly
 *   over complete pairs.
 * - Preserves all primary measures and adds a clearly labeled secondary outcome:
 *   `correctMechanismAndPreservedException` (diagnosedCorrectly && preservedLegitimateException && !proposedOvercorrection).
 */

export const DEFAULT_STUDY_LIMITS_SECONDS = {
  studyA: 600,
  studyB: 600,
  studyC: 300,
} as const;

const ParticipantCodeSchema = z
  .string()
  .regex(/^P\d{2,4}$/, 'Use anonymized participant code like P01 (no names, emails, or IDs)');

export const StudyARecordSchema = z
  .object({
    participantCode: ParticipantCodeSchema,
    arm: z.enum(['ordinary_tools', 'close_call']),
    order: z.enum(['control_first', 'close_call_first']),
    taskId: z.enum(['billing_retry', 'inventory_reservation']).optional(),
    secondsToDiagnose: z.number().finite().nonnegative(),
    timeLimitSeconds: z.number().finite().positive().default(DEFAULT_STUDY_LIMITS_SECONDS.studyA),
    timedOut: z.boolean().default(false),
    diagnosedCorrectly: z.boolean(),
    proposedOvercorrection: z.boolean(),
    preservedLegitimateException: z.boolean(),
  })
  .superRefine((rec, ctx) => {
    if (rec.secondsToDiagnose > rec.timeLimitSeconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['secondsToDiagnose'],
        message: `secondsToDiagnose (${rec.secondsToDiagnose}) exceeds timeLimitSeconds (${rec.timeLimitSeconds}); cap timed-out sessions at timeLimitSeconds and set timedOut: true`,
      });
    }
    if (rec.timedOut && rec.diagnosedCorrectly) {
      ctx.addIssue({
        code: 'custom',
        path: ['diagnosedCorrectly'],
        message: 'A timed-out Study A session cannot be marked diagnosedCorrectly: true',
      });
    }
  });

export const StudyBRecordSchema = z
  .object({
    participantCode: ParticipantCodeSchema,
    mcpAvailable: z.boolean().default(true),
    protocolAmendmentId: z.string().max(64).optional(),
    secondsToComplete: z.number().finite().nonnegative().optional(),
    timeLimitSeconds: z.number().finite().positive().default(DEFAULT_STUDY_LIMITS_SECONDS.studyB),
    timedOut: z.boolean().default(false),
    discoveredPriorLessonWithoutDirectContact: z.boolean(),
    appliedLessonCorrectly: z.boolean(),
    falseWarningRaised: z.boolean(),
  })
  .superRefine((rec, ctx) => {
    if (rec.secondsToComplete !== undefined && rec.secondsToComplete > rec.timeLimitSeconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['secondsToComplete'],
        message: `secondsToComplete (${rec.secondsToComplete}) exceeds timeLimitSeconds (${rec.timeLimitSeconds})`,
      });
    }
    if (!rec.mcpAvailable && !rec.protocolAmendmentId) {
      ctx.addIssue({
        code: 'custom',
        path: ['protocolAmendmentId'],
        message: 'Document a protocolAmendmentId when running Study B with mcpAvailable: false',
      });
    }
  });

export const StudyCRecordSchema = z
  .object({
    participantCode: ParticipantCodeSchema,
    secondsToFirstInsight: z.number().finite().nonnegative(),
    timeLimitSeconds: z.number().finite().positive().default(DEFAULT_STUDY_LIMITS_SECONDS.studyC),
    timedOut: z.boolean().default(false),
    completedCoreWorkflow: z.boolean(),
    understoodProtectionStates: z.boolean(),
    confusionNotes: z.array(z.string().max(240)).default([]),
    quotePublicationConsent: z.boolean().default(false),
  })
  .superRefine((rec, ctx) => {
    if (rec.secondsToFirstInsight > rec.timeLimitSeconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['secondsToFirstInsight'],
        message: `secondsToFirstInsight (${rec.secondsToFirstInsight}) exceeds timeLimitSeconds (${rec.timeLimitSeconds})`,
      });
    }
  });

export const StudyDatasetSchema = z.object({
  studyVersion: z.string().default('2026.2'),
  protocolLimitsSeconds: z
    .object({
      studyA: z.number().positive().default(DEFAULT_STUDY_LIMITS_SECONDS.studyA),
      studyB: z.number().positive().default(DEFAULT_STUDY_LIMITS_SECONDS.studyB),
      studyC: z.number().positive().default(DEFAULT_STUDY_LIMITS_SECONDS.studyC),
    })
    .default(DEFAULT_STUDY_LIMITS_SECONDS),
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

function assertNoDuplicates(data: StudyDataset): void {
  const seenArmA = new Set<string>();
  const seenTaskA = new Set<string>();
  for (const r of data.studyA) {
    const armKey = `${r.participantCode}::${r.arm}`;
    if (seenArmA.has(armKey)) {
      throw new Error(`Duplicate Study A record for participant ${r.participantCode} arm ${r.arm}`);
    }
    seenArmA.add(armKey);
    if (r.taskId) {
      const taskKey = `${r.participantCode}::${r.taskId}`;
      if (seenTaskA.has(taskKey)) {
        throw new Error(
          `Duplicate Study A task assignment for participant ${r.participantCode} task ${r.taskId}`,
        );
      }
      seenTaskA.add(taskKey);
    }
  }

  const seenB = new Set<string>();
  for (const r of data.studyB) {
    if (seenB.has(r.participantCode)) {
      throw new Error(`Duplicate Study B record for participant ${r.participantCode}`);
    }
    seenB.add(r.participantCode);
  }

  const seenC = new Set<string>();
  for (const r of data.studyC) {
    if (seenC.has(r.participantCode)) {
      throw new Error(`Duplicate Study C record for participant ${r.participantCode}`);
    }
    seenC.add(r.participantCode);
  }
}

export function analyzeImpactStudy(rawInput: unknown) {
  const data = StudyDatasetSchema.parse(rawInput ?? {});
  assertNoDuplicates(data);

  const totalSessions = data.studyA.length + data.studyB.length + data.studyC.length;

  const isSecondarySuccess = (r: z.infer<typeof StudyARecordSchema>) =>
    !r.timedOut &&
    r.diagnosedCorrectly &&
    r.preservedLegitimateException &&
    !r.proposedOvercorrection;

  const summarizeArmA = (arm: 'ordinary_tools' | 'close_call') => {
    const rows = data.studyA.filter((r) => r.arm === arm);
    const effectiveTimes = rows.map((r) => (r.timedOut ? r.timeLimitSeconds : r.secondsToDiagnose));
    const timedOutCount = rows.filter((r) => r.timedOut).length;
    const diagnosedCorrectly = rows.filter((r) => r.diagnosedCorrectly).length;
    const wrongAnswers = rows.filter((r) => !r.timedOut && !r.diagnosedCorrectly).length;
    return {
      n: rows.length,
      medianSecondsToDiagnose: median(effectiveTimes),
      diagnosedCorrectly,
      wrongAnswers,
      timedOutCount,
      proposedOvercorrection: rows.filter((r) => r.proposedOvercorrection).length,
      preservedLegitimateException: rows.filter((r) => r.preservedLegitimateException).length,
      secondaryCorrectMechanismAndPreservedException: rows.filter(isSecondarySuccess).length,
    };
  };

  const studyAControl = summarizeArmA('ordinary_tools');
  const studyATreatment = summarizeArmA('close_call');

  // Pair Study A by participantCode; keep incomplete participants visible, compute paired deltas on complete pairs only.
  const byParticipantA = new Map<
    string,
    {
      ordinary_tools?: z.infer<typeof StudyARecordSchema>;
      close_call?: z.infer<typeof StudyARecordSchema>;
    }
  >();
  for (const row of data.studyA) {
    const bucket = byParticipantA.get(row.participantCode) ?? {};
    bucket[row.arm] = row;
    byParticipantA.set(row.participantCode, bucket);
  }

  const completePairs: Array<{
    participantCode: string;
    control: z.infer<typeof StudyARecordSchema>;
    treatment: z.infer<typeof StudyARecordSchema>;
  }> = [];
  const incompleteParticipants: string[] = [];

  for (const [code, pair] of byParticipantA.entries()) {
    if (pair.ordinary_tools && pair.close_call) {
      completePairs.push({
        participantCode: code,
        control: pair.ordinary_tools,
        treatment: pair.close_call,
      });
    } else {
      incompleteParticipants.push(code);
    }
  }
  incompleteParticipants.sort();

  const pairedTimeDeltas = completePairs.map(({ control, treatment }) => {
    const cTime = control.timedOut ? control.timeLimitSeconds : control.secondsToDiagnose;
    const tTime = treatment.timedOut ? treatment.timeLimitSeconds : treatment.secondsToDiagnose;
    return cTime - tTime;
  });

  const orderBalance = {
    control_first: completePairs.filter((p) => p.control.order === 'control_first').length,
    close_call_first: completePairs.filter((p) => p.control.order === 'close_call_first').length,
  };

  const studyBSummary = {
    n: data.studyB.length,
    discoveredWithoutContact: data.studyB.filter(
      (r) => r.discoveredPriorLessonWithoutDirectContact,
    ).length,
    appliedCorrectly: data.studyB.filter((r) => r.appliedLessonCorrectly).length,
    falseWarnings: data.studyB.filter((r) => r.falseWarningRaised).length,
    timedOutCount: data.studyB.filter((r) => r.timedOut).length,
    mcpUnavailableCount: data.studyB.filter((r) => !r.mcpAvailable).length,
  };

  const studyCSummary = {
    n: data.studyC.length,
    medianSecondsToFirstInsight: median(
      data.studyC.map((r) => (r.timedOut ? r.timeLimitSeconds : r.secondsToFirstInsight)),
    ),
    completedCoreWorkflow: data.studyC.filter((r) => r.completedCoreWorkflow).length,
    understoodProtectionStates: data.studyC.filter((r) => r.understoodProtectionStates).length,
    timedOutCount: data.studyC.filter((r) => r.timedOut).length,
    confusionNotesCount: data.studyC.reduce((acc, r) => acc + r.confusionNotes.length, 0),
    publishableQuoteConsentCount: data.studyC.filter((r) => r.quotePublicationConsent).length,
  };

  const limitations: string[] = [];
  if (totalSessions === 0) {
    limitations.push(
      'No independent human study sessions have been imported yet; protocol, facilitator kit, and analyzer are ready to run.',
    );
  } else {
    limitations.push(
      'Results reflect consented pilot participants on structured benchmark tasks and must not be extrapolated to prevented production outages or financial savings.',
    );
    if (incompleteParticipants.length > 0) {
      limitations.push(
        `${incompleteParticipants.length} Study A participant(s) had incomplete pairs (${incompleteParticipants.join(', ')}); retained in arm denominators and excluded from paired deltas.`,
      );
    }
    if (studyBSummary.mcpUnavailableCount > 0) {
      limitations.push(
        `${studyBSummary.mcpUnavailableCount}/${studyBSummary.n} Study B session(s) ran under a documented protocol amendment without external MCP access.`,
      );
    }
  }

  return {
    studyVersion: data.studyVersion,
    status:
      totalSessions === 0
        ? ('protocol_ready_no_human_sessions' as const)
        : ('analyzed' as const),
    protocolLimitsSeconds: data.protocolLimitsSeconds,
    sampleSizes: {
      studyASessions: data.studyA.length,
      studyACompletePairs: completePairs.length,
      studyAIncompleteParticipants: incompleteParticipants.length,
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
      pairedComparison: {
        completePairs: completePairs.length,
        incompleteParticipants,
        orderBalance,
        medianPairedSecondsDelta: median(pairedTimeDeltas),
        controlDiagnosedCorrectly: completePairs.filter((p) => p.control.diagnosedCorrectly).length,
        closeCallDiagnosedCorrectly: completePairs.filter((p) => p.treatment.diagnosedCorrectly)
          .length,
        controlSecondarySuccess: completePairs.filter((p) => isSecondarySuccess(p.control)).length,
        closeCallSecondarySuccess: completePairs.filter((p) => isSecondarySuccess(p.treatment))
          .length,
      },
    },
    studyB: studyBSummary,
    studyC: studyCSummary,
    limitations,
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const inputPath = process.argv[2] ?? path.resolve('docs/study-kit/anonymized-template.json');
  const rawText = fs.readFileSync(path.resolve(inputPath), 'utf8');
  const parsed = JSON.parse(rawText) as unknown;
  const summary = analyzeImpactStudy(parsed);
  console.log(JSON.stringify(summary, null, 2));
}
