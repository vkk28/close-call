# Close Call evaluation

From the monorepo root, run `npm run eval:rules` to regenerate this page and print the underlying counts. The [runner](../evaluation/run-rules.ts) uses [self-written synthetic cases](../evaluation/dataset.ts), including variations on shared templates. This measures regression behavior on those examples. There is no site data, held-out field sample, live model call or repository execution in this command.

## Comment screening

Of 300 examples, 115 are labeled close calls. Precision asks how many flagged examples match that label. Recall asks how many labeled close calls the filter found.

| Filter | True positives | False positives | Misses | True negatives | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|
| Stage 1 candidates | 115 | 90 | 0 | 95 | 56.1% | 100.0% |
| Offline simulation excluding both hints | 115 | 9 | 0 | 176 | 92.7% | 100.0% |

Stage 1 skipped 60/60 plain questions or updates and 35/35 noisy AI review comments. It tagged 60/60 trivial thanks and 21/30 sarcastic comments. Keep the two false-positive counts separate: the initial Stage 1 candidate filter emits **90 false positives** (205/300 candidates flagged, which is why private human review is required), whereas the offline simulation excluding both hints emits **9 false positives** (124/300 flagged). Untagged sarcasm can still get through. Live classification, budget fallback and human confirmation are outside this comparison.

## Post-review diff screening

Across 40 labeled diffs, the filter flagged 20 expected candidates and 0 false positives. It missed 0 and correctly skipped 20. Precision was 100.0% and recall was 100.0%. The labels describe which changes merit review. Whether a change prevented an incident requires separate evidence.

## Exposure check

- In 20/20 pairs, a fabricated quotation forced both applicability and fit to `unknown`.
- In 20/20 pairs, the fit check preserved the supplied verdict with a matching quote or returned `unknown` for an unsupported claim on a silent page.

The runner supplies the verdicts. These checks measure citation handling. A matching passage alone cannot establish that the model interpreted it correctly.

## Sample exercise and separate checks

The built-in model reported **true** for equal totals ($60) with different ledger entries on duplicate payment capture sequence `A, A, B` (defective `A, A` vs correct `A, B`). It expected **1** effect on `A, A, A`.

## Historical blind validation (self-written synthetic temporal benchmark)

Evaluated 60 **self-written synthetic** historical changes across six cohorts (10 each: historical near misses, previously fixed regressions, legitimate exceptions, unrelated changes, unseen projects, and changed requirements) with strict pre-change timestamp isolation (**0 temporal leakage violations**). **This benchmark is synthetic and deterministic; do not read its 100% scores as measured live AI performance.**

| System arm | Precision | Recall | False warnings / 100 | Lessons retrieved | Exceptions respected | Protection losses caught | Decision drift caught |
|---|---:|---:|---:|---:|---:|---:|---:|
| `keyword_search` | 66.7% | 100.0% | 33.3 | 50/50 | 0/10 | 0/10 | 0/10 |
| `rules_only` | 80.0% | 100.0% | 16.7 | 50/50 | 0/10 | 0/10 | 0/10 |
| `llm_only` | 66.7% | 50.0% | 16.7 | 0/50 | 0/10 | 0/10 | 0/10 |
| `llm_with_org_context` | 100.0% | 100.0% | 0 | 50/50 | 10/10 | 0/10 | 0/10 |
| `full_system_verified` | 100.0% | 100.0% | 0 | 50/50 | 10/10 | 10/10 | 10/10 |

Self-written synthetic temporal benchmark (60 synthetic cases across 6 cohorts) with strict pre-change timestamp isolation. Compares deterministic arm logic offline; perfect scores reflect rule-matched synthetic benchmarks, not measured live AI performance, prevented production outages, or customer savings.

- **Local pytest replay (recorded run vs fresh execution):** For actual pytest runs across all five Payments stages (including weakened assertions) plus Inventory and Scheduling domains (21 local pytest executions), follow the [local replay instructions](testing-instructions.md#local-replay). The verifier compares test identities and failures with the [captured histories](../packages/demo-data/recorded-runs/billing-retry-runs.json).
- **Pre-registered human impact study kit:** See the [impact study protocol](impact-study-protocol.md), [facilitator script](study-kit/facilitator-script.md), [empty anonymized template](study-kit/anonymized-template.json), and `npm run eval:study` (`evaluation/study-analyzer.ts`). Running the analyzer on the shipped template returns `protocol_ready_no_human_sessions` — no independent human study sessions have been conducted or fabricated.
- **Separate live reference-reviewer runs (small bundled set of 5 examples):** The [development log](progress.md) records two separate live runs of the blinded reference reviewer on five bundled examples (2 buggy, 3 valid controls), which must be distinguished:
  - An **earlier reference-reviewer trial** caught `0/2` buggy cases at baseline and `1/2` with the rule (`0/3` false alarms in each arm).
  - The **later `v2.8.0` live development run** of `CC-R1` on `claude-sonnet-4-6` caught `1/2` buggy cases at baseline and `1/2` with the rule (`0/3` false alarms in each arm), honestly reporting `no_improvement`.
  Neither 5-example run predicts performance on unseen repositories or with a third-party coding agent.
