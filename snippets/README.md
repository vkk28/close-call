# Close Call Replay Pipeline Setup

Close Call replays saved behavioral challenges in **your own Bitbucket Pipelines** using patch files **your team committed** to the repository. Close Call never stores your source code and passes only two strictly validated identifiers (`CC_CHALLENGE_ID` and `CC_RUN_ID`).

## Enablement & setup

1. **Add the custom pipeline and structured JUnit summary:**
   - Copy the `close-call-replay` section from [`close-call-replay.yml`](close-call-replay.yml) under `pipelines.custom` in your repository's `bitbucket-pipelines.yml`.
   - Also emit the compact, source-free `CLOSE_CALL_JUNIT_SUMMARY` line from `test-results/junit.xml` in your normal branch build step (see [`demo-repo/bitbucket-pipelines.yml`](../demo-repo/bitbucket-pipelines.yml)) because Bitbucket Cloud's `/test_reports/test_cases` API omits **passed** test cases.
2. **Enable Pipelines and JUnit reporting:** Enable Pipelines on the repository and ensure your test runner writes JUnit XML to `test-results/junit.xml` (enabling Bitbucket **Tests [Beta]** lets Bitbucket display failures natively as well).
3. **Configure repository variables** (*Repository settings → Pipelines → Repository variables*):
   - `CC_TEST_COMMAND`: your normal test command writing JUnit XML to `test-results/junit.xml`, for example:
     ```bash
     python -m pytest --junit-xml=test-results/junit.xml
     ```
   - `CC_DIRECT_TEST_COMMAND` *(optional, enables discovery-vs-assertion diagnosis)*:
     ```bash
     python -m pytest tests/operations_check.py --junit-xml=test-results/direct/junit.xml
     ```
     Keep `CC_DIRECT_TEST_COMMAND` unset unless the target test file exists on the branch being tested (the demo pipeline in [`demo-repo/bitbucket-pipelines.yml`](../demo-repo/bitbucket-pipelines.yml) checks for a moved file automatically).
4. **Connect the Bitbucket companion app (`apps/bitbucket`) and watched branch:**
   - In Jira, open **Apps → Close Call → Settings & bridge**, copy the `cc-bridge` web trigger URL, and rotate/copy the HMAC-SHA256 shared secret.
   - In Bitbucket, open **Workspace settings → Close Call bridge** ([`apps/bitbucket/src/frontend/settings.tsx`](../apps/bitbucket/src/frontend/settings.tsx)) and save:
     - **Main app web trigger URL** and **Bridge shared secret** (stored exclusively in Forge secret storage via `kvs.setSecret()`).
     - **Default branch watched for test reports** (`mainBranch`, default `main`). Both `onPush` and `onBuildStatus` monitor only this watched branch.
     - **Trigger `close-call-replay` custom pipeline on relevant pushes** (`replayEnabled`, enabled by default).
5. **Bind the repository to an active challenge ID and commit matching patches:**
   - Automatic push-triggered replays (`lookup.relevance`) match only **active** challenges (`challenges.status = 'active'`) whose `scope.repoRef` exactly equals `<workspace>/<repo_slug>` (for example `codegeist-2026_2808/close-call-demo`) and whose intended tests are registered in `safeguards` for that `repo_ref`.
   - **Current setup path:** Challenges are bound to a repository via the team-gated `proposeChallenge` resolver ([`apps/main/src/services/drillService.ts`](../apps/main/src/services/drillService.ts)), which creates the active challenge row, returns its ULID, and registers every intended test in `safeguards`. In `development`, invoke `proposeChallenge` from **Apps → Close Call → Developer console** (a standalone production UI form for creating custom-repository challenges is not yet built; production users explore recorded replays or challenges already linked in Jira).
   - Commit the two patch files under `.closecall/challenges/<challengeId>/` where `<challengeId>` matches that exact active challenge ULID (for example, `01M9TWKMGYEB5SSNAGCXFDAPXV` in the verified `2026-12-14` development replay; `01DEMO_CHALLENGE_RETRY0001` in `demo-repo/` is for local/recorded runs):
     - `original.patch` — reverts the fix to reproduce the original defect (e.g., duplicate payment capture `A, A` on retry `A, A, B`)
     - `overcorrection.patch` — applies the over-broad fix that rejects valid cases (e.g., one capture per order blocking authorized second shipment `B`)

Use a build image with Bash, Git, Python 3 (for the JUnit summary snippet), and your test runner installed. Test commands execute strictly inside the team's own Bitbucket Pipelines environment.

## Automated collection, test-identity fallback & recovery

