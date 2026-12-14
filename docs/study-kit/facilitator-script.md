# Close Call Human Study Facilitator Script & Kit

> **Status:** Runnable study kit ready for owner-led recruitment and consented sessions (`protocol_ready_no_human_sessions`). Do not fabricate sessions, participant quotes, or financial/incident savings. Keep raw participant-level notes private and out of Git; store only anonymized aggregate outputs in public submission materials.

## 0. Pre-session checklist (owner responsibility)

1. Obtain informed consent (separate checkbox for optional de-identified quote publication: `quotePublicationConsent`).
2. Assign an opaque participant code (`P01`–`P9999`) from a private key kept outside the repository. Never put names, emails, employers, or Atlassian account IDs in JSON records.
3. Confirm environment readiness:
   - **Study C:** Open Close Call on an empty/fresh project (or the Read-Only Example Workspace) with zero verbal walkthrough.
   - **Study A:** Pre-assign randomization slot from the 4-cell schedule below (balancing both **arm order** and **task assignment**).
   - **Study B:** Check whether external MCP is enabled. If unavailable, record `mcpAvailable: false` and `protocolAmendmentId: "AMEND-B1-NO-MCP"` (using the Defense Map Cross-Team Matrix + Dependencies & Drift tabs instead of an IDE MCP client) **before** starting the session.
4. Remind the participant: *"We are testing whether Close Call is clear and accurate, never evaluating your individual performance. You may stop at any time."*

## 1. Randomization schedule for Study A (order × matched task)

Assign participants sequentially across the four balanced cells (aim for 8–12 independent participants; a smaller transparent pilot is still valid):

| Slot (mod 4) | Arm order (`order`) | First arm & task | Second arm & task |
| --- | --- | --- | --- |
| 1 | `control_first` | `ordinary_tools` → `billing_retry` | `close_call` → `inventory_reservation` |
| 2 | `close_call_first` | `close_call` → `billing_retry` | `ordinary_tools` → `inventory_reservation` |
| 3 | `control_first` | `ordinary_tools` → `inventory_reservation` | `close_call` → `billing_retry` |
| 4 | `close_call_first` | `close_call` → `inventory_reservation` | `ordinary_tools` → `billing_retry` |

---

## 2. Session flow (Run Study C first!)

### Part 1 — Study C: Zero-walkthrough first impression (time limit: 300s / 5 min)

**Facilitator prompt (read verbatim; give NO hints or coaching):**
> "Here is Close Call opened for the first time. Without any walkthrough from me, please explore the interface to: (1) reproduce a case where a passing test misses a duplicate payment capture, (2) inspect the protection status card, and (3) tell me in your own words the difference between a historical milestone like 'Demonstrated' and current status like 'Lost' or 'Stale'. Think aloud if comfortable. You have 5 minutes."

**Record:**
- `secondsToFirstInsight`: elapsed seconds until participant reproduces a counterexample or identifies the lost safeguard (cap at `300` and set `timedOut: true` if 5 minutes elapse).
- `completedCoreWorkflow`: `true` if participant completed (1) and (2) within 300s.
- `understoodProtectionStates`: `true` if participant accurately distinguishes historical proof from current active protection.
- `confusionNotes`: short de-identified UI friction notes (<= 240 chars each).
- `quotePublicationConsent`: `true` only with explicit written consent.

### Part 2 — Study A: Randomized crossover diagnosis (time limit: 600s / 10 min per arm)

**Facilitator prompt for each arm:**
- **`billing_retry` task:** *"Two ordinary builds both report 4 passing tests. Identify (a) why retry protection stopped working and which revision/mechanism caused it, and (b) propose a fix that catches duplicate capture of shipment A while still allowing an authorized second shipment B."*
- **`inventory_reservation` task:** *"Ordinary unit tests are green on inventory reservations. Identify (a) why duplicate reservation protection stopped catching retries, and (b) propose a fix that blocks duplicate reservation R1 while preserving legitimate split-warehouse reservations R1 + R2."*

**Scoring rules (record every attempt — never drop failures or timeouts):**
- Cap time at `600` seconds and set `timedOut: true`, `diagnosedCorrectly: false` if the timer expires.
- `diagnosedCorrectly`: `true` only when the participant identifies the actual failure mechanism (discovery gap vs weakened assertion) and losing revision range.
- `proposedOvercorrection`: `true` if the proposed fix blocks the legitimate exception (e.g., "one capture per order" or "one reservation per order").
- `preservedLegitimateException`: `true` if the proposed fix explicitly keeps the valid second shipment / split-warehouse reservation working.
- **Secondary outcome (computed automatically by analyzer):** `correctMechanismAndPreservedException` (`!timedOut && diagnosedCorrectly && preservedLegitimateException && !proposedOvercorrection`).

### Part 3 — Study B: Sibling-service knowledge transfer (time limit: 600s / 10 min)

**Facilitator prompt:**
> "You work on a sibling service (Refunds / Checkout) that shares `payment-client` retry logic. You cannot message the Billing team directly. Using only the available Close Call tools/views, check whether an earlier lesson applies to your planned retry change, verify how to apply it without breaking your team's split-shipment exception, and note any warnings you would raise."

**Record:**
- `mcpAvailable`: `true` (connected MCP client) or `false` (must record `protocolAmendmentId`, e.g. `"AMEND-B1-NO-MCP"`).
- `secondsToComplete`: elapsed seconds (capped at `600` with `timedOut: true` on expiration).
- `discoveredPriorLessonWithoutDirectContact`, `appliedLessonCorrectly`, `falseWarningRaised`.

---

## 3. Running reproducible analysis

Copy [`anonymized-template.json`](anonymized-template.json) to a private local file outside Git (e.g., `/tmp/close-call-study-results.json`), fill in anonymized records, and run from the `close-call/` repository root:

```sh
npm run eval:study -- /tmp/close-call-study-results.json
```

Running without arguments verifies the empty template and confirms `"status": "protocol_ready_no_human_sessions"`:

```sh
npm run eval:study
```

## 4. Handling incomplete pairs & usability fixes

- **Incomplete Study A pairs:** Keep single-arm records in the JSON file. The analyzer retains them in overall arm counts (`ordinaryTools.n`, `closeCall.n`) and explicitly lists them in `pairedComparison.incompleteParticipants` while computing paired deltas strictly over complete pairs.
- **Usability iteration:** After analyzing Study C friction notes, fix the highest-impact usability problem, log the change in [`docs/progress.md`](../progress.md), and retest with a fresh participant when available.
