# A green build can lose duplicate payment capture protection

An order has two authorized `$30` shipments, **`A`** and **`B`**. A network retry sends **`A, A, B`**.

- The **defective ledger** records **`A, A`** (`$60` total — duplicate capture on `A`, missing `B`).
- The **correct ledger** records **`A, B`** (`$60` total — each authorized shipment captured once).
- An **over-broad fix** ("one capture per order") stops the retry of `A` but incorrectly blocks authorized shipment **`B`** (the exception **Refunds** identifies).

Because both `A, A` and `A, B` total `$60`, a test suite that checks only the total stays green even when duplicate payment capture protection is gone.

## Run all 21 local pytest executions

From `demo-repo/` with Python 3, Git, and `pytest`:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest -q
.venv/bin/python verify-replay.py
```

`verify-replay.py` applies the committed `.closecall/challenges/` patches in isolated temporary directories and executes `pytest` **21 times** (15 across all five Payments stages plus 3 each for Inventory and Scheduling). Inside the monorepo it also verifies exact JUnit test selections and failures against `packages/demo-data/recorded-runs/billing-retry-runs.json`. It leaves the working checkout and recorded history untouched.

| Scenario / Stage | Tests selected | Original defect | Overcorrection | Corrected |
| --- | ---: | --- | --- | --- |
| Payments — Before | 4 | Fail | Fail | Pass |
| Payments — Moved (discovery gap) | 1 | **Pass** | Fail | Pass |
| Payments — Direct file | 3 | Fail | Fail | Pass |
| Payments — Weakened assertion | 4 | **Pass** | Fail | Pass |
| Payments — Restored | 4 | Fail | Fail | Pass |
| Inventory — Stock reservation | 3 | Fail | Fail | Pass |
| Scheduling — DST recurrence | 3 | Fail | Fail | Pass |

- **Discovery gap (`moved`):** Renaming `tests/test_operations.py` to `tests/operations_check.py` drops normal pytest selection from 4 tests to 1 (`test_total`), letting the original duplicate-capture bug pass. Running `tests/operations_check.py` directly still catches it (`direct`), isolating discovery loss.
- **Weakened assertion (`weakened`):** All **4 tests** still run and pass on the normal build, yet relaxing `test_retry` to assert only the `$60` total lets the original `A, A` duplicate capture pass undetected.
- **Restored (`restored`):** Restoring exact operation-ledger assertions restores protection (`original` fails again across all 4 selected tests). A replay alone **never** earns `Observed` credit.

## Additional domains (Inventory & Scheduling)

The `domains/` directory contains real Python implementations, unit tests, and committed three-way challenge patches under `.closecall/challenges/` for two non-payment domains:

- **Inventory** (`domains/inventory/inventory.py`, challenge `01DEMO_CHALLENGE_INV000001`): repeated stock reservation deduplication vs blanket one-reservation-per-order overcorrection blocking split warehouse fulfillment.
- **Scheduling** (`domains/scheduling/scheduling.py`, challenge `01DEMO_CHALLENGE_SCHED0001`): recurring `09:00` local appointment across daylight-saving transitions vs un-deduplicated DST retry.

## Optional Bitbucket Pipelines exercises

Use the contents of `demo-repo/` as the root of a disposable Bitbucket repository (include `.closecall/`, omit `.venv/`, enable Pipelines and **Tests [Beta]**). See [`snippets/README.md`](../snippets/README.md) for companion bridge pairing, automated `onBuildStatus` variant collection, and `onDailyScheduled` recovery polling.

### Option A — Weakened assertion (same 4 green tests)
1. Push the baseline `demo-repo/` commit and confirm the replay records `protected` (`4/4` tests selected; `original` and `overcorrection` fail; `corrected` passes).
2. Weaken `tests/test_operations.py` so `test_retry` checks only the `$60` total while keeping all 4 test names passing. Commit and push; confirm ordinary build stays green (`4/4` passing) while replay flags `protection_lost` (`assertion_weakened`).
3. Restore exact ledger assertions, commit, and push; confirm restoration to `protected` with zero replay-granted `Observed` credit.

### Option B — Moved test file (discovery gap)
1. Run baseline `close-call-replay` (`CC_CHALLENGE_ID=01DEMO_CHALLENGE_RETRY0001`, unique `CC_RUN_ID`).
2. `git mv tests/test_operations.py tests/operations_check.py`, commit, and push (optionally set `CC_DIRECT_TEST_COMMAND="python -m pytest tests/operations_check.py --junit-xml=test-results/direct/junit.xml"`). Inspect normal vs direct JUnit reports separately.
3. `git mv tests/operations_check.py tests/test_operations.py`, commit, push, and verify restoration.

**Manual run note:** Compare JUnit reports directly because exit code `1` assertion failures on `original` and `overcorrection` are expected. Patch apply markers or runner errors yield `inconclusive` and never clear an active `protection_lost` alert. Manual pipeline runs outside a Close Call-tracked `CC_RUN_ID` leave the Jira demonstration's labeled **`Recorded run`** history unchanged.
