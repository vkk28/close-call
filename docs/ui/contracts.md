# Close Call UI Contracts & States (`docs/ui/contracts.md`)

Shared schemas live in `packages/contracts/src/`. Fixtures in `packages/contracts/fixtures/ui/` complement the UI interaction and service tests.

## 1. Issue Panel (`jira:issuePanel`) & Issue Context (`jira:issueContext`)

- **Resolvers:** `getIssueCloseCalls` (`GetIssueCloseCallsInput` → `GetIssueCloseCallsResponse`), `confirmCloseCall`, `dismissSuggestion`, `reportCloseCall`, `inferArea`, `createJiraComponentForArea`, `getSettings`.
- **Permissions:** Suggestions render **only** to `visible_to` ("Visible only to you until confirmed"). Restricted close calls increment `restrictedCount` and display `"1 close call from a restricted source"`. Catcher names render only for project team members; others see `"one person"`.
- **States:**
  - `loading`: Calm neutral loading message.
  - `empty`: Plain guidance + `"Report a close call"` action button.
  - `populated`: Advisories (Protection lost first, never naming a person), foreshadowing note, private suggestion cards (pre-filled with one-click Confirm, Edit fields, Confidential checkbox, Hide my name checkbox, Dismiss reasons, optional Create Jira component only when `canCreateJiraComponent === true`), and confirmed close calls.
  - `error`: Non-blocking inline error message with Retry.
  - `restricted_stub`: Displays `"1 close call from a restricted source"` (or `<N> close calls from restricted sources`).
  - `budget_exhausted`: Notice banner indicating rules-only detection.
  - `demo_data`: Every demo item carries a `"Demo data"` tag.

Manual reports let the viewer choose the area, fault vector and catching layer. A missing test is opt-in. Confidential reporting skips external writes. The issue panel gets project choices without account mappings or site configuration. Changing work items clears pending edits.

## 2. Project Page (`jira:projectPage` — Custom UI)

The three tabs are **Defense map**, **Holes & exercise** and **Callbacks**. Arrow keys, Home and End move between them.

### 2a. Defense Map
- **Resolvers:** `getDefenseMap` (`MapModel`), `getCell` (`GetCellResponse`), `getExcludePersonView` (`GetExcludePersonResponse`, team-only).
- **States:**
  - `loading`, `empty`, `populated`, `error`
  - `not_enough_data` (`totals.recordedCloseCalls < map.minMapCount`): Displays `"Not enough data yet"` instead of percentages.
  - `too_few_to_size` (`cell.sized === false`): Hatched cell labeled `"too few to size"`.
  - `graph_unavailable`: Displays `"Couldn't check the Teamwork Graph; used Jira data."`
  - `protection_lost`: Prominent card `"<Area> · <fault vector> protection lost in the normal build"` with actions **Compare runs**, **Open repair**, **Replay after repair**.
  - `exclude_person` (team-only): Displays per-vector counts of saves with no other recorded defense after them, with explicit non-simulation disclaimer.
  - `table_view`: Accessible tabular mirror of every slice × fault vector cell.
  - `demo_data`: `"Demo data"` badge in header when `hasDemoData === true`.

### 2b. Hole & Challenge Detail + Sample Exercise + Recorded Runs
- **Resolvers:** `getHole` (`HoleDetail`), `recordOwnerConfirmation`, `confirmDrill`, `runSampleExercise` (`SampleExerciseResult`), `getRecordedRuns` (`RecordedRunsResponse`).
- **States:**
  - Evidence labels shown independently with dates: **Patched**, **Demonstrated**, **Observed**, with provenance **Attested** or **CI-confirmed**.
  - Protection status badges: `protected`, `protection_lost`, `needs_recheck`, `inconclusive`, `unverified`.
  - `"No challenge recorded yet"` when `challenge === null`.
  - Sample exercise widget strictly accepts operation tokens (`A`–`Z`) via chip buttons/token picker (never free-form program code) and always displays `"Sample exercise: built-in model, not your code"`.
  - **Replay history** labels the recorded comparison and shows timestamps, commit IDs, outcomes and expandable test selections. A discovery explanation requires a miss in the moved build and a successful direct run on the same commit. The sample repair and replay actions explain the steps and leave the recorded map unchanged.

### 2c. Callbacks Inbox & Source Drafts
- **Resolvers:** `getCallbackInbox` (`CallbackInboxResponse`), `getCallbackDrafts`, `approveCallback`, `withdrawCallback`, `startExposureCheck`, `getExposureCheck`, `confirmExposureCheck`, `reassessFix`, `respondToCallback`, `proposeContrastPair`, `approveContrastPair`, `acceptContrastPair`, `disputeContrastPair`.
- **Realtime:** Subscribes to `cc-job-<jobId>` via `@forge/bridge` `realtime.subscribeGlobal` using the signed `realtimeToken` (payload carries `{ jobId, kind, status, step, completed, total }` ONLY; UI refetches `getExposureCheck` on status `done`).
- **States:**
  - `queued` / `running`: Progress indicator driven by Realtime channel + polling fallback.
  - `draft_assessment`: Card titled `"From cited docs and records"` carrying `"Draft assessment"` label until confirmed.
  - `no_fix_proposed`: Fit answer renders `"No fix proposed"`.
  - `no_safeguard`: Protection answer renders `"No matching safeguard found in the records checked."`
  - `needs_recheck`: Highlighted when a cited Confluence page was edited.
  - `hidden_conclusion`: Explains answer is hidden due to source permissions (never leaks quotes or conclusions).
  - `disputed` keeps the contrast pair out of the source challenge.
  - Source administrators can edit the lesson and optional fix before sending. Outgoing cards show explicitly shared replies. `getPendingContrastPairs` returns only receiver-approved examples for visible source records. Private receiver citations remain with the receiver.

## 3. Global Page (`jira:globalPage`)

The page checks `getAdminAccess` before requesting configuration. The tabs are **Demo workspace**, **Try box**, **Guardrails & rule checks**, **Backfill & cross-team** and **Settings & bridge**. **Developer console** requires a development installation and administrator access. A zero budget pauses the corresponding tier. Rotation requires confirmation and the returned secret can be hidden. Demo setup is polled, with manual refresh and recovery for partial batches.

- **Realtime:** `cc-job-<jobId>` for backfill jobs and rule checks.
- **States:** `loading`, `empty`, `populated`, `error`, `budget_exhausted`, `graph_unavailable`, `job_running`, `remove_confirmation_required` (typed confirmation required before `removeDemo`).

## 4. Dashboard Gadget, Confluence Macro & Byline, Bitbucket Companion

The dashboard gadget and macro require a saved Jira project key. Unconfigured surfaces offer setup instructions. Embedded reads support retry and discard stale responses when the host changes. Workspace settings and the PR card use separate Forge functions. Changing the bridge URL requires the secret to be supplied again.

- **Dashboard Gadget:** `getGadgetSummary` — counts of recorded close calls, escapes, open holes, and lost-protection alerts (`loading`, `empty`, `not_enough_data`, `populated`, `demo_data`, `error`).
- **Confluence Macro:** `getMacroMap` — toggles between `map_summary` and `design_checklist` (M8).
- **Confluence Byline:** `getPageCloseCalls` — linked close calls + restricted count stub.
- **Bitbucket PR Card (M8):** `getPrCardData` — close call count, open holes, lost-protection advisories (never names people, zero graph data).
- **Bitbucket Settings (M8):** `getBridgeSettings`, `saveBridgeSettings` — bridge web trigger URL, secret (write-only input), main branch, replay toggle.