1. **Triggered replay (`onPush` → `lookup.relevance` → `report.replay_started`):** On pushes to `cfg.mainBranch`, `apps/bitbucket` fetches forward changed files via Bitbucket's `/diffstat/{latestCommit}..{prevCommit}` (falling back to `/diffstat/{latestCommit}` on single-commit or initial pushes), queries `lookup.relevance` for active challenges bound to `<workspace>/<repo_slug>` whose scope paths, test files, CI config, or `needs_recheck` safeguards match (respecting the daily per-repo cap), triggers `custom: close-call-replay` with `CC_CHALLENGE_ID` and a fresh `CC_RUN_ID`, and posts signed `report.replay_started` recording the `pipeline_uuid`.
2. **Selected & passed test identities (`onBuildStatus` → `report.replay_result` / `report.test_report`):**
   - When a pipeline on `cfg.mainBranch` completes, `apps/bitbucket` resolves the real pipeline UUID (looking up recent pipelines by build number or commit SHA when Bitbucket's `build-status` event supplies a non-UUID build key).
   - It first calls Bitbucket's Pipelines Test Reports API (`GET .../steps/{stepUuid}/test_reports/test_cases`).
   - Because Bitbucket Cloud's `test_cases` API intentionally omits **passed** test cases (returning `[]` when every test passes), whenever no passed cases appear in the API response, `apps/bitbucket` reads the step log using its existing `read:pipeline:bitbucket` scope and parses the compact, source-free `CLOSE_CALL_JUNIT_SUMMARY={"testsSelected":[...],"failedTests":[...],"patchDidNotApply":false}` JSON line emitted from `test-results/junit.xml`.
   - For `close-call-replay` pipelines, all variant steps (`corrected`, `original`, `overcorrection`, and optional `direct`) are submitted in one signed `report.replay_result` envelope. For ordinary branch builds, deduplicated selected-test summaries (`pipeline_uuid` deduplicated) are submitted via `report.test_report`.
3. **Scheduled recovery (`onDailyScheduled` → `lookup.pending_replays`):** If a build-status event is dropped or delayed, the companion's daily scheduled trigger queries `lookup.pending_replays`, inspects completed Bitbucket pipelines for unfinished runs, and delivers any missed signed `report.replay_result` or `report.test_report` payloads. On the main app side, `recoverAbandonedJobs` expires stale pending replays without letting older runs overwrite a newer completed replay status (out-of-order protection).

## Expected variant outcomes & failure semantics

A healthy three-way replay requires the **same selected tests** across all three variants and expects intentional assertion failures on the two faulty variants:

| Variant step | Expected exit / test result | Interpretation if violated |
| --- | --- | --- |
| `original` (defect restored) | **Fail** (exit code `1` with test failure in JUnit) | **Protection lost** — `discovery_gap` if expected tests dropped out of normal selection (direct run still catches it), or **`assertion_weakened`** if all expected tests ran and passed while the defect survived. |
| `overcorrection` (over-broad fix) | **Fail** (exit code `1` with test failure in JUnit) | **Protection lost** — safeguard no longer guards the documented legitimate exception (e.g., authorized second shipment `B`). |
| `corrected` (current commit) | **Pass** (exit code `0`, 0 failures) | **Inconclusive / failed baseline** — normal suite did not pass cleanly. |
| `direct` *(optional)* | **Fail** on `original` when invoked | Diagnostic only — isolates a discovery gap, and **never clears** a normal-build `protection_lost` alert. |

**Patch and infrastructure errors:**
- Test commands must exit with code `1` on expected assertion failures (standard for `pytest`).
- If `git apply` fails because a committed patch no longer applies cleanly, the pipeline writes `test-results/patch-did-not-apply.txt` (reflected in `patchDidNotApply: true`). Close Call marks the run **`inconclusive`** (`patch_apply_failed`) rather than pretending protection is intact or lost.
- Incomplete JUnit reports, mismatched commits, stale challenge revisions, out-of-order older runs, or runner errors also produce **`inconclusive`** (or `staleOrder: true`) and **never clear** an active `protection_lost` alert.
- Replays establish **`Demonstrated`** / `protected` status — a replay **never** grants **`Observed`** credit.

## Limits of manual replay

- Manually triggering `custom: close-call-replay` from the Bitbucket UI without an active tracked `CC_RUN_ID` created by Close Call is useful for inspecting JUnit step outputs directly, but it does **not** automatically overwrite the seeded Jira demonstration's labeled **`Recorded run`** history.
- For zero-account local reproduction across all 5 Payments stages (`before`, `moved`, `direct`, `weakened`, `restored`) plus Inventory and Scheduling (21 `pytest` runs), run `demo-repo/.venv/bin/python verify-replay.py` (see [`demo-repo/SCENARIOS.md`](../demo-repo/SCENARIOS.md)).
