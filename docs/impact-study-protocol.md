# Close Call Impact & Usability Study Protocol

> **Current status:** `protocol_ready_no_human_sessions` — No independent human study sessions have been conducted or imported yet. This document defines the pre-registered protocol, facilitator kit ([`docs/study-kit/facilitator-script.md`](study-kit/facilitator-script.md)), empty anonymized template ([`docs/study-kit/anonymized-template.json`](study-kit/anonymized-template.json)), and Zod-validated CLI analyzer (`evaluation/study-analyzer.ts`) so consented pilot sessions can be evaluated reproducibly without bias, blame, or fabricated claims.

## Purpose & Scientific Honesty Rules

This protocol measures whether Close Call helps engineers understand protection states on first use, diagnose lost protection accurately without overcorrection, and transfer behavioral lessons across teams without verbal handoffs.

1. **No fabricated data.** Never fabricate participants, quotes, hypothetical prevented-outage dollar savings, or extrapolate pilot task results into production outage claims.
2. **Exact denominators — never drop unsuccessful attempts.** Every summary reports exact `n`, numerator/denominator counts, wrong answers, timeouts, medians, and paired deltas.
3. **Zero personal attribution.** Participant logs use anonymized codes (`P01`–`P9999`) validated by Zod (`/^P\d{2,4}$/`). Names, emails, Atlassian account IDs, and employer identifiers are rejected by the analyzer. Keep participant-level records private outside Git.
4. **Explicit quote consent.** Direct participant quotes may be published only when `quotePublicationConsent: true` is recorded with explicit written permission.
5. **No performance evaluation.** Study tasks evaluate tool clarity and diagnostic workflow, never individual engineer skill or productivity.

---

## Pre-Registered Time Limits, Incomplete Pairs & Outcome Rules

| Rule | Specification |
| --- | --- |
| **Execution order** | Run **Study C first** (uncoached first impression), then **Study A** (crossover), then **Study B** (cross-team transfer). |
| **Target sample size** | 8–12 independent consented participants if available; a smaller transparently reported pilot is accepted. |
| **Time limits** | Study C: **300s (5 min)**; Study A: **600s (10 min) per arm**; Study B: **600s (10 min)**. |
| **Timeouts & wrong answers** | Timeouts are marked `timedOut: true`, capped at `timeLimitSeconds` in median/paired time summaries, counted as `diagnosedCorrectly: false`, and reported explicitly under `timedOutCount`. Incorrect non-timed-out answers are reported explicitly under `wrongAnswers`. Neither is ever silently dropped. |
| **Incomplete Study A pairs** | If a participant completes only one arm, that record stays in the overall arm denominator (`ordinaryTools.n` or `closeCall.n`) and is listed in `pairedComparison.incompleteParticipants`. Paired deltas (`medianPairedSecondsDelta`, paired accuracy counts) are computed strictly over complete pairs (`completePairs`). |
| **Duplicate records** | Duplicate `(participantCode, arm)`, duplicate `(participantCode, taskId)` in Study A, or duplicate `participantCode` in Study B / Study C are rejected with a hard validation error. |
| **Primary vs. secondary outcomes (Study A)** | Original measures (`secondsToDiagnose`, `diagnosedCorrectly`, `proposedOvercorrection`, `preservedLegitimateException`) are preserved unchanged. **Secondary outcome:** `secondaryCorrectMechanismAndPreservedException` counts participants who completed within the time limit, identified the correct mechanism (`diagnosedCorrectly: true`), avoided overcorrection (`proposedOvercorrection: false`), **and** preserved the legitimate exception (`preservedLegitimateException: true`). |

---

## Study C (Run First): Zero-Walkthrough First-Impression Usability

- **Design:** First-time user opens Close Call with **no verbal walkthrough or coaching** (either Read-Only Example Workspace or fresh seeded project).
- **Task (300s limit):** Reproduce a passing-test blind spot, inspect a Protection Claim Card, and explain the difference between a historical milestone (`Demonstrated` once) and current protection (`Lost` or `Stale`).
- **Recorded fields:** `secondsToFirstInsight`, `timedOut`, `completedCoreWorkflow`, `understoodProtectionStates`, `confusionNotes` (max 240 chars each), `quotePublicationConsent`.

---

## Study A: Randomized Crossover — Lost Protection Diagnosis

- **Design:** Within-subject randomized crossover balancing **both arm order** (`control_first` vs `close_call_first`) **and matched task assignment** (`billing_retry` vs `inventory_reservation`) across four balanced slots (see [`facilitator-script.md`](study-kit/facilitator-script.md)).
- **Arms (600s limit each):**
  - `ordinary_tools`: Repository history, pytest output, Jira issue, and Confluence specification without Close Call.
  - `close_call`: Defense Map, Protection Claim Card, Protection Loss Investigation (revision interval + mechanism), and Counterexample Playground.
- **Recorded fields:** `participantCode`, `arm`, `order`, `taskId`, `secondsToDiagnose`, `timeLimitSeconds`, `timedOut`, `diagnosedCorrectly`, `proposedOvercorrection`, `preservedLegitimateException`.

---

## Study B: Cross-Team Behavioral Knowledge Transfer

- **Design:** A participant working in a sibling service (Refunds / Checkout) modifies retry behavior without speaking to the original Billing team (600s limit).
- **MCP Protocol Amendment Rule:** If external MCP is unavailable during a session, the facilitator must document `mcpAvailable: false` and a `protocolAmendmentId` (e.g. `"AMEND-B1-NO-MCP"`) **before** running the modified task via the Defense Map Cross-Team Matrix and Dependencies & Drift views. The analyzer rejects `mcpAvailable: false` without a recorded amendment ID and reports amended sessions explicitly in `limitations`.
- **Recorded fields:** `participantCode`, `mcpAvailable`, `protocolAmendmentId`, `secondsToComplete`, `timedOut`, `discoveredPriorLessonWithoutDirectContact`, `appliedLessonCorrectly`, `falseWarningRaised`.

---

## Running the Reproducible Analyzer

Run against the empty template (verifies `protocol_ready_no_human_sessions`):

```sh
npm run eval:study
```

Run against a private anonymized dataset stored outside Git:

```sh
npm run eval:study -- /path/to/anonymized-sessions.json
```

Synthetic test fixtures for the analyzer live exclusively in [`evaluation/eval.test.ts`](../evaluation/eval.test.ts) and are never mixed with participant records.
