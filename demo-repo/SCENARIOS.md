# A green build can lose retry protection

A retry of operation A should have no additional effect. A second authorized operation B should still succeed. The total alone cannot tell the difference between AA and AB.

## Run the entire demonstration locally

From this directory, use Python 3, Git, and pytest.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python verify-replay.py
```

The verifier applies the committed patches and runs pytest 21 times in temporary directories (15 across all five Payments stages plus 3 each for Inventory and Scheduling). In the monorepo it also compares the exact JUnit selections and failures to the saved recording. It leaves this checkout and the recording unchanged.

| Stage | Tests selected | Original | Overcorrection | Corrected |
| --- | ---: | --- | --- | --- |
| Before | 4 | Fail | Fail | Pass |
| Moved | 1 | **Pass** | Fail | Pass |
| Direct | 3 | Fail | Fail | Pass |
| Weakened | 4 | **Pass** | Fail | Pass |
| Restored | 4 | Fail | Fail | Pass |

The moved build runs only `test_total`. Even the original bug now passes. Running `tests/operations_check.py` explicitly still catches it, isolating a discovery problem. In the `weakened` stage, all four tests still run and pass on the normal build, yet checking only the $60 total lets the original duplicate-payment bug pass undetected. Restoring exact operation assertions restores coverage. A replay alone never earns Observed credit.

## Additional domains (Inventory & Scheduling)

The `domains/` directory contains real Python implementations, unit tests, and committed three-way challenge patches under `.closecall/challenges/` for:

- **Inventory** (`domains/inventory/inventory.py`, challenge `01DEMO_CHALLENGE_INV000001`): repeated stock reservation vs blanket one-reservation-per-order overcorrection.
- **Scheduling** (`domains/scheduling/scheduling.py`, challenge `01DEMO_CHALLENGE_SCHED0001`): recurring 09:00 local appointment across daylight-saving transitions vs un-deduplicated DST retry.

## Optional Bitbucket run

Use the contents of this directory as the root of a disposable repository. Include the hidden `.closecall` directory, omit the local virtual environment, and enable Pipelines. The supplied pipeline image includes Git. Leave the default test command in place and optionally set the repository variable `CC_DIRECT_TEST_COMMAND` to `python -m pytest tests/operations_check.py --junit-xml=test-results/direct/junit.xml`. The pipeline runs it only when the moved file exists.

1. Run the default pipeline on the baseline. Run the custom `close-call-replay` pipeline with `CC_CHALLENGE_ID=01DEMO_CHALLENGE_RETRY0001` and a unique `CC_RUN_ID` such as `baseline-1`.
2. Rename with `git mv tests/test_operations.py tests/operations_check.py`. Commit and push that change to the disposable repository. Repeat the replay with a fresh run ID and inspect the normal and direct JUnit artifacts separately.
3. Restore with `git mv tests/operations_check.py tests/test_operations.py`. Commit, push and repeat the replay.

Compare JUnit reports, since expected test failures are part of the exercise. A patch marker or test runner error makes the run inconclusive. These manual runs do not automatically update the Jira demonstration. Its history remains labeled Recorded run.
