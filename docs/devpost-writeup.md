# Close Call

**Codegeist 2026 — Apps for Software Teams**

Two green builds. The same four tests. Only one caught the duplicate payment when we replayed it.

Software teams rarely run out of green builds; they lose confidence in old safeguards. A reviewer spots a dangerous bug before release, someone writes "good catch," a regression test lands, and months later a refactor moves a file out of test discovery or weakens an assertion. CI stays green, Jira shows zero incidents, and nobody notices the safeguard stopped catching the very bug it was written to stop.

**Close Call** turns near misses captured in Jira and Confluence into verifiable, cross-team protection checks — answering one question inside Jira:

> **If we almost shipped this mistake once, would today's build still catch it?**

---

## Try Close Call in 3 minutes

**Install the main app (Jira + optional Confluence, `production` major version `2`):**
- [Install Close Call on a Jira site](https://developer.atlassian.com/console/install/79165b94-d768-4b93-a345-209635eb3943?signature=AYABeCCFk5JwMiQXU22vX3cvBLcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBKamoXpDB9CxokYYEI4yyYgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJf%2BC6uduBs%2Bhy1gqwIBEIA7wM3hARylNdi14SJLRi7C1ryD%2F5vsmFnibEpVE4GR1vcZ%2Fjai%2BLtNGXc3pVIKJWP6jD7qDj64W0Z4aygAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgExyLo7k90QcCbfqhgsRxc5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIgIkKyiC1%2BVbUad4AgEQgDun2U%2FUlYMQIKL6l7xvV4z1EXeh7Qhekj%2F%2BeLB%2ByJZV8284fL13paa4I6NCyh8eOJBF6aVNe%2FVacpcURAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARFnZC%2BoUkWPjoVzMY8kbN0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxdi9T3V3n0nFeWUjwCARCAOyJy44stthgQOQQv8Zr0ztNQyud4WsBZOHVH8awOQJ8JoYL4SQWn4EGh2siIS6TYv2lVQQEn2iyk11iLAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHlWyw224d%2Bv77A4kUz3OJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvqgolK8513xEbDTq%2B4khIrqdW0AWde61MnCH4MMhOpqNi%2FFQqzmjmIOX8NZNHa2hgh3UmUloBaF9kjB0zlZLNCqk%3D&product=jira&product=confluence) *(requires org-admin consent at install time for declared manifest scopes; zero admin configuration needed afterward)*

**Fastest judge route after installation (any non-admin user, zero writes):**
1. Open any Jira project → **Close Call** → **Explore a complete example** (or **Try a challenge** in ~60 seconds).
2. Inspect the **Defense Map**, **Protection effectiveness**, **Compare runs** (the two green builds), **Callbacks** (Refunds' exception), and **Blind challenge mode**, then click **Exit example workspace**.
3. **No Atlassian account?** Run all **21 local `pytest` replays** offline ([Local replay](testing-instructions.md#local-replay)).

*Optional runtime integrations (separate from the main install):* Confluence citation checks & decision drift, Ask Rovo (`Close Call` agent), external MCP clients, Teamwork Graph persisted query, and the optional [Bitbucket Companion app](https://developer.atlassian.com/console/install/31414cdc-0334-48f2-bd03-c380c6ed4406?signature=AYABeBUniBpcZbg1%2BRnN26591akAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1FBf937tvaZDg%2F2Stt8QggAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGZh2nj9CLodCuE8wIBEIA7Bs2aCPAfd%2BbIMeFO2wff2HOUOshB5%2FjIqJsRB49ClNpoWYuip1gQYD4NPC0H6%2B4drQy3%2FKIRU%2FS00tQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFe0pLm3HpKCDbMQG9TQoWmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhmbyuj7QPugephgxAgEQgDsnzJubmwq5hreadKTbiRVEHoEeheg0SWgdNotGpEtlm2rFqKIz5dwlo2SOooEWeolCCm8sLHtK2Duk5gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfP88Fn70LQLnNNw45%2B16GIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw%2FyncTjUNbQ0szfYYCARCAO0%2FdmUoUz6vjmbUaRBW%2F9zMzcqBC8bVZGbIqdzayo0w3dPZd2A5cGMc8Wl1tla5jIs0NT72c9gXBUF%2BhAgAAAAAMAAAQAAAAAAAAAAAAAAAAABfKMG%2FkIPCZb6OlPDcPmGX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJv76RxzRI8fDHOdqPn6Qp57I3B8PZ3PUiMHnHXrXZ2rU%2Fd2ZGBd%2F11%2FfjfDTNNgvh2L4fY9ipL59q5Ean0fivx3Fw%3D&product=bitbucket). Full setup steps live in the [Judge walkthrough](testing-instructions.md).

---

## One decision, three outcomes: why the `$60` ledger matters

Consider one controlled payment-retry scenario (not a real customer incident): an order has two separately authorized `$30` shipments, **`A`** and **`B`**. A network retry delivers **`A, A, B`** into a ledger capped at two `$30` captures:

| Implementation | Recorded ledger | Total | Respects both rules? |
| --- | --- | ---: | --- |
| **Original defect** (apply every attempt) | `A, A` | `$60` | **No** — charges `A` twice and drops authorized shipment `B` |
| **Over-broad fix** ("allow at most one capture per order") | `A` | `$30` | **No** — blocks the retry, but rejects authorized shipment `B` |
| **Corrected** (one effect per distinct operation) | `A, B` | `$60` | **Yes** — deduplicates `A` while preserving shipment `B` |

Both the defective code (`A, A`) and the correct code (`A, B`) total **`$60`**. Any test suite that checks only the dollar total stays green even after duplicate-capture protection is gone.

---

## How another team changes the fix before it ships

When Billing records this near miss in Jira and proposes **"Allow at most one capture per order,"** Close Call shares the de-identified lesson separately from the proposed fix so neighboring teams can check their own rules first.

In the **read-only example** (and in our **historical** live development run on `one-atlas-inhy.atlassian.net`, `v2.8.0` prior to the rules-only public default), the **Refunds** team runs **Assess our exposure** against its own Confluence page, *Partial Capture & Split Settlement*:
- **Does the lesson apply?** Yes — Refunds also requires safe payment retries.
- **Does the proposed fix fit?** **Conflicts** — Refunds' cited policy explicitly authorizes a separate capture for each shipment on a split-shipment order, so a per-order limit would break shipment `B`. (Citations are verified by SHA-256 against live viewer-accessible Confluence text at read time; zero raw page text is stored in SQL. On public rules-only installs where external AI comparison is off, live exposure checks report clearly why automated comparison was skipped and guide manual review against the team's pages.)
- **Turning the objection into a test:** Refunds chooses **Adapt**, which saves the exception draft privately for Refunds first and prepares a de-identified contrast pair (`A, A → A` and `A, B → A, B` in the Billing/Refunds example, or an editable template when model generation is unavailable). Nothing is visible to Billing until Refunds explicitly approves the outgoing examples and rationale. Billing then accepts or disputes that pair on its Jira work item, turning the cross-team disagreement into one executable behavioral challenge.

---

## Proving protection survives real code changes

Close Call keeps three facts strictly separate so teams never mistake history for current safety:
- **Historical milestones (`Patched`, `Demonstrated`)** — what was put in place and proved at an earlier revision.
- **Current protection state (`protected`, `protection_lost`, `needs_recheck`, `inconclusive`, `unverified`)** — whether today's normal build still catches the defect.
- **Real subsequent catches (`Observed`)** — credited only when a later, distinct change is caught in ordinary work. **A replay never grants `Observed` credit.**

On `2026-12-14`, we verified the full three-stage replay loop live in Atlassian Cloud development (`bitbucket.org/codegeist-2026_2808/close-call-demo` bridged via signed HMAC-SHA256 to Jira on `one-atlas-inhy.atlassian.net`):

| Bitbucket revision | Ordinary build | Live replay result in Jira |
| --- | --- | --- |
| `6e15a7f9` (baseline) | 4/4 passed | `protected` (`Demonstrated`, `ci_confirmed`, `Observed: null`) |
| `0138bdaf` (weakened assertion checking only `$60`) | **4/4 passed** | Original defect survived; Jira flagged `protection_lost`, diagnosed **`assertion_weakened`** (`6e15a7f9 → 0138bdaf`), and returned idempotent repair item `CCBILL-312` |
| `44631e62` (restored operation-ledger assertions) | 4/4 passed | Restored `protected` with **zero replay-granted `Observed` credit** (`Observed: null`) |

Offline, `demo-repo/verify-replay.py` reproduces **21 real `pytest` runs** across five Payments stages (including file-rename discovery loss and weakened assertion) plus **Inventory** and **Scheduling** domains ([Local replay](testing-instructions.md#local-replay)).

---

## Supporting case: catching a real TiDB defect in Close Call itself

During live development integration testing on Forge SQL (TiDB), clicking **Reset demo** exposed a real defect in Close Call's own cleanup code (`commit 62f4724`): a `DELETE` statement combined two subqueries into **4** `?` placeholders while binding only **2** parameters. TiDB rejected it, yet our earlier local Vitest suite on raw `node:sqlite` had passed green because SQLite silently binds missing positional parameters to `NULL` (quietly leaking a hole-only drift row).

We fixed the cleanup query and added `assertPlaceholderCount` to [`sqliteTestDb.ts`](../apps/main/src/test-utils/sqliteTestDb.ts), turning that silent local miss into a permanent automated check ([`selfCaseStudy.test.ts`](../apps/main/src/services/selfCaseStudy.test.ts)). We report this honestly in [`docs/self-case-study.md`](self-case-study.md) as a **development defect found during integration testing** — not an incident originally caught by Close Call or an `Observed` catch.

---

## How Forge and Atlassian products enable the workflow

- **Jira & Confluence (`apps/main`, Forge SQL, Forge Realtime, rules-only default + optional Gemini API):** Captures near misses from Jira/Confluence comments without storing raw comment or page text. Public installs default to **deterministic rules-only mode inside Atlassian** (daily AI caps default to `0` and key presence alone never triggers outbound requests; optional Google Gemini API egress requires explicit opt-in in an eligible environment and counts every outbound generation POST atomically); renders the Defense Map, Protection Effectiveness follow-up, Counterexample & Blind Challenge playground, Callbacks, and Decision Drift inside Jira with Atlassian Design System tokens; enforces viewer-time permissions (`asUser()`) on every read; and uses installation-scoped cold-start migration recovery across 45 forward-only SQL migrations (`v001`–`v045`).
- **Bitbucket companion (`apps/bitbucket`):** Separate Forge app communicating strictly over a signed HMAC-SHA256 web trigger (`cc-bridge`) with secrets stored in Forge secret storage, triggering three-way replays on watched branches and collecting selected/passed test identities plus explicit ordinary build status via the Pipelines Test Reports API and a source-free `CLOSE_CALL_JUNIT_SUMMARY` fallback. Requires workspace bridge pairing (`Needs setup` until configured on a fresh install).
- **Rovo Agent, open-source Skill & 10 Declared MCP Tools *(Best Agents – Rovo/Assignable Agents candidate; submission eligible for at most one bonus prize)*:** Declares `app.rovo` (`tag: closecal`, `forge lint` 0 errors / 0 warnings), the **Close Call** Rovo agent, the reusable `check-close-calls-before-change` skill (`SKILL.md`), and **10 MCP tools** (`rovo:mcp`, per-app endpoint `https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943`). On the **current `production v2.3.0` installation** (`one-atlas-inhy.atlassian.net`, `2026-12-16`), we enabled **Expose tools to MCP-compatible apps** in Atlassian Administration, verified live **Ask Rovo (`Close Call`)** (exact intro, all 3 starter buttons including `"Would one charge per order break split shipments?"`, and a grounded zero-hallucination read-only response), and completed a live external **OAuth 2.1 PKCE + DCR** MCP check against `https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943` that discovered all **10/10 exact unsuffixed production tools** via paginated `tools/list`, invoked `query_org_memory` and `investigate_change_risk` (`isError: false`, returning structured `emptyLedgerNotice`, `insufficientEvidence: true`, and `requiresHumanApprovalNote` with zero leakage on `NOACCESS999`), and logged **0 errors** in `forge logs -e production`. Earlier populated-ledger Ask Rovo (`CCBILL` 5 retry near misses + `A → A → B` + `Protection Lost`) and external OAuth MCP `CCBILL` retrieval + `NOACCESS999` viewer denial were also verified on the former development registration (`v2.16.0`/`v2.18.0`, `2026-12-15`).

---

## Verification, honest limits & technical references

Every claim is backed by repository artifacts and separated by provenance (local tests, recorded `pytest` runs, live development, verified production install, and pending live checks):

- **Verified live (current production registration `v2.3.0` / `v2.1.0`):** Deployed both apps to `production` (`apps/main` `79165b94-d768-4b93-a345-209635eb3943` `v2.3.0`, `apps/bitbucket` `31414cdc-0334-48f2-bd03-c380c6ed4406` `v2.1.0`, Sharing enabled; Forge usage observed at `$0.00` on `2026-12-15` — a dated observation, not a future guarantee). On `one-atlas-inhy.atlassian.net` (`2026-12-16`), verified: (1) **live non-admin interactive Custom UI walkthrough in Chrome** (`Jira User` role only, `isSiteAdmin=false`) on `PLAT → Close Call` across rules-only **Setup & privacy**, **Explore a complete example** (`Compare runs`, `View recorded repair`, `Why one charge per order breaks Refunds` ↔ `← Back to Billing comparison`, `Exit example`, **0 Forge resolver calls** during the example), and **Blind challenge mode** (`BUILT-IN MODEL · SOURCE SEALED` → `Skip prediction & diagnose` → `Reveal hidden change` → `Start next blind case` resetting to `RECORDED RUN · SOURCE SEALED`); (2) **live Ask Rovo (`Close Call`)** intro, 3 starters, and grounded read-only response; and (3) **live external OAuth 2.1 PKCE + DCR Forge MCP** against `https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943` discovering **10/10 production tools** and executing read-only `query_org_memory` and `investigate_change_risk` (`isError: false`, **0 errors** in `forge logs -e production`).
- **Historical live runs (former app registration, `2026-12-14`–`2026-12-15`):** Verified clean fresh-site production install + uninstall on a separate disposable Atlassian site, full 3-stage Bitbucket replay lifecycle (`6e15a7f9` → `0138bdaf` → `44631e62`), model-based Refunds Confluence exposure check & SHA-256 citation verification (`v2.8.0`), `getProtectionEffectiveness`, populated-ledger **Ask Rovo**, and populated-ledger external OAuth 2.1 **Forge MCP** (`CCBILL` retrieval + `NOACCESS999` viewer denial on `v2.16.0`).
- **Pending live checks (verified locally, kept explicitly open):**
  - **Brand-new disposable cold install:** Live non-admin walkthrough on installed `PLAT` is complete; a first open by a non-admin on a brand-new disposable installation (empty TiDB before any migration has run) remains a separate check backed locally by deterministic `migrations.test.ts` recovery tests and the prior `2026-12-14` fresh-site rehearsal.
  - **Live positive Teamwork Graph persisted Cypher query:** All 8 read scopes are consented, Bitbucket Code Context indexing was requested in Atlassian Admin (`Preparing`), and explicit Jira fallback (`GRAPH_FALLBACK_NOTICE`) is verified live; live positive non-seeded shared-repository persisted Cypher discovery remains pending Atlassian TWG Labs / persisted Cypher registration provisioning on the tenant (`graphDiscovery.test.ts` verifies unrelated `NOVA`/`ORBIT` discovery, negative control `NEBULA`, pre-cache + read-time cache permission filtering, and fallback provenance locally).
  - **Independent human study:** The pre-registered human study kit (`npm run eval:study`) returns `protocol_ready_no_human_sessions` with zero fabricated human data.
- **No inflated claims:** Synthetic offline benchmarks measure rule logic, not live AI accuracy; small 5-example live reference-reviewer runs vary (`0/2 → 1/2` in an earlier trial vs `1/2 → 1/2` `no_improvement` on `v2.8.0`); no production customer incident or dollar savings are claimed.

**Detailed technical references:**
- [Architecture, module inventory, canonical MCP tool inventory & data boundaries](architecture.md)
- [Judge walkthrough, non-admin checklist & offline 21-run replay](testing-instructions.md)
- [Evidence appendix (provenance & reproduction table)](evidence-appendix.md)
- [Verification log (exact test counts, coverage & live logs)](progress.md)
- [Offline evaluation & denominators](evaluation.md) · [Self-case-study (TiDB defect)](self-case-study.md) · [Bitbucket pipeline setup](../snippets/README.md) · [Platform decisions](decisions.md)
