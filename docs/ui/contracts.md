# Close Call UI Contracts & States (`docs/ui/contracts.md`)

Shared schemas live in `packages/contracts/src/`. Fixtures in `packages/contracts/fixtures/ui/` complement the UI interaction and service tests.

## 1. Issue Panel (`jira:issuePanel`) & Issue Context (`jira:issueContext`)

- **Resolvers:** `getIssueCloseCalls` (`GetIssueCloseCallsInput` → `GetIssueCloseCallsResponse`), `confirmCloseCall`, `dismissSuggestion`, `reportCloseCall`, `inferArea`, `createJiraComponentForArea`, `getSettings`.
- **Permissions:** Suggestions render **only** to `visible_to` ("Visible only to you until confirmed"). Restricted close calls increment `restrictedCount` and display `"1 close call from a restricted source"`. Catcher names render only for project team members; others see `"one person"`.
- **States:**
  - `loading`: Calm neutral loading message.
  - `empty`: Plain guidance + `"Report a close call"` action button at the top.
  - `populated`: One urgent protection-lost advisory (affected area + `"Project (<KEY>) → Close Call → Compare runs"` route) and `"Report a close call"` in the first action row; remaining advisories grouped by area under collapsible `"Other risks (<N>)"`; recorded items display consequence first, one status, date, and a `"Show details"` disclosure (showing 3 initially with `"View all <N>"`); private suggestion cards distinguish `"Unassigned"` vs `"Create new area…"`, show character counters (`280` / `80` / `600`), disabled reasons, collapsed dismiss selector, pre-confirmation `"What happens when you confirm"` summary, confidential clearing of stale external choices (enforced client & server), and post-save separation of saved records, created references, unsent drafts, and partial failures.
  - `error`: Non-blocking inline error message with Retry; preserves draft edits on transient save failures.
  - `restricted_stub`: Displays `"1 close call from a restricted source"` (or `<N> close calls from restricted sources`).
  - `budget_exhausted`: Notice banner indicating rules-only detection.
  - `demo_data`: Every demo item carries a `"Demo data"` tag.

Manual reports let the viewer choose the area, fault vector and catching layer. A missing test is opt-in. Confidential reporting skips external writes. The issue panel gets project choices without account mappings or site configuration. Changing work items clears pending edits.

## 2. Project Page (`jira:projectPage` — Custom UI)

The five tabs are **Defense map**, **Protection gaps & exercise**, **Team requests**, **Changes at risk**, and **Setup & privacy**. Arrow keys, Home, and End move between them. Empty projects lead with a single focused start screen (**Explore a complete example** primary, **Try a challenge**, **Check project setup**) and hide zero-value metrics and unused view controls until data applies.

### 2a. Defense Map
- **Resolvers:** `getDefenseMap` (`MapModel`), `getProtectionEffectiveness` (`ProtectionEffectivenessResponse`), `getCell` (`GetCellResponse`), `getExcludePersonView` (`GetExcludePersonResponse`, team-only), `getPatternTimeline` (`PatternTimelineResponse`).
- **States:**
  - `loading`, `slow_startup` (> 3s offers **Explore a complete example** and **Refresh now**), `empty`, `empty_window` (offers **Check last 180 days**), `populated`, `error`
  - `not_enough_data` (`totals.recordedCloseCalls < map.minMapCount`): Displays `"Not enough data yet"` instead of percentages.
  - `too_few_to_size` (`cell.sized === false`): Hatched cell labeled `"too few to size"`.
  - `graph_unavailable`: Displays `"Couldn't check the Teamwork Graph; used Jira data."`
  - `protection_lost`: Prominent card `"<Area> · <fault vector> protection lost in the normal build"` with actions **Compare runs**, **Open repair** (real accessible Jira key only), and contextual **View recorded repair** / **How to rerun in Bitbucket** / **Review repair steps**.
  - `exclude_person` (team-only): Displays per-vector counts of saves with no other recorded defense after them, with explicit non-simulation disclaimer.
  - `map_and_table`: Synchronized **Map** (SVG + narrow-viewport vertical compact list by risk) and **Table view** using explicit `"N slipped through"` / `"0 caught of N reaching <Layer>"` labels.
  - `demo_data` / `read_only_sample`: Sticky **Read-only example** bar (`Practice here without changing your project.` + **Exit example**); sample timeline uses **Example snapshot** instead of live status.

