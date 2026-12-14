#!/usr/bin/env tsx
/**
 * Offline evaluation runner (`npm run eval:rules`).
 * Evaluates Stage 1 rules pre-filter + silent-diff filter + citation verification + sample exercise
 * on the self-written evaluation dataset, prints exact counts with denominators, and updates docs/evaluation.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  assembleExposureAnswers,
  evaluateSilentDiffCandidate,
  runBuiltInSampleExercise,
  runStage1Rules,
} from '../packages/core/src/index.js';
import {
  buildEvaluationCommentDataset,
  buildEvaluationDiffDataset,
  buildEvaluationRuleFixPairs,
} from './dataset.js';
import { runHistoricalBlindValidation } from './historical-blind.js';

export function runOfflineEvaluation() {
  const comments = buildEvaluationCommentDataset();
  const diffs = buildEvaluationDiffDataset();
  const pairs = buildEvaluationRuleFixPairs();

  // 1. Stage 1 comment recall & pre-filter selectivity on 300 threads
  let s1Tp = 0;
  let s1Fp = 0;
  let s1Fn = 0;
  let s1Tn = 0;
  let realTotal = 0;
  let trivialFlaggedWithHint = 0;
  let trivialTotal = 0;
  let sarcasmFlaggedWithHint = 0;
  let sarcasmTotal = 0;
  let plainQuestionsSkipped = 0;
  let plainQuestionsTotal = 0;
  let aiNoiseSkipped = 0;
  let aiNoiseTotal = 0;

  // Also simulate rules-only mode (dropping trivialHint & sarcasm_marker candidates)
  let roTp = 0;
  let roFp = 0;
  let roFn = 0;
  let roTn = 0;

  for (const c of comments) {
    const res = runStage1Rules(c.text);
    const hasSarcasmHint = res.signals.includes('hint:sarcasm_marker');
    const rulesOnlyAccept = res.candidate && !res.trivialHint && !hasSarcasmHint;

    if (c.expectedIsRealCloseCall) {
      realTotal += 1;
      if (res.candidate) s1Tp += 1;
      else s1Fn += 1;

      if (rulesOnlyAccept) roTp += 1;
      else roFn += 1;
    } else {
      if (res.candidate) s1Fp += 1;
      else s1Tn += 1;

      if (rulesOnlyAccept) roFp += 1;
      else roTn += 1;
    }

    if (c.category === 'trivial_thanks') {
      trivialTotal += 1;
      if (res.trivialHint) trivialFlaggedWithHint += 1;
    }
    if (c.category === 'sarcasm') {
      sarcasmTotal += 1;
      if (hasSarcasmHint) sarcasmFlaggedWithHint += 1;
    }
    if (c.category === 'plain_question') {
      plainQuestionsTotal += 1;
      if (!res.candidate) plainQuestionsSkipped += 1;
    }
    if (c.category === 'ai_reviewer_comment' && !c.expectedIsRealCloseCall) {
      aiNoiseTotal += 1;
      if (!res.candidate) aiNoiseSkipped += 1;
    }
  }

  // 2. Silent-save diff pre-filter on 40 diffs
  let diffTp = 0;
  let diffFp = 0;
  let diffFn = 0;
  let diffTn = 0;
  for (const d of diffs) {
    const res = evaluateSilentDiffCandidate(d.diffHunk);
    if (d.expectedCandidate) {
      if (res.candidate) diffTp += 1;
      else diffFn += 1;
    } else {
      if (res.candidate) diffFp += 1;
      else diffTn += 1;
    }
  }

  // 3. Citation verifier & silence-is-not-support guard on 20 rule-fix pairs
  let citationGuardPass = 0;
  let fabricatedBlocked = 0;
  for (const p of pairs) {
    const doc = {
      sourceRef: `confluence:page:${p.id}`,
      title: p.sourceTitle,
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      bodyText: p.sourceBody,
    };
    // Verify genuine supporting quote passes when expected, and fabricated quote ALWAYS drops to unknown!
    const fabricatedCheck = assembleExposureAnswers({
      lesson: p.lesson,
      proposedFix: p.proposedFix,
      sources: [doc],
      safeguards: [],
      llmResult: {
        applies: {
          verdict: 'yes',
          explanation: 'Test',
          citations: [{ sourceRef: doc.sourceRef, quote: 'COMPLETELY FABRICATED QUOTE 999' }],
          openQuestion: null,
        },
        fit: {
          verdict: 'fits',
          explanation: 'Test',
          citations: [{ sourceRef: doc.sourceRef, quote: 'COMPLETELY FABRICATED QUOTE 999' }],
          openQuestion: null,
        },
      },
    });
    if (fabricatedCheck.applies.verdict === 'unknown' && fabricatedCheck.fit.verdict === 'unknown') {
      fabricatedBlocked += 1;
    }

    if (p.supportingQuote) {
      const realCheck = assembleExposureAnswers({
        lesson: p.lesson,
        proposedFix: p.proposedFix,
        sources: [doc],
        safeguards: [],
        llmResult: {
          applies: {
            verdict: p.expectedApplies,
            explanation: 'Verified',
            citations: [{ sourceRef: doc.sourceRef, quote: p.supportingQuote }],
            openQuestion: null,
          },
          fit: {
            verdict: p.expectedFit,
            explanation: 'Verified',
            citations: [{ sourceRef: doc.sourceRef, quote: p.supportingQuote }],
            openQuestion: null,
          },
        },
      });
      if (realCheck.fit.verdict === p.expectedFit) citationGuardPass += 1;
    } else {
      // Silent page -> must yield unknown
      const silentCheck = assembleExposureAnswers({
        lesson: p.lesson,
        proposedFix: p.proposedFix,
        sources: [doc],
        safeguards: [],
        llmResult: {
          applies: { verdict: 'unknown', explanation: 'Silent', citations: [], openQuestion: 'Confirm?' },
          fit: { verdict: 'fits', explanation: 'Overclaim', citations: [], openQuestion: 'Confirm?' },
        },
      });
      if (silentCheck.fit.verdict === 'unknown') citationGuardPass += 1;
    }
  }

  // 4. Sample exercise sanity check (same $60, different ledger)
  const sampleAab = runBuiltInSampleExercise({ sequence: ['A', 'A', 'B'] });
  const sampleAaa = runBuiltInSampleExercise({ sequence: ['A', 'A', 'A'] });

  // 5. Historical blind validation across 6 cohorts & 5 baseline arms (#5)
  const historicalBlind = runHistoricalBlindValidation();

  const pct = (n: number, d: number) => (d === 0 ? '0.0%' : `${((n / d) * 100).toFixed(1)}%`);

  return {
    totalComments: comments.length,
    realTotal,
    stage1: {
      tp: s1Tp,
      fp: s1Fp,
      fn: s1Fn,
      tn: s1Tn,
      recall: pct(s1Tp, s1Tp + s1Fn),
      precision: pct(s1Tp, s1Tp + s1Fp),
      llmCallReduction: pct(s1Tn + s1Fn, comments.length),
      trivialFlaggedWithHint,
      trivialTotal,
      sarcasmFlaggedWithHint,
      sarcasmTotal,
      plainQuestionsSkipped,
      plainQuestionsTotal,
      aiNoiseSkipped,
      aiNoiseTotal,
    },
    rulesOnlyFiltered: {
      tp: roTp,
      fp: roFp,
      fn: roFn,
      tn: roTn,
      precision: pct(roTp, roTp + roFp),
      recall: pct(roTp, roTp + roFn),
    },
    diffs: {
      total: diffs.length,
      tp: diffTp,
      fp: diffFp,
      fn: diffFn,
      tn: diffTn,
      precision: pct(diffTp, diffTp + diffFp),
      recall: pct(diffTp, diffTp + diffFn),
    },
    ruleFixPairs: {
      total: pairs.length,
      citationGuardPass,
      fabricatedBlocked,
    },
    sampleExercise: {
      aabSameTotalDifferentLedger: sampleAab.sameTotalDifferentLedger,
      aaaExpectedCount: sampleAaa.expectedEffects.length,
    },
    historicalBlind,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = runOfflineEvaluation();
  console.log(JSON.stringify(report, null, 2));

  const md = `# Close Call evaluation

From the monorepo root, run \`npm run eval:rules\` to regenerate this page and print the underlying counts. The [runner](../evaluation/run-rules.ts) uses [self-written synthetic cases](../evaluation/dataset.ts), including variations on shared templates. This measures regression behavior on those examples. There is no site data, held-out field sample, live model call or repository execution in this command.

## Comment screening

Of ${report.totalComments} examples, ${report.realTotal} are labeled close calls. Precision asks how many flagged examples match that label. Recall asks how many labeled close calls the filter found.

| Filter | True positives | False positives | Misses | True negatives | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|
| Stage 1 candidates | ${report.stage1.tp} | ${report.stage1.fp} | ${report.stage1.fn} | ${report.stage1.tn} | ${report.stage1.precision} | ${report.stage1.recall} |
| Offline simulation excluding both hints | ${report.rulesOnlyFiltered.tp} | ${report.rulesOnlyFiltered.fp} | ${report.rulesOnlyFiltered.fn} | ${report.rulesOnlyFiltered.tn} | ${report.rulesOnlyFiltered.precision} | ${report.rulesOnlyFiltered.recall} |

Stage 1 skipped ${report.stage1.plainQuestionsSkipped}/${report.stage1.plainQuestionsTotal} plain questions or updates and ${report.stage1.aiNoiseSkipped}/${report.stage1.aiNoiseTotal} noisy AI review comments. It tagged ${report.stage1.trivialFlaggedWithHint}/${report.stage1.trivialTotal} trivial thanks and ${report.stage1.sarcasmFlaggedWithHint}/${report.stage1.sarcasmTotal} sarcastic comments. Keep the two false-positive counts separate: the initial Stage 1 candidate filter emits **${report.stage1.fp} false positives** (${report.stage1.tp + report.stage1.fp}/${report.totalComments} candidates flagged, which is why private human review is required), whereas the offline simulation excluding both hints emits **${report.rulesOnlyFiltered.fp} false positives** (${report.rulesOnlyFiltered.tp + report.rulesOnlyFiltered.fp}/${report.totalComments} flagged). Untagged sarcasm can still get through. Live classification, budget fallback and human confirmation are outside this comparison.

## Post-review diff screening

Across ${report.diffs.total} labeled diffs, the filter flagged ${report.diffs.tp} expected candidates and ${report.diffs.fp} false positives. It missed ${report.diffs.fn} and correctly skipped ${report.diffs.tn}. Precision was ${report.diffs.precision} and recall was ${report.diffs.recall}. The labels describe which changes merit review. Whether a change prevented an incident requires separate evidence.

## Exposure check

- In ${report.ruleFixPairs.fabricatedBlocked}/${report.ruleFixPairs.total} pairs, a fabricated quotation forced both applicability and fit to \`unknown\`.
- In ${report.ruleFixPairs.citationGuardPass}/${report.ruleFixPairs.total} pairs, the fit check preserved the supplied verdict with a matching quote or returned \`unknown\` for an unsupported claim on a silent page.

The runner supplies the verdicts. These checks measure citation handling. A matching passage alone cannot establish that the model interpreted it correctly.

## Sample exercise and separate checks

The built-in model reported **${report.sampleExercise.aabSameTotalDifferentLedger}** for equal totals ($60) with different ledger entries on duplicate payment capture sequence \`A, A, B\` (defective \`A, A\` vs correct \`A, B\`). It expected **${report.sampleExercise.aaaExpectedCount}** effect on \`A, A, A\`.

## Historical blind validation (self-written synthetic temporal benchmark)

Evaluated ${report.historicalBlind.totalCases} **self-written synthetic** historical changes across six cohorts (10 each: historical near misses, previously fixed regressions, legitimate exceptions, unrelated changes, unseen projects, and changed requirements) with strict pre-change timestamp isolation (**${report.historicalBlind.leakageViolationsTotal} temporal leakage violations**). **This benchmark is synthetic and deterministic; do not read its 100% scores as measured live AI performance.**

| System arm | Precision | Recall | False warnings / 100 | Lessons retrieved | Exceptions respected | Protection losses caught | Decision drift caught |
|---|---:|---:|---:|---:|---:|---:|---:|
${report.historicalBlind.arms
  .map(
    (a) =>
      `| \`${a.arm}\` | ${a.precision} | ${a.recall} | ${a.falseWarningsPer100Changes} | ${a.relevantLessonsRetrieved.hits}/${a.relevantLessonsRetrieved.total} | ${a.exceptionsRespected.avoided}/${a.exceptionsRespected.total} | ${a.protectionLossesDetected.detected}/${a.protectionLossesDetected.total} | ${a.outdatedGuidanceCaught.caught}/${a.outdatedGuidanceCaught.total} |`,
  )
  .join('\n')}

${report.historicalBlind.methodologyNote}

- **Local pytest replay (recorded run vs fresh execution):** For actual pytest runs across all five Payments stages (including weakened assertions) plus Inventory and Scheduling domains (21 local pytest executions), follow the [local replay instructions](testing-instructions.md#local-replay). The verifier compares test identities and failures with the [captured histories](../packages/demo-data/recorded-runs/billing-retry-runs.json).
- **Pre-registered human impact study kit:** See the [impact study protocol](impact-study-protocol.md), [facilitator script](study-kit/facilitator-script.md), [empty anonymized template](study-kit/anonymized-template.json), and \`npm run eval:study\` (\`evaluation/study-analyzer.ts\`). Running the analyzer on the shipped template returns \`protocol_ready_no_human_sessions\` — no independent human study sessions have been conducted or fabricated.
- **Separate live reference-reviewer runs (small bundled set of 5 examples):** The [development log](progress.md) records two separate live runs of the blinded reference reviewer on five bundled examples (2 buggy, 3 valid controls), which must be distinguished:
  - An **earlier reference-reviewer trial** caught \`0/2\` buggy cases at baseline and \`1/2\` with the rule (\`0/3\` false alarms in each arm).
  - The **later \`v2.8.0\` live development run** of \`CC-R1\` on \`claude-sonnet-4-6\` caught \`1/2\` buggy cases at baseline and \`1/2\` with the rule (\`0/3\` false alarms in each arm), honestly reporting \`no_improvement\`.
  Neither 5-example run predicts performance on unseen repositories or with a third-party coding agent.
`;

  const outPath = path.resolve('docs/evaluation.md');
  fs.writeFileSync(outPath, md, 'utf8');
  console.log(`Wrote ${outPath}`);
}
