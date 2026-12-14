# Test Close Call on a development site

The fastest way to judge Close Call is to try the 60-second counterexample challenge, inspect the missing and weakened-assertion tests in Billing, and ask Refunds whether Billing's proposed fix would break a valid shipment. Both examples use labeled sample data. A [local replay](#local-replay) works without an Atlassian account.

## Access and sample setup

Use a disposable development site with the main Forge app installed for Jira and Confluence. Sign in with access to the sample projects and space. Rovo, an external MCP client and the Bitbucket companion are optional for the walkthrough. This repository contains no public install link. See the [verification log](progress.md) for the last tested development build and subsequent local changes.

1. If the examples are already loaded, open Jira project **Billing (CCBILL) → Close Call**. Skip to the map.
2. On an empty project, the **Welcome to Close Call** hero lets you launch **Try a 60-second challenge** immediately with zero Bitbucket setup, AI budget, or project changes, or inspect **Quick start & privacy** for live integration readiness.
3. For a fresh site, a site administrator with Jira **Administer Jira** permission opens **Apps → Close Call → Demo workspace**. Global settings and demo controls require this permission. Use unused project keys `CCBILL`, `CCREF`, `CCCHK` and `CCANL` and an unused Confluence space key `CCDEMO`. The app needs permission to create the projects, space and pages.
4. Choose **Load demo workspace**, then **Refresh status** until ready. Select **Open Billing Defense Map**. If provisioning fails, check key collisions, permissions and installation status before retrying. Leave existing projects and spaces untouched.

## Find the missing test and investigate protection loss

1. Before making changes, inspect Billing's 90-day map. The sample starts with 14 recorded close calls. Four of four retry cases got through automated checks before human review. These counts describe recorded cases only. Use **Trace one close call** to highlight one incident's path (open circles = passed, filled circle = stopped) or switch to **Table view** to see exact fractions.
2. Open **Reconstruct pattern history** below the map to scrub chronologically through near misses, safeguard changes, protection loss, and recovery, or click **Compare before vs after**. Optionally toggle **Follow live updates** to subscribe to Forge Realtime safeguard updates.
3. On the **Protection lost** alert, select **Compare runs**. Inspect:
   - The **Protection Claim Card**, which separates historical milestones (*Patched*, *Demonstrated*, *Observed*) from current state (*Lost* / *Stale* / *Inconclusive*), verification scope, and freshness without inventing confidence percentages.
   - **Protection loss investigation**, showing the exact or interval revision transition and failure mechanism (`discovery_gap` vs `assertion_weakened`), with a human-triggered **Create Jira repair issue** button.
   - **Replay history**, comparing all five stages including **After move** (1 test selected — discovery gap), **Direct file** (3 tests caught it on the same commit), **Weakened assertion** (all 4 tests still ran and passed, yet the original defect passed undetected), and **After repair**.
4. Return to the map and try **Open repair** and **Replay after repair**. In this sample they explain the repair and verification steps. Neither starts a pipeline or clears the alert.
5. In **Holes & exercise**, inspect both the three-way **Sample exercise** and the multi-domain **Can you fool a passing test? — Interactive counterexample discovery** playground:
   - Start in **Payments** with default total/count assertions and click **Find a counterexample** to see `A → A → B` fool the passing test. Click **Add missing assertions & rerun** to confirm the defect is caught, or **Test overly restrictive fix** to see the Refunds split-shipment exception break.
   - Switch to **Inventory** (repeated stock reservation vs split warehouse) and **Scheduling** (recurring 09:00 local appointments across spring/fall DST transitions) to verify multi-domain counterexample search and unseen validation checks. Neither model changes project evidence.

## Check organizational intelligence, cross-team verification, and decision drift

1. Open the **Dependencies & drift** tab to inspect three live panels:
   - **Open work at risk**: answers *"Which changes in review depend on a safeguard that has stopped working?"* while labeling whether each link came from the Teamwork Graph or Jira area/clue fallback.
   - **Cross-team executable verification matrix**: compares approved behavioral cases independently across Billing, Refunds, and Checkout. Outside projects the viewer can browse, only explicitly approved de-identified outcomes appear (commit SHAs remain redacted). Team members can record a new verification row and choose whether to approve de-identified cross-team sharing.
   - **Confluence decision drift**: lists cited Confluence pages whose updates may affect existing safeguards. Choose **Editorial / spelling only (keep evidence)** to preserve existing verification, or **Approve revised challenge & revalidate** to cut a new challenge revision while keeping prior evidence pinned to the earlier revision.

## Check the proposed fix with another team

1. As a Refunds team member, open **Refunds (CCREF) → Close Call → Callbacks → Assess our exposure**. The job uses Forge LLM and accessible Confluence sources. Wait for the draft or retry after an error. Read the three answers separately. Does the lesson apply? Does the proposed fix fit? What protection exists now?
2. Open the evidence for *Partial Capture & Split Settlement*. The recorded development check found that the lesson applied, but a one-capture-per-order rule conflicted with authorized split shipments. In Checkout (`CCCHK`), *Payment Retry Rules* left fit `unknown`. Model results can vary. Missing evidence calls for a question.
3. In Refunds, replace the proposed fix with “Allow one effect per distinct capture operation.” Choose **Reassess fix**. Inspect the new fit assessment alongside the existing applicability and protection answers. Review citations before confirming. An outdated or inaccessible source may require a new assessment.
4. To exercise the handoff, choose **Adapt**, enter “Allow distinct authorized shipments and deduplicate each operation”, then **Confirm & share back**. Inspect both examples before choosing **Approve de-identified pair**. A Billing project administrator can review the shared examples in **Billing → Close Call → Callbacks** and choose **Accept on source work item** or **Dispute**. Acceptance creates a new challenge revision. In the outgoing card, look for the confirmed team response. Private receiver citations stay with the receiver.

