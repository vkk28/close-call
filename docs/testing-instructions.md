# Test Close Call (Judge Walkthrough & Rehearsal Guide)

The fastest way to evaluate Close Call after installation is to open any Jira project as a regular (non-admin) user, open **Close Call**, and choose **Explore a complete example** (zero writes, zero setup) or **Try a challenge** (~60 seconds). You can also run the [21-run local replay](#local-replay) offline with no Atlassian account.

## Primary post-install judge route (3–5 minutes, non-admin, zero setup)

> **Public installation links (`production` major version `2`, Sharing enabled):**
> - **Main app (required — Jira + optional Confluence):** [Install Close Call](https://developer.atlassian.com/console/install/79165b94-d768-4b93-a345-209635eb3943?signature=AYABeCCFk5JwMiQXU22vX3cvBLcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBKamoXpDB9CxokYYEI4yyYgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJf%2BC6uduBs%2Bhy1gqwIBEIA7wM3hARylNdi14SJLRi7C1ryD%2F5vsmFnibEpVE4GR1vcZ%2Fjai%2BLtNGXc3pVIKJWP6jD7qDj64W0Z4aygAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgExyLo7k90QcCbfqhgsRxc5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIgIkKyiC1%2BVbUad4AgEQgDun2U%2FUlYMQIKL6l7xvV4z1EXeh7Qhekj%2F%2BeLB%2ByJZV8284fL13paa4I6NCyh8eOJBF6aVNe%2FVacpcURAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARFnZC%2BoUkWPjoVzMY8kbN0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxdi9T3V3n0nFeWUjwCARCAOyJy44stthgQOQQv8Zr0ztNQyud4WsBZOHVH8awOQJ8JoYL4SQWn4EGh2siIS6TYv2lVQQEn2iyk11iLAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHlWyw224d%2Bv77A4kUz3OJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvqgolK8513xEbDTq%2B4khIrqdW0AWde61MnCH4MMhOpqNi%2FFQqzmjmIOX8NZNHa2hgh3UmUloBaF9kjB0zlZLNCqk%3D&product=jira&product=confluence)
> - **Bitbucket companion (optional):** [Install Close Call Bitbucket](https://developer.atlassian.com/console/install/31414cdc-0334-48f2-bd03-c380c6ed4406?signature=AYABeBUniBpcZbg1%2BRnN26591akAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1FBf937tvaZDg%2F2Stt8QggAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGZh2nj9CLodCuE8wIBEIA7Bs2aCPAfd%2BbIMeFO2wff2HOUOshB5%2FjIqJsRB49ClNpoWYuip1gQYD4NPC0H6%2B4drQy3%2FKIRU%2FS00tQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFe0pLm3HpKCDbMQG9TQoWmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhmbyuj7QPugephgxAgEQgDsnzJubmwq5hreadKTbiRVEHoEeheg0SWgdNotGpEtlm2rFqKIz5dwlo2SOooEWeolCCm8sLHtK2Duk5gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfP88Fn70LQLnNNw45%2B16GIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw%2FyncTjUNbQ0szfYYCARCAO0%2FdmUoUz6vjmbUaRBW%2F9zMzcqBC8bVZGbIqdzayo0w3dPZd2A5cGMc8Wl1tla5jIs0NT72c9gXBUF%2BhAgAAAAAMAAAQAAAAAAAAAAAAAAAAABfKMG%2FkIPCZb6OlPDcPmGX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJv76RxzRI8fDHOdqPn6Qp57I3B8PZ3PUiMHnHXrXZ2rU%2Fd2ZGBd%2F11%2FfjfDTNNgvh2L4fY9ipL59q5Ean0fivx3Fw%3D&product=bitbucket)

> **Cold-install note:** On a brand-new Forge SQL (TiDB) database, the install hook (`onLifecycle`) applies 45 migrations (`v001`–`v045`) and can hit Forge's 25-second trigger limit once before completing automatically on first page open. If your first project open takes more than a few seconds or shows a setup notice, wait ~10–15 seconds and click **Try again** (or click **Explore a complete example** immediately — it runs locally in the browser with zero database calls). No project reset or admin action is required.

Opening **Close Call** on an empty Jira project (no admin setup needed after installation) opens directly on a focused start screen (`Would our tests catch the same bug today?`) with three choices:

| Choice | Target time | Post-install setup | Writes or backend calls |
| --- | --- | --- | --- |
| **Explore a complete example** *(primary)* | ~2 minutes | None (non-admin) | Zero — isolated read-only sample workspace (0 resolver calls, 0 Realtime subscriptions, 0 SQL writes, 0 LLM calls) |
| **Try a challenge** | ~60 seconds | None (non-admin) | Zero — opens interactive **Counterexample discovery**, **Blind challenge mode**, or **Ledger simulator** directly |
| **Check project setup** | Live product | Optional integrations below | Focuses **Setup & privacy** readiness status (Jira, optional Confluence, Ask Rovo, Teamwork Graph, MCP, and Bitbucket companion) |

### Short walkthrough inside Explore a complete example

Confirm the compact sticky **Read-only example** bar (`Practice here without changing your project.` + **Exit example**) remains visible while scrolling:

1. **Defense Map, Accessible Table & Protection Effectiveness:** Inspect the Billing sample map (6 shared sample close calls across Payments and Inventory; Retry checks show **4 slipped through (0 caught of 4 reaching Tests)**; narrow viewports open a vertical compact list by risk with optional **Show full diagram**). Click **Trace one close call**, switch to **Table view** (verify synchronized filters, trace, keyboard tab navigation, and visible focus), and switch to **Protection effectiveness** (**“Which fixes still need proof?”**) to verify the matching 6-case denominator, non-exclusive units, recurring human-dependent patterns, and open gap age.
2. **Compare runs (decision-first view):** Click **Compare runs** on the **Protection lost** card. Verify:
   - **Side-by-side decision view:** **Earlier build** vs **At the selected build** (`4 of 4 passed` vs `Duplicate caught` / `Duplicate missed`) and the `$60` ledger comparison (`A + B` vs `A + A`) appear immediately without scrolling past raw test tables.
   - **Dated restoration & direct Refunds jump:** Click **View recorded repair** to inspect the separated **After repair** section (restores `protection_lost` as *Demonstrated* without granting **Observed** credit). Click **Why one charge per order breaks Refunds** to jump directly to Refunds' split-shipment exception (*Partial Capture & Split Settlement*) and return with **← Back to Billing comparison**.
   - **Case isolation:** Return to the map, open **Inventory reservation at Tests → Tests (SAMPLE-310)**, and confirm it states **“Inventory has a test, but no replay has verified it yet.”** with an optional **Practice Inventory scenario** toggle and zero Payments evidence mixed in.
3. **Counterexample Discovery & Blind Challenge Mode:** Open **Protection gaps & exercise**:
   - In **Counterexample discovery**, lead with **“Can you make a broken payment look correct?”**, click **Find a counterexample** (`A → A → B`), then **Test overly restrictive fix** to see `"allow at most one capture per order"` reject authorized shipment `B`. Check **Inventory** and **Scheduling** (verified `demo-repo/domains/` paths collapsed under details).
   - Switch to **Blind challenge mode** (**Predict → Diagnose → Reveal → Next case**): select a prediction (or explicit skip), click **Diagnose from evidence** (prediction locks), click **Reveal hidden change**, then **Start next blind case** to confirm prior answers and reveals clear cleanly.
4. **Team requests & Changes at risk:** Open **Team requests** (Callbacks) to inspect Refunds' split-shipment conflict and de-identified contrast pair (`A, A -> A` vs `A, B -> A, B`) with zero live mutation buttons. Open **Changes at risk** (Dependencies & drift) to inspect open work at risk, the 3-team verification matrix, and Confluence policy drift.
5. **Setup & privacy and Exit:** Open **Setup & privacy** to verify data boundaries and truthful readiness statuses (`Verified`, `Configured`, `Ready`, `Using Jira fallback`, `Needs setup`, `Unknown`), then click **Exit example** (or **Exit example and check my setup**) and verify the view returns cleanly to your empty Jira project with zero sample counts leaked.

## Install-time consent vs non-admin use vs optional runtime integrations

| Layer | Who acts | Required for example walkthrough? | Details |
| --- | --- | --- | --- |
| **Main app install** (`apps/main`) | Organization admin (install-time consent) | Required once to install app on site | `apps/main/manifest.yml` declares Teamwork Graph scopes (`read:graph:*`), which Atlassian requires an **organization administrator** to approve at install time. Runtime fallback does not remove install-time scope consent. Confluence is optional in `app.compatibility`. |
| **Non-admin project use** | Any Jira project viewer | **Yes — primary route** | **Explore a complete example**, **Try a challenge**, Defense Map, Protection Effectiveness, and issue panels work immediately with zero admin configuration after installation. |
| **Demo workspace & site settings** | Jira admin (`Administer Jira`) | Optional (for live seeded Jira/Confluence walkthrough) | **Apps → Close Call** (Settings & bridge, Demo workspace provisioning). Hidden from non-admins. |
| **Ask Rovo (`Close Call` agent)** | Site user with Rovo | Optional *(verified live on `production v2.4.0` & `v2.3.0`, plus prior dev)* | Works on an installed site with Rovo enabled (`app.rovo` `tag: closecal`, `check-close-calls-before-change` skill). **Use Ask Rovo first** for live agent checks. |
| **Confluence (`CCDEMO` / team spaces)** | Optional product on same install | Optional | Enables live exposure checks with read-time SHA-256 citation verification, Defense Summary macro, page byline, and decision drift detection. |
| **External Forge MCP client** | Org admin enablement + OAuth 2.1 client | Optional *(10/10 exact production tools & populated-ledger reads verified live via OAuth 2.1 PKCE + DCR on `production v2.4.0`, `2026-12-16`; earlier empty-ledger check on `v2.3.0`)* | Per-app endpoint: `https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943`. Enable **Expose tools to MCP-compatible apps** in Atlassian Administration, then connect an OAuth 2.1 PKCE MCP client selecting your site. Note: `production` exposes exact tool names (`query_org_memory`); `development` installations suffix tool names with `_development` (e.g., `query_org_memory_development`). See [canonical MCP inventory](architecture.md#mcp-tool-inventory). |
| **Teamwork Graph persisted query** | Org admin + Jira admin setting | Optional *(Code Context indexing requested; positive persisted Cypher query pending tenant provisioning)* | Without a linked Bitbucket workspace and registered persisted Cypher query key in **Settings & bridge** (candidate query in [docs/m0-findings.md](m0-findings.md)), Close Call displays `Couldn't check the Teamwork Graph; used Jira data.` and uses Jira area/code-clue fallback. |
| **Bitbucket companion (`apps/bitbucket`)** | Bitbucket workspace admin + Jira admin | Optional *(shows `Needs setup` until paired)* | Installs on a disposable Bitbucket workspace, pairs `cc-bridge` URL + rotated HMAC secret in **Settings & bridge**, configures watched branch + `close-call-replay` snippet (see [`snippets/README.md`](../snippets/README.md)). |

## Live development walkthrough (seeded workspace)

Use a disposable site with `apps/main` installed:

1. If sample data is not loaded yet, a Jira admin opens **Apps → Close Call → Demo workspace** with unused keys `CCBILL`, `CCREF`, `CCCHK`, `CCANL`, and Confluence space `CCDEMO`, selects **Load demo workspace**, and waits for `Status: ready`.
2. **Billing Defense Map & Timeline:** Open **Billing (CCBILL) → Close Call**, inspect the 90-day map, **Protection effectiveness**, **Reconstruct pattern history**, and **Compare runs** (`01DEMO_HOLE_EARLIER_TEST03`).
3. **Refunds Exposure Check & Private Adapt Contrast Pair:** Open **Refunds (CCREF) → Close Call → Team requests → Assess our exposure**. On public rules-only installs (where optional external Gemini comparison is disabled by default), the check explains why automated comparison was skipped and guides manual review against *Partial Capture & Split Settlement* (historical model-based live runs in `v2.8.0` returned `applies: yes`, `fit: conflicts` with SHA-256 citations, and the predictable conflict is always inspectable in the read-only example). Notice the response selector starts at **Choose response…** (never preselecting Adopt) and blocks adopting a conflicting fix without explicit acknowledgment. Choose **Adapt → Save Adapt & prepare contrast pair** (saves your exception draft privately for Refunds only; nothing is sent to Billing yet and an editable template is loaded when model generation is unavailable), customize examples/rationale if needed, review the exact outgoing preview, and click **Approve de-identified pair**. In Billing **Team requests**, accept or dispute the pair on the source work item.
4. **Live Capture:** On a fresh Billing work item, post the synthetic comment:
   > good catch, this would have captured every order twice in src/payment-client/retry.ts

   Open the **Close Call** issue panel (refresh if needed). Notice the single urgent protection-loss finding and top **Report a close call** / **Other risks (N)** controls, click **What Close Call knows**, review the private suggestion's **What happens when you confirm** preview, and choose **Confirm close call**.
5. **Changes at risk, Cross-Team Matrix & Policy Drift:** Open **Changes at risk** to inspect open work at risk, record a verification outcome (starts at **Choose outcome…** and team-only visibility until you opt into de-identified sharing), and review Confluence policy drift (**Editorial / spelling only** vs **Approve revised challenge (revalidation needed)**).
6. **Ask Rovo & External Forge MCP (deployed `production v2.4.0`; live checks across `v2.4.0`, `v2.3.0` & prior dev), Guardrails & Surfaces:**
   - **Ask Rovo (`Close Call` agent):** Open Ask Rovo → **Close Call** (`"Check whether a past near miss could happen again before you change code."`) and try the starter **`"Would one charge per order break split shipments?"`** or a scoped project/area prompt (verified live on `production v2.4.0` on `2026-12-16` retrieving 1 confirmed synthetic retry lesson while excluding an unconfirmed private suggestion; also verified on `production v2.3.0` empty ledger returning grounded `0/0 records found`, and on a populated `CCBILL` dev ledger returning the `A → A → B` counterexample warning against blocking shipment `B` and `Protection Lost`).
   - **External Forge MCP (10/10 production tools verified live via OAuth 2.1 PKCE + DCR on `production v2.4.0` populated ledger & `v2.3.0` empty ledger, `2026-12-16`):** After enabling external MCP exposure in Atlassian Administration, connect an OAuth 2.1 PKCE client to `https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943` for the target site, run paginated `tools/list` against the [10 declared manifest tools](architecture.md#mcp-tool-inventory) (exact names in `production`; suffixed `_development` on development installations), and invoke read-only `query_org_memory` and `investigate_change_risk` (plus an unavailable project key such as `NOACCESS999` to verify fail-closed viewer authorization). Avoid invoking write actions such as `report_close_call` just to check connectivity.
   - **Guardrails:** In **Apps → Close Call → Guardrails & rule checks**, run `CC-R1` blinded rule check and inspect baseline vs with-rule misses and false alarms.
   - **Dashboard & Confluence:** Add the **Close Call defense summary** Jira gadget (`CCBILL`), Confluence **Close Call Defense Summary** macro (`CCBILL`), and open the **Close Calls** page byline.

## Live Bitbucket weakened-assertion runbook

The full three-stage weakened-assertion lifecycle was verified live in development on `2026-12-14` (`codegeist-2026_2808/close-call-demo` → `one-atlas-inhy.atlassian.net`: `6e15a7f9` → `0138bdaf` → `44631e62`, see [`docs/progress.md`](progress.md)). To reproduce or rerun it on a disposable connected repository (requires repository push authorization):

1. **Stage 1 — Baseline protected (`4/4` tests pass, original fails):** Push the clean baseline `demo-repo/` commit to the watched branch (`mainBranch`, default `main`) with an active challenge bound to `<workspace>/<repo_slug>` and matching `.closecall/challenges/<challengeId>/` patches (see [`snippets/README.md`](../snippets/README.md)). Confirm `apps/bitbucket` triggers `close-call-replay`, posts signed `report.replay_started` and `report.replay_result`, and marks the safeguard `protected` (`Demonstrated`, `0` `Observed`).
2. **Stage 2 — Weakened assertion (`4/4` tests still pass, original bug slips through):** In your disposable copy of [`demo-repo/tests/test_operations.py`](../demo-repo/tests/test_operations.py), replace the file with the complete `WEAKENED_OPERATIONS_TEST` fixture in [`demo-repo/verify-replay.py`](../demo-repo/verify-replay.py) (lines 16–30, weakening both `test_retry` and `test_both` to check only length/`$60` total while keeping all 4 test names identical and green on the normal build). Commit and push. Confirm:
   - Ordinary branch build is **green** (`4/4` passing).
   - `close-call-replay` reports `original` **passed** with all 4 expected tests selected (`CLOSE_CALL_JUNIT_SUMMARY`).
   - Jira marks the safeguard **`protection_lost`** with `assertion_weakened` diagnosis (`Protection loss investigation`) and creates one idempotent Jira repair work item when requested.
3. **Stage 3 — Verified restoration (`4/4` tests pass, original fails again):** Restore the original [`demo-repo/tests/test_operations.py`](../demo-repo/tests/test_operations.py) (exact per-operation ledger assertions), commit, and push. Confirm Jira restores **`protected`** status while keeping **`Observed` unchanged** (`0` replay-granted `Observed` catches).

## Permissions and privacy checks

- **Non-admin viewer:** Open **Apps → Close Call** — bridge settings and demo controls must not appear. Open a Jira project → **Close Call → Explore a complete example** — all example tabs must render with zero backend requests (verify in browser DevTools Network tab from entry until exit).
- **Two viewers with different source access:** Compare issue panel, callback citations, decision drift, cross-team verification matrix, Rovo `investigate_change_risk`, and MCP `query_org_memory`. Restricted sources must reveal zero quotes or conclusions; revoking access removes visibility on the next read.
- **Confidential reports:** Check confidential mode on a manual report; reporter/catcher identities are omitted and external writes are skipped.

## Local replay

Requires Git and Python 3; no Atlassian account is needed. From the `close-call/` monorepo root:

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

## Clean-install, non-admin walkthrough & rehearsal checklist

The **installed non-admin interactive Custom UI walkthrough** was completed live in Chrome on `2026-12-15` and re-verified on `production v2.3.0` on `2026-12-16` (`one-atlas-inhy.atlassian.net`, `PLAT → Close Call`, standard Jira User role only, `isSiteAdmin=false`, zero Forge resolver calls during the read-only example, sealed Blind Challenge source badge, zero app console errors); on `2026-12-16`, the `production v2.4.0` installed example walkthrough, setup check, Ledger simulator, and Blind Case #2 were re-checked under the signed-in admin role (non-admin role re-check and a separate **first open on a brand-new disposable installation** — cold TiDB migration startup by a non-admin after `5920bf9` / fresh registration — remain pending; prior clean production install + uninstall was verified on `2026-12-14` on a separate disposable site). To rehearse a brand-new disposable non-admin walkthrough:

1. Sign in as a **non-admin** Jira user with browse access to an empty/disposable project.
2. Open browser DevTools → Network tab, navigate to the project → **Close Call**, wait for initial project load, clear Network log, then click **Explore a complete example**.
3. Complete steps 1–5 of **Short walkthrough inside Explore a complete example** above (including narrow viewport, keyboard Tab/Arrow navigation, light & dark Jira theme toggle).
4. Confirm zero app resolver invocations, Realtime subscriptions, SQL writes, LLM calls, issue creations, or team messages occurred between entering the example and clicking **Exit example**.
5. Record time to insight and any confusing labels (and keep the independent human study kit in [`docs/study-kit/facilitator-script.md`](study-kit/facilitator-script.md) separate from informal checks).

## Troubleshooting & non-destructive cleanup

- **First page open is slow or shows setup notice on a brand-new installation:** Initial Forge SQL migrations (`v001`–`v045`) may still be finishing after install; wait ~10–15 seconds and click **Try again**, or click **Explore a complete example** while setup completes. No data reset or admin action is needed.
- **Demo load failed (`key collision` / permissions):** Ensure `CCBILL`, `CCREF`, `CCCHK`, `CCANL`, and `CCDEMO` are unused and the caller has **Administer Jira** (and Confluence space creation rights if Confluence is installed). Existing projects and spaces are never modified or deleted.
- **Exposure check returned `unknown`:** Expected whenever a Confluence page is silent on the proposed fix or inaccessible to the caller (silence is never treated as support). Confirm the caller can open the page directly in Confluence and retry.
- **Graph shows `fallback_active`:** Expected until a linked Bitbucket workspace and persisted Cypher query key are configured in **Settings & bridge** on a tenant with Teamwork Graph scopes consented.
- **Non-destructive reset:** In **Apps → Close Call → Demo workspace**, choose **Reset demo** to restore the seeded baseline (`Demo data v2026.1`). Inspect any manually added comments or work items separately.
- **Full demo batch removal:** Verify the demo containers hold only disposable data, type `Close Call demo`, and choose **Remove demo**. Only containers whose tracked identities match the batch are deleted; pre-existing projects/spaces stay untouched.
