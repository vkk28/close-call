# Close Call Impact & Usability Study Protocol

> **Current status:** `protocol_ready_no_human_sessions` — No independent human study sessions have been conducted or imported yet. This document defines the pre-registered protocol and anonymized analysis workflow (`evaluation/study-analyzer.ts`) so consented pilot sessions can be evaluated without bias, blame, or fabricated claims.

## Purpose & Scientific Honesty Rules

This protocol measures whether Close Call helps engineers diagnose lost protection, transfer behavioral lessons across teams, and understand evidence states faster and more accurately than ordinary tools.

To preserve trust and honesty:

1. **No fabricated data.** Never estimate hypothetical prevented-outage dollar savings or extrapolate pilot task results into production outage claims.
2. **Exact denominators.** Every summary reports exact `n`, numerator/denominator counts, medians, and paired deltas rather than selective anecdotes.
3. **Zero personal attribution.** Participant logs use anonymized codes (`P01`–`P9999`) validated by Zod (`/^P\d{2,4}$/`). Names, emails, Atlassian account IDs, and employer identifiers are never stored in session files.
4. **No performance evaluation.** Study tasks measure tool clarity and diagnostic workflow, never individual engineer skill or productivity.

---

## Study A: Randomized Crossover — Lost Protection Diagnosis

- **Design:** Within-subject randomized crossover (`control_first` vs `close_call_first`) on two matched protection-loss scenarios (e.g., billing retry discovery gap vs inventory over-reservation weakened assertion).
- **Arms:**
  - `ordinary_tools`: Repository history, pytest output, Jira issue, and Confluence specification without Close Call.
  - `close_call`: Defense Map, Protection Claim Card, Protection Loss Investigation (revision interval + mechanism), and Counterexample Playground.
- **Recorded fields per arm:**
  - `secondsToDiagnose` (non-negative seconds to identify the losing revision range and failure mechanism)
  - `diagnosedCorrectly` (boolean: correctly identified why protection was lost)
  - `proposedOvercorrection` (boolean: proposed fix broke a legitimate exception)
  - `preservedLegitimateException` (boolean: proposed fix kept the documented legitimate exception passing)
- **Primary comparisons:** Paired difference in `medianSecondsToDiagnose` (`ordinaryTools - closeCall`), proportion diagnosed accurately, and overcorrection avoidance rate.

---

## Study B: Cross-Team Behavioral Knowledge Transfer

- **Design:** A participant working in a sibling service (e.g., Refunds or Checkout) modifies code that shares an underlying behavioral hazard with a prior Billing close call.
- **Condition:** The participant receives no direct verbal handoff from the original team; they rely on Close Call's Cross-Team Verification Matrix, Dependencies & Drift view, and IDE MCP `query_org_memory`.
- **Recorded fields:**
  - `discoveredPriorLessonWithoutDirectContact` (boolean)
  - `appliedLessonCorrectly` (boolean: verified their own service against the shared behavioral constraint without breaking local exceptions)
  - `falseWarningRaised` (boolean: flagged a non-issue caused by stale or inapplicable guidance)

---

## Study C: Zero-Walkthrough First-Impression Usability

- **Design:** First-time user opens Close Call with no verbal walkthrough or coaching.
- **Task:** Complete the 60-second counterexample challenge on the Welcome Hero, inspect one Protection Claim Card, and explain the difference between a historical milestone (`Demonstrated` once) and current state (`Lost` or `Stale`).
- **Recorded fields:**
  - `secondsToFirstInsight` (time to reproduce a counterexample or locate the lost safeguard)
  - `completedCoreWorkflow` (boolean)
  - `understoodProtectionStates` (boolean: accurately distinguished historical proof from current verification)
  - `confusionNotes` (short de-identified friction notes, max 240 chars each)

---

## Running the Anonymized Analyzer

Session logs conform to `StudyDatasetSchema` in [`evaluation/study-analyzer.ts`](../evaluation/study-analyzer.ts).

Example anonymized payload:

```json
{
  "studyVersion": "2026.1",
  "studyA": [
    {
      "participantCode": "P01",
      "arm": "ordinary_tools",
      "order": "control_first",
      "secondsToDiagnose": 420,
      "diagnosedCorrectly": false,
      "proposedOvercorrection": true,
      "preservedLegitimateException": false
    },
    {
      "participantCode": "P01",
      "arm": "close_call",
      "order": "control_first",
      "secondsToDiagnose": 115,
      "diagnosedCorrectly": true,
      "proposedOvercorrection": false,
      "preservedLegitimateException": true
    }
  ],
  "studyB": [],
  "studyC": []
}
```

Programmatic evaluation:

```ts
import { analyzeImpactStudy } from './evaluation/study-analyzer.js';

const summary = analyzeImpactStudy(parsedJson);
console.log(JSON.stringify(summary, null, 2));
```

When called with empty arrays (`analyzeImpactStudy({})`), the analyzer explicitly outputs `"status": "protocol_ready_no_human_sessions"` and states that no independent human sessions have been imported yet.
