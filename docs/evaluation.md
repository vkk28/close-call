# Close Call evaluation

From the monorepo root, run `npm run eval:rules` to regenerate this page and print the underlying counts. The [runner](../evaluation/run-rules.ts) uses [self-written synthetic cases](../evaluation/dataset.ts), including variations on shared templates. This measures regression behavior on those examples. There is no site data, held-out field sample, live model call or repository execution in this command.

## Comment screening

Of 300 examples, 115 are labeled close calls. Precision asks how many flagged examples match that label. Recall asks how many labeled close calls the filter found.

| Filter | True positives | False positives | Misses | True negatives | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|
| Stage 1 candidates | 115 | 90 | 0 | 95 | 56.1% | 100.0% |
| Offline simulation excluding both hints | 115 | 9 | 0 | 176 | 92.7% | 100.0% |

Stage 1 skipped 60/60 plain questions or updates and 35/35 noisy AI review comments. It tagged 60/60 trivial thanks and 21/30 sarcastic comments. The simulation drops candidates with either hint. Untagged sarcasm can still get through. Live classification, budget fallback and human confirmation are outside this comparison.

## Post-review diff screening

Across 40 labeled diffs, the filter flagged 20 expected candidates and 0 false positives. It missed 0 and correctly skipped 20. Precision was 100.0% and recall was 100.0%. The labels describe which changes merit review. Whether a change prevented an incident requires separate evidence.

## Exposure check

- In 20/20 pairs, a fabricated quotation forced both applicability and fit to `unknown`.
- In 20/20 pairs, the fit check preserved the supplied verdict with a matching quote or returned `unknown` for an unsupported claim on a silent page.

The runner supplies the verdicts. These checks measure citation handling. A matching passage alone cannot establish that the model interpreted it correctly.

## Sample exercise and separate checks

The built-in model reported **true** for equal totals with different ledger entries on A, A, B. It expected **1** effect on A, A, A.

## Historical blind validation (synthetic temporal benchmark)

Evaluated 60 self-written historical changes across six cohorts (10 each: historical near misses, previously fixed regressions, legitimate exceptions, unrelated changes, unseen projects, and changed requirements) with strict pre-change timestamp isolation (**0 temporal leakage violations**).

| System arm | Precision | Recall | False warnings / 100 | Lessons retrieved | Exceptions respected | Protection losses caught | Decision drift caught |
|---|---:|---:|---:|---:|---:|---:|---:|
| `keyword_search` | 66.7% | 100.0% | 33.3 | 50/50 | 0/10 | 0/10 | 0/10 |
| `rules_only` | 80.0% | 100.0% | 16.7 | 50/50 | 0/10 | 0/10 | 0/10 |
| `llm_only` | 66.7% | 50.0% | 16.7 | 0/50 | 0/10 | 0/10 | 0/10 |
| `llm_with_org_context` | 100.0% | 100.0% | 0 | 50/50 | 10/10 | 0/10 | 0/10 |
| `full_system_verified` | 100.0% | 100.0% | 0 | 50/50 | 10/10 | 10/10 | 10/10 |

Self-written synthetic temporal benchmark (60 held-out cases across 6 cohorts) with strict pre-change timestamp isolation. Measures deterministic system behavior across arms; does not claim prevented production outages or live customer savings.

- For actual pytest runs across all five Payments stages (including weakened assertions) plus Inventory and Scheduling domains, follow the [local replay instructions](testing-instructions.md#local-replay). The verifier compares test identities and failures with the [captured histories](../packages/demo-data/recorded-runs/billing-retry-runs.json).
- For the pre-registered human usability and diagnostic pilot design, see the [impact study protocol](impact-study-protocol.md) and `evaluation/study-analyzer.ts` (no human sessions have been recorded yet).
- The [development log](progress.md) records a separate run of the reference reviewer on five examples. It caught 0/2 buggy cases at baseline and 1/2 with the rule, with 0/3 false alarms in each arm. This single comparison cannot predict performance on another case set or with a third-party reviewer.