## Capture a new close call

Use a fresh Billing work item with no component or earlier comments. The demo workspace also links to a live work item. Post this synthetic Jira comment.

> good catch, this would have refunded every order twice in src/payment-client/retry.ts

Open the **Close Call** issue panel after background processing. Refresh the issue if needed. Click **What Close Call knows** in the issue panel (or open the **Quick start & privacy** tab on the map) to inspect verified runtime data handling and your current viewer scope. The suggestion is private to the inferred catcher, who can review the consequence, inferred area and layers before choosing **Confirm close call**. Reopen the map to check the effect. For a read-only comparison, an administrator can use **Try box → Preview classification** on the example and on “good catch on the typo”. Classification depends on available model budget.

## Optional checks

- **Rovo** — In the Close Call agent ask “Which safeguards stopped working in CCBILL?” or “Investigate change risk for billing-retry in CCBILL” (invoking `investigate_change_risk`). Confirm every claim cites accessible records and admits insufficient evidence when asked about an unrecorded area.
- **MCP** — After admin consent and client connection, confirm the client lists all 10 tools, including `query_org_memory` and `investigate_change_risk`. Call `query_org_memory` with `{"projectKey":"CCBILL","area":"payment-client","file":"src/payment-client/retry.ts"}` to retrieve confirmed lessons, behavioral constraints, smallest counterexample, legitimate exceptions, guardrails, and the active challenge ID. For a local drill, use `start_fire_drill` with that challenge, repository and actual base revision. Keep the single-use token in memory. Run the three versions locally with the same selected tests. Within 30 minutes, use `complete_fire_drill` with that token, `path` set to `local`, the same commit and the actual serialized results. A team member must review the attested receipt and choose **Confirm drill** before it can count as a demonstration.
- **Review rules** — In **Apps → Close Call → Guardrails & rule checks**, an administrator with Billing project admin rights can select **Run rule check** for `CC-R1`. Compare misses and false alarms with and without the rule on the bundled examples. **Approve exact text** binds approval to that wording. On a non-demo rule, enter 1–20 de-identified examples in **Labeled examples** using the [case schema](../packages/contracts/src/agents.ts).
- **Other surfaces** — Add **Close Call defense summary** to a Jira dashboard and use **Edit** to set `CCBILL`. In Confluence, configure the **Close Call Defense Summary** macro with the same project key. Open the **Close Calls** byline to inspect records linked to that page. An unlinked page should be empty. Counts depend on viewer access.
- **Integration readiness & Teamwork Graph** — Inspect **Quick start & privacy** (or **Settings & bridge** as a Jira admin) to view live readiness status for Jira capture, Defense Map, interactive playground, Confluence evidence, Teamwork Graph (showing `fallback_active` when probes fail), Bitbucket verification, and external MCP.
- **Bitbucket** — The [bridge setup](../snippets/README.md) needs a separate companion installation and a disposable workspace. Keep bridge credentials out of recordings and logs. On push, the companion reports `report.replay_started` with the triggered pipeline UUID; on build completion (and via daily scheduled recovery polling), it collects all `close-call-replay` variant steps and submits signed `report.replay_result` envelopes over HMAC. Use the [manual Pipelines scenario](../demo-repo/SCENARIOS.md) to compare JUnit reports.

## Check permissions and limits

- With a non-admin viewer, open the global page. Expect guidance for accessing the map and report panel. No bridge configuration or demo controls should appear.
- With two viewers who have different source access, compare the issue panel, callback evidence, decision drift list, cross-team verification matrix, Rovo `investigate_change_risk`, and MCP `query_org_memory`. A hidden source must not reveal a quote or its conclusion. Revoking a viewer's Jira or Confluence access removes previously visible quotes and conclusions immediately on the next read.
- For a manual report, select the relevant area and defense. Check the missing-test option only if a gap exists. Confidential reports skip external actions. Keep names and credentials out of all fields.

## Local replay

From the monorepo root, with Git and Python 3 installed, run the following in a terminal.

```sh
cd demo-repo
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python verify-replay.py
```

The verifier runs three versions (`original`, `overcorrection`, `corrected`) across all five Payments stages plus real Inventory and Scheduling domain repositories in temporary directories (21 pytest runs total). Compare the selected tests and failures with the [saved JUnit summaries](../packages/demo-data/recorded-runs/billing-retry-runs.json).

| Scenario / Stage | Selected | Original defect | Overcorrection | Corrected |
| --- | ---: | --- | --- | --- |
| Payments — Before | 4 | Fail | Fail | Pass |
| Payments — Moved (discovery gap) | 1 | **Pass** | Fail | Pass |
| Payments — Direct file | 3 | Fail | Fail | Pass |
| Payments — Weakened assertion | 4 | **Pass** | Fail | Pass |
| Payments — Restored | 4 | Fail | Fail | Pass |
| Inventory — Stock reservation | 3 | Fail | Fail | Pass |
| Scheduling — DST recurrence | 3 | Fail | Fail | Pass |

## Cleanup

On the disposable site, an administrator can use **Demo workspace → Reset demo** to restore the seeded state. Check separately for comments, added work items or manual page edits. For full batch removal, first verify that the demo containers hold only disposable data. Type `Close Call demo` and choose **Remove demo**. Only containers whose saved identities match the batch are eligible for deletion. Pre-existing spaces and legacy containers identified only by key stay intact.
