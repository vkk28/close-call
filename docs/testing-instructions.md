# Test Close Call (Judge Walkthrough & Rehearsal Guide)

The fastest way to judge Close Call is to open the Jira project page and choose **Explore a complete example** (zero writes, zero setup) or **Try a challenge** (~60 seconds), inspect how two green builds passing the same four tests still miss a **duplicate payment capture**, and see how **Refunds** blocks an over-broad fix that would reject an authorized second shipment. A [local 21-run replay](#local-replay) also runs offline with zero Atlassian account.

## Shortest primary judge route (3–5 minutes, zero setup)

When Close Call opens on an empty project (or when launched from the **Quick start & privacy** tab), first-time users see three clear choices:

| Choice | Target time | Setup required | Writes or calls made |
| --- | --- | --- | --- |
| **Try a challenge** | ~60 seconds | None | Zero — runs browser-local counterexample discovery & **Blind challenge mode** |
| **Explore a complete example** | ~2–3 minutes | None | Zero — loads isolated read-only sample workspace (0 SQL writes, 0 LLM calls, 0 bridge calls) |
| **Connect your organization** | Live product | See prerequisites below | Live Jira, optional Confluence, Teamwork Graph, Rovo/MCP, and Bitbucket companion |

Inside **Explore a complete example** (identifiable by the persistent **Read-Only Example Workspace** banner and **Exit example workspace** button):

1. **Defense Map & Protection Effectiveness**: Inspect the 90-day Billing map (14 recorded close calls; 4/4 retry cases passed automated checks before human review). Click **Trace one close call**, switch to **Table view**, and switch to **Protection effectiveness** to answer *"What happened to the lessons we learned?"* with explicit non-exclusive units, denominators, recurring human-dependent patterns, and open gap age.
2. **Two green builds, same four tests (Compare runs)**: Click **Compare runs** on the **Protection lost** alert. Review:
   - The **Protection Claim Card** (historical milestones *Patched*, *Demonstrated*, *Observed* kept separate from current state *Lost*).
   - **Protection loss investigation** (`discovery_gap` vs `assertion_weakened`).
   - **5-stage Replay History**: compare **Before** (4 tests), **After move** (1 test selected — discovery gap), **Direct file** (3 tests on same commit), **Weakened assertion** (all 4 tests still pass, yet the `$60` total hides duplicate capture `A, A` vs authorized shipments `A, B`), and **After repair** (4 tests restored; replay alone never adds `Observed` credit).
3. **Counterexample Discovery & Blind Challenge Mode**: Open **Holes & exercise**:
   - In **Counterexample discovery**, click **Find a counterexample** on Payments (`A, A, B` fools total/count assertions), then **Test overly restrictive fix** to see one-capture-per-order block authorized shipment `B`. Switch to **Inventory** and **Scheduling** to verify multi-domain models.
   - Switch to **Blind challenge mode**, pick or randomize a hidden approved case, make an ephemeral prediction, run the evidence-only diagnosis, and reveal the hidden change.
4. **Refunds exception & organizational intelligence**: Open **Callbacks** to inspect Refunds' split-shipment conflict (*Partial Capture & Split Settlement*) and the de-identified contrast pair (`A, A` duplicate retry vs `A, B` valid split shipment). Open **Dependencies & drift** to inspect open Jira work at risk, the 3-team **Cross-team executable verification matrix**, and **Confluence decision drift**.
5. **Privacy & readiness**: Open **Quick start & privacy** to inspect data boundaries and live prerequisites, then click **Exit example workspace**.

## Prerequisites: main app vs optional integrations

> **Public installation links (`production` `v2.0.0`, Sharing enabled):**
> - **Close Call (Main Jira + Confluence app):** [Install Close Call](https://developer.atlassian.com/console/install/61041140-819e-4193-a97a-247e46fcc01a?signature=AYABeENJQAZ1Z02Cp%2BvHrRBFQQwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBGUxBh2iUIFaVfiZ%2Bd%2FJA3AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJON3LTXVCWsxdiTvQIBEIA7dznQPchuK18QqzsZngdW5VQCY53XoERYJmRtBraibplEGmKYbBPQp%2B1%2FF5UMmDWOzVyNommncJYR4OUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVfKGaI9M2Xl2xuKheZgElAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMEyI%2FI0ox3qroeDPSAgEQgDscbTXPHRxei%2B7Na57iW5JBoKJpFgCIf90xf7Y0XPsiHTvUr%2BJcSLABWhHe8c8CgIVMhonOq2MaYmT4ywAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARDhRKGuaAzpSAx59rg%2BLWkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy4iRBu3Uxast%2BNqjECARCAO0Pzhc25eTTCIB9tghyzqm3rz6mCc%2FzDdyop0fAgD3OYxFxHLkhej1YGB9ouCo%2BhS2nrLDZzAakxGmrAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFIL6slWKRfyawXEyjyHGx7%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL1GN1g3RkoIZZ1dEwkS7PAfhVhUd9HbCsN1uY11T3T7qJtcCUYxpeRHxxpidVmZTzFDaxDCZ6VRGeLKGX0pRB%2F%2Bt8%3D&product=jira&product=confluence)
> - **Close Call Bitbucket (Optional companion app):** [Install Close Call Bitbucket](https://developer.atlassian.com/console/install/1ae11761-4457-47b5-967d-c0209ba4d746?signature=AYABeCn67S8FmZqG5xpLgoRisksAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBx7glEtKqKiaEVBmaiDAlKAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDH9vAC%2FjiZYxoSN%2BHgIBEIA7ba5yAJWxv4LQpRIo2MkSOl4qoku1UW5BibodU%2FjWMkpbB1dehnGA84lfQ2Hpe6sMYDZ%2FMLdXtcfIFNsAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH%2B1CRP7TfVj%2BBBsWEChZt6AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM6nrgFhd1WkorVzt7AgEQgDsT7b9kCS7GpT5H9NcYLEjPGqa%2BdvoGT4oNg%2FcrqW4zfI%2FXZlgajLIJTRJMRJvUTootsXGwss3rVH0OGAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAcaXSQwpGj%2FEkHObVJCbVsEAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAx45RddZSTo7dt0z6MCARCAO6JbI9%2BlFO3SV1nyk%2FyA6dwBMvvZGpNVHGkhxmVhh%2BdJngGDPmodgLw5eQg5%2FgrBG%2F%2F4EKpjoOO6%2FOzFAgAAAAAMAAAQAAAAAAAAAAAAAAAAABCccgEE7qYD6xw5w%2Bf%2F687%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLyYSAC8nwrYoGLQp2ojeboIOeGHlIfwuFLnO5%2F1YGa55Wi0J9Iv1aO9%2FpPHA6P%2FsPFH3os%2B0SkMHRxcmnF17Cz9UQ%3D&product=bitbucket)
>
> Clean production installation and clean uninstallation via the main public link were verified live on a fresh site (`kashyapvarun2808.atlassian.net`, Jira + Confluence, zero UI error banners across all 5 Admin tabs). Note: on a brand-new cold Forge SQL (TiDB) database, initial `onLifecycle` migration of `v001`–`v045` may reach Forge's 25s trigger timeout; `migrationRunner` is idempotent and completes remaining migrations seamlessly on first page open.

### Main Forge app (`apps/main`) — required install prerequisites
- A disposable Atlassian Cloud site with **Jira** installed (Confluence is optional in `app.compatibility`).
- **Org-admin / site-admin install consent:** `apps/main/manifest.yml` declares Teamwork Graph scopes (`read:graph:*`), which require an Atlassian **organization administrator** to approve during app installation. Runtime fallback (`GRAPH_FALLBACK_NOTICE`) handles missing persisted queries or unavailable Graph calls at runtime, but does **not** remove install-time consent for declared manifest scopes.
- Jira **Administer Jira** permission is required only for **Apps → Close Call → Settings & bridge** and **Demo workspace** provisioning. Non-admin users can use the Read-Only Example Workspace, Blind Challenge mode, Defense Map, and issue panels immediately.

### Optional integrations (configured after main-app install)
- **Confluence (`CCDEMO` / team spaces):** Enables live exposure checks with read-time SHA-256 citation verification, the Defense Summary macro, page byline, and Confluence decision drift detection.
- **Teamwork Graph persisted Cypher query:** Configure the registered query key in **Settings & bridge** (candidate query in [docs/m0-findings.md](m0-findings.md)) for live shared-repository discovery across unrelated project keys. Without it, Close Call explicitly labels fallback discovery (`GRAPH_FALLBACK_NOTICE`).
- **Rovo & external MCP client:** Ask Rovo works on the installed development site with `app.rovo` (`tag: closecal`). External IDE MCP access to all 10 `rovo:mcp` tools requires Atlassian Administration MCP enablement and client sign-in.
- **Bitbucket companion (`apps/bitbucket`):** Requires installing the companion app on a disposable Bitbucket workspace, pairing the `cc-bridge` web trigger URL and HMAC secret, enabling Bitbucket Pipelines + **Tests [Beta]**, and configuring `close-call-replay` (see [`snippets/README.md`](../snippets/README.md)).

## Live development walkthrough (seeded workspace)

Use a disposable site with `apps/main` installed:

1. If sample data is not loaded yet, a Jira admin opens **Apps → Close Call → Demo workspace** with unused keys `CCBILL`, `CCREF`, `CCCHK`, `CCANL`, and Confluence space `CCDEMO`, selects **Load demo workspace**, and waits for `Status: ready`.
2. **Billing Defense Map & Timeline:** Open **Billing (CCBILL) → Close Call**, inspect the 90-day map, **Protection effectiveness**, **Reconstruct pattern history**, and **Compare runs** (`01DEMO_HOLE_EARLIER_TEST03`).
3. **Refunds Exposure Check & Contrast Pair:** Open **Refunds (CCREF) → Close Call → Callbacks → Assess our exposure**. Wait for `claude-sonnet-4-6` to return `applies: yes`, `fit: conflicts` citing *Partial Capture & Split Settlement*. Replace the proposed fix with `"Allow one effect per distinct capture operation"`, click **Reassess fix** (`fit: fits`), then **Adapt → Confirm & share back → Approve de-identified pair**. In Billing **Callbacks**, accept or dispute the pair on the source work item.
4. **Live Capture:** On a fresh Billing work item, post the synthetic comment:
   > good catch, this would have captured every order twice in src/payment-client/retry.ts

   Open the **Close Call** issue panel (refresh if needed), click **What Close Call knows**, review the private suggestion, and choose **Confirm close call**.
5. **Dependencies, Cross-Team Matrix & Decision Drift:** Open **Dependencies & drift** to inspect open work at risk, record a verification outcome (choosing whether to approve de-identified cross-team sharing), and review Confluence decision drift (**Editorial / spelling only** vs **Approve revised challenge & revalidate**).
6. **Optional Rovo, MCP, Guardrails & Surfaces:**
   - **Rovo:** Ask `"Which safeguards stopped working in CCBILL?"` or `"I'm changing retry behavior in payment-client. Check our organizational knowledge before I start."`
   - **MCP (10 tools):** After admin enablement, verify all 10 tools are listed, call `query_org_memory` and `investigate_change_risk`, and optionally test `start_fire_drill` → local 3-way run → `complete_fire_drill` (`path: "local"`, single-use token, human **Confirm drill** → `Attested`, never `CI-confirmed` or `Observed`).
   - **Guardrails:** In **Apps → Close Call → Guardrails & rule checks**, run `CC-R1` blinded rule check and inspect baseline vs with-rule misses and false alarms.
   - **Dashboard & Confluence:** Add the **Close Call defense summary** Jira gadget (`CCBILL`), Confluence **Close Call Defense Summary** macro (`CCBILL`), and open the **Close Calls** page byline.

## Live Bitbucket weakened-assertion runbook (owner execution)

To exercise the full live Bitbucket 3-stage weakened-assertion lifecycle on a disposable connected repository (requires owner authorization before pushing to external repos):

1. **Stage 1 — Baseline protected (`4/4` tests pass, original fails):** Push the clean baseline `demo-repo/` commit to a watched branch. Confirm `apps/bitbucket` triggers `close-call-replay`, posts signed `report.replay_started` and `report.replay_result`, and marks the safeguard `protected` (`Demonstrated`, `0` `Observed`).
2. **Stage 2 — Weakened assertion (`4/4` tests still pass, original bug slips through):** Edit `tests/test_operations.py` so `test_retry` asserts only `total_captured(ledger) == 60` (keeping all 4 test names identical and green on the normal build). Commit and push. Confirm:
   - Ordinary branch build is **green** (`4/4` passing).
   - `close-call-replay` reports `original` **passed** with all 4 expected tests selected.
   - Jira marks the safeguard **`protection_lost`** with `assertion_weakened` diagnosis (`Protection loss investigation`) and lets a human create one idempotent Jira repair work item.
3. **Stage 3 — Verified restoration (`4/4` tests pass, original fails again):** Restore exact operation ledger assertions in `tests/test_operations.py`, commit, and push. Confirm Jira restores **`protected`** status while keeping **`Observed` unchanged** (`0` replay-granted `Observed` catches).

## Permissions and privacy checks

- **Non-admin viewer:** Open **Apps → Close Call** — bridge settings and demo controls must not appear.
- **Two viewers with different source access:** Compare issue panel, callback citations, decision drift, cross-team verification matrix, Rovo `investigate_change_risk`, and MCP `query_org_memory`. Restricted sources must reveal zero quotes or conclusions; revoking access removes visibility on the next read.
- **Confidential reports:** Check confidential mode on a manual report; reporter/catcher identities are omitted and external writes are skipped.

## Local replay (zero Atlassian account) {#local-replay}

From the monorepo root with Git and Python 3 installed:

```sh
cd demo-repo
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest -q
.venv/bin/python verify-replay.py
```

The verifier executes **21 `pytest` runs** across three variants (`original`, `overcorrection`, `corrected`) for all **five Payments stages** plus **Inventory** and **Scheduling** in temporary directories, and verifies exact JUnit selections and failures against [recorded histories](../packages/demo-data/recorded-runs/billing-retry-runs.json):

| Scenario / Stage | Selected | Original defect | Overcorrection | Corrected |
| --- | ---: | --- | --- | --- |
| Payments — Before | 4 | Fail | Fail | Pass |
| Payments — Moved (discovery gap) | 1 | **Pass** | Fail | Pass |
| Payments — Direct file | 3 | Fail | Fail | Pass |
| Payments — Weakened assertion | 4 | **Pass** | Fail | Pass |
| Payments — Restored | 4 | Fail | Fail | Pass |
| Inventory — Stock reservation | 3 | Fail | Fail | Pass |
| Scheduling — DST recurrence | 3 | Fail | Fail | Pass |

## Clean-install, uninstall & independent rehearsal checklist

Before submitting a public install link (owner action once distribution policy is finalized):

1. Install `apps/main` fresh onto a clean disposable Atlassian Cloud site (separate from `one-atlas-inhy.atlassian.net`).
2. Record:
   - **Install consent friction:** whether org-admin approval for `read:graph:*` succeeded cleanly and how long installation took.
   - **Time to insight (without setup):** have an independent person who did not build Close Call open the project page, click **Explore a complete example** and **Try a challenge**, and measure how long it takes them to explain (a) why both green builds passed 4/4 tests, (b) why Refunds rejected one-capture-per-order, and (c) how the repair was verified.
   - **Confusing terminology:** note any label, status badge, or flow step that required explanation; refine and repeat once.
3. Verify clean uninstall leaves no broken Jira/Confluence surfaces or orphan non-demo data.

## Troubleshooting & non-destructive cleanup

- **Demo load failed (`key collision` / permissions):** Ensure `CCBILL`, `CCREF`, `CCCHK`, `CCANL`, and `CCDEMO` are unused and the caller has **Administer Jira** (and Confluence space creation rights if Confluence is installed). Existing projects and spaces are never modified or deleted.
- **Exposure check returned `unknown`:** Expected whenever a Confluence page is silent on the proposed fix or inaccessible to the caller (silence is never treated as support). Confirm the caller can open the page directly in Confluence and retry.
- **Graph shows `fallback_active`:** Expected until a persisted Cypher query key is registered in **Settings & bridge** on a tenant with Teamwork Graph scopes consented.
- **Non-destructive reset:** In **Apps → Close Call → Demo workspace**, choose **Reset demo** to restore the seeded baseline (`Demo data v2026.1`). Inspect any manually added comments or work items separately.
- **Full demo batch removal:** Verify the demo containers hold only disposable data, type `Close Call demo`, and choose **Remove demo**. Only containers whose tracked identities match the batch are deleted; pre-existing projects/spaces stay untouched.
