# Close Call Replay Pipeline Setup

Close Call replays saved challenges in **your own Bitbucket Pipelines** using patch files **your team committed** to the repository. Close Call never stores your source code and passes only two strictly validated identifiers (`CC_CHALLENGE_ID` and `CC_RUN_ID`).

## Setup

1. **Add the custom pipeline:** Copy the `close-call-replay` section from `close-call-replay.yml` under `pipelines.custom` in your repository's `bitbucket-pipelines.yml`.
2. **Configure repository variables** (Repository settings → Pipelines → Repository variables):
   - `CC_TEST_COMMAND`: your normal test command writing JUnit XML to `test-results/`, for example:
     ```bash
     python -m pytest --junit-xml=test-results/junit.xml
     ```
   - `CC_DIRECT_TEST_COMMAND` *(optional, enables discovery-vs-assertion diagnosis)*:
     ```bash
     python -m pytest tests/operations_check.py --junit-xml=test-results/direct/junit.xml
     ```
3. **Commit challenge patches** under `.closecall/challenges/<challengeId>/`:
   - `original.patch` — reverts the fix to reproduce the original defect
   - `overcorrection.patch` — applies the over-broad fix that rejects valid cases
4. **Connect the Bitbucket companion app:**
   - Copy the bridge web trigger URL and rotated secret from Close Call Settings in Jira.
   - Paste both into **Workspace settings → Close Call bridge** in Bitbucket.

Use an image with Bash, Git and all test dependencies installed. These commands run in the team's own build environment. They must use exit code 1 for expected assertion failures, as pytest does. Keep the direct command unset unless the file exists for every replay. The demo pipeline in `demo-repo/` handles the moved file automatically.

## How it works

- When the bridge is configured and replays are enabled, a watched branch push can request a custom pipeline for a matching active challenge. Its committed patch directory must match the challenge ID.
- A patch that no longer applies writes a marker file under `test-results/`. Treat that run as inconclusive. Inspect JUnit selections and assertion failures separately from pipeline exit status.
- The companion can request a replay. Automated collection of the three versions and direct runs into a signed replay result is still pending. The normal test report watch and recorded history are separate. Use `demo-repo/verify-replay.py` for the reproducible local exercise.