### 2b. Protection Gaps, Compare Runs & Interactive Challenges
- **Resolvers:** `getHole` (`HoleDetail`), `investigateProtectionLoss` (`ProtectionLossInvestigation`), `createRepairWorkItem`, `recordOwnerConfirmation`, `confirmDrill`, `runSampleExercise` (`SampleExerciseResult`), `getRecordedRuns` (`RecordedRunsResponse`, optional stage labels).
- **States:**
  - Live CI-only cases render via `investigateProtectionLoss` even when `getRecordedRuns` returns zero rows. `normalBuildPassed` is `boolean | null` (`Ordinary build unknown` when no independent `test_report_checks` record matches). Stale `challengeRevision` mismatches warn explicitly.
  - Compare runs leads with **Earlier build** vs **At the selected build**, the `$60` (`A + B` vs `A + A`) comparison for payment cases, separated dated **After repair** evidence (never grants `Observed`), one contextual next action (with explicit confirmation before `createRepairWorkItem`), direct **Why one charge per order breaks Refunds** link, and expandable `<details>` for check diffs and unified run history.
  - Unverified cases with no matching replay (e.g., Inventory `SAMPLE-310`) show `"<Area> has a test, but no replay has verified it yet."` and never inherit another case's evidence or practice domain.
  - Evidence labels shown independently with dates: **Patched**, **Demonstrated**, **Observed**, with provenance **Attested** or **CI-confirmed**.
  - Standalone **Try a challenge** opens **Counterexample discovery** (`"Can you make a broken payment look correct?"`), **Blind challenge mode** (`Predict → Diagnose → Reveal → Next case`, `"Your guess stays in this tab."`), and **Ledger simulator** (`>= 32px` touch-friendly token removal controls) directly.

### 2c. Team Requests (Callbacks) & Changes at Risk (Dependencies & Drift)
- **Resolvers:** `getCallbackInbox`, `getCallbackDrafts`, `approveCallback`, `withdrawCallback`, `startExposureCheck`, `getExposureCheck`, `confirmExposureCheck`, `reassessFix`, `respondToCallback`, `proposeContrastPair`, `approveContrastPair`, `acceptContrastPair`, `disputeContrastPair`, `getDependencyIntelligence`, `getCrossTeamVerificationMatrix`, `recordTeamVerification`, `getDecisionDriftEvents`, `reviewDecisionDrift`.
- **Deliberate defaults:** **Changes at risk** starts with **Choose outcome…** and team-only visibility (`sharedApproved: false`), resetting on case/project/revision change and after success; substantive drift approval announces **Revalidation needed** unless a job is confirmed queued. **Team requests** starts with **Choose response…** (never preselecting Adopt), warns and blocks Adopt on `fit: conflicts` without explicit acknowledgment, previews Adapt contrast guidance, places final send controls **after** editable fields + de-identified preview + permitted audience, scopes errors per row, clears unsent edits on project/mode change, and disables all writes in read-only sample mode.
- **Realtime:** Subscribes to `cc-job-<jobId>` / `cc-project-<projectId>` via `@forge/bridge` `realtime.subscribeGlobal`; shows **Connected** only after subscription resolves, provides actionable disconnected/refresh recovery, and stays strictly offline in sample mode.

## 3. Global Page (`jira:globalPage`)

The page checks `getAdminAccess` before loading sections independently via `Promise.allSettled` (a failed aggregate never blanks unrelated settings) and protects dirty budget/Graph inputs from background refresh overwrites. The tabs are **Demo workspace** (leading with the safe read-only route and separating creation, reset, and typed removal), **Preview a comment or code change** (explains rules-only default vs optional external Gemini usage and per-request cap counting, clears stale results on edits, shows **No Close Call record created**), **Guardrails & rule checks** (hides empty model metadata, collapses raw rendered text, distinguishes **No check run yet** from unavailable/running/completed, validates labeled JSON per row, shows baseline/new/false alarms before approval), **Backfill & cross-team** (live key preview, rejects comma-only/invalid keys), and **Settings & bridge** (groups LLM usage with limits, humanizes Graph job names, separates save/pairing/replay verification, clears revealed secret on tab leave, and reports truthful readiness statuses `Verified`, `Configured`, `Ready`, `Using Jira fallback`, `Needs setup`, `Unknown`). **Developer console** requires a development installation and administrator access and distinguishes invalid JSON, permission denial, and resolver failure.

## 4. Dashboard Gadget, Confluence Macro & Byline, Bitbucket Companion

The dashboard gadget and macro require a saved Jira project key (showing key examples and invalid-key errors) and present project, period, current losses (`Showing 3 of N` when capped), and one next step **before** general totals. Both include the protection-lost count; the design checklist labels `Patched` as historical. The Confluence byline explains what links records and where to look next when empty, and shows the newest 3 permitted items with date, protection state, total, and **Show more** while keeping restricted counts separate. The Bitbucket PR card leads with **This pull request** (explicitly noting zero file matches cannot certify a PR) followed by aggregate-only **Repository history**. Bitbucket bridge settings clarify that leaving the secret blank only works when the saved URL is unchanged, require the secret again on URL changes with field-level errors, mask the secret, clear stale success on edit, and distinguish **Configuration saved** from **Connection verified**.
