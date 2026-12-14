# Close Call Replay Pipeline Setup

Close Call replays saved behavioral challenges in **your own Bitbucket Pipelines** using patch files **your team committed** to the repository. Close Call never stores your source code and passes only two strictly validated identifiers (`CC_CHALLENGE_ID` and `CC_RUN_ID`).

## Enablement & setup

1. **Add the custom pipeline:** Copy the `close-call-replay` section from [`close-call-replay.yml`](close-call-replay.yml) under `pipelines.custom` in your repository's `bitbucket-pipelines.yml`.
2. **Enable Pipelines and Bitbucket Tests [Beta]:** Enable Pipelines on the repository and ensure JUnit XML test reporting is active so step test reports are readable by the Pipelines Test Reports API.
3. **Configure repository variables** (*Repository settings → Pipelines → Repository variables*):
   - `CC_TEST_COMMAND`: your normal test command writing JUnit XML to `test-results/`, for example:
     ```bash
     python -m pytest --junit-xml=test-results/junit.xml
     ```
   - `CC_DIRECT_TEST_COMMAND` *(optional, enables discovery-vs-assertion diagnosis)*:
     ```bash
     python -m pytest tests/operations_check.py --junit-xml=test-results/direct/junit.xml
     ```
     Keep `CC_DIRECT_TEST_COMMAND` unset unless the target test file exists on the branch being tested (the demo pipeline in `demo-repo/bitbucket-pipelines.yml` detects a moved file automatically).
4. **Commit challenge patches** under `.closecall/challenges/<challengeId>/`:
   - `original.patch` — reverts the fix to reproduce the original defect (e.g., duplicate payment capture `A, A` on retry `A, A, B`)
   - `overcorrection.patch` — applies the over-broad fix that rejects valid cases (e.g., one capture per order blocking authorized second shipment `B`)
5. **Connect the Bitbucket companion app (`apps/bitbucket`):**
   - In Jira, open **Apps → Close Call → Settings & bridge**, copy the `cc-bridge` web trigger URL, and rotate/copy the HMAC-SHA256 shared secret.
   - In Bitbucket, open **Workspace settings → Close Call bridge** and save both values (stored exclusively in Forge secret storage via `kvs.setSecret()`).

Use a build image with Bash, Git, and your test runner installed. Test commands execute strictly inside the team's own Bitbucket Pipelines environment.

## Automated collection & recovery

1. **Triggered replay (`onPush` → `report.replay_started`):** When the bridge is configured and replays are enabled for a watched branch, `apps/bitbucket` checks active challenges for the repository, triggers the custom `close-call-replay` pipeline with `CC_CHALLENGE_ID` and a fresh `CC_RUN_ID`, and posts a signed `report.replay_started` HMAC-SHA256 envelope recording the `pipeline_uuid`.
2. **Signed multi-variant collection (`onBuildStatus` → `report.replay_result`):** When the `close-call-replay` pipeline finishes, `apps/bitbucket` resolves the pipeline UUID (even when Bitbucket's `build-status` event supplies a non-UUID build key) and reads test outcomes across all three variants (`corrected`, `original`, `overcorrection`) plus the optional `direct` run. Because Bitbucket Cloud's `/test_reports/test_cases` API intentionally omits **passed** test cases, the pipeline snippet prints a compact, source-free `CLOSE_CALL_JUNIT_SUMMARY={"testsSelected":[...],"failedTests":[...],"patchDidNotApply":false}` line parsed from `test-results/junit.xml`, which `apps/bitbucket` reads via the existing `read:pipeline:bitbucket` scope (falling back to `/test_reports/test_cases` when absent) and submits as a single signed `report.replay_result` envelope to `cc-bridge`.
3. **Normal-build test watching (`onBuildStatus` → `report.test_report`):** Normal branch builds submit deduplicated JUnit selected-test summaries (`pipeline_uuid` deduplicated) so Close Call can detect dropped tests on ordinary green builds.
4. **Scheduled recovery (`onDailyScheduled` → `lookup.pending_replays`):** If a build-status event is dropped or delayed, the companion's daily scheduled trigger queries `lookup.pending_replays`, inspects completed Bitbucket pipelines for unfinished runs, and delivers any missed signed `report.replay_result` or `report.test_report` payloads. On the main app side, `recoverAbandonedJobs` expires stale pending replays without letting older runs overwrite a newer completed replay status (out-of-order protection).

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
- If `git apply` fails because a committed patch no longer applies cleanly, the pipeline writes a marker file under `test-results/`. Close Call marks the run **`inconclusive`** (`patch_apply_failed`) rather than pretending protection is intact or lost.
- Incomplete JUnit reports, mismatched commits, stale challenge revisions, or runner errors also produce **`inconclusive`** and **never clear** an active `protection_lost` alert.
- Replays establish **`Demonstrated`** / `protected` status — a replay **never** grants **`Observed`** credit.

## Limits of manual replay

- Manually triggering `custom: close-call-replay` from the Bitbucket UI without an active tracked `CC_RUN_ID` created by Close Call is useful for inspecting JUnit step outputs directly, but it does **not** automatically overwrite the seeded Jira demonstration's labeled **`Recorded run`** history.
- For zero-account local reproduction across all 5 Payments stages (`before`, `moved`, `direct`, `weakened`, `restored`) plus Inventory and Scheduling (21 `pytest` runs), run `demo-repo/.venv/bin/python verify-replay.py` (see [`demo-repo/SCENARIOS.md`](../demo-repo/SCENARIOS.md)).
