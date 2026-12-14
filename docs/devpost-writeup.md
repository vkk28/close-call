# Close Call

**Codegeist 2026 — Apps for Software Teams**

Two builds are green. Both run and pass the **same four tests**. Yet the second build silently lets a **duplicate payment capture** reach production — because a weakened assertion checks only the `$60` total instead of the distinct authorized `$30` shipments.

**Close Call** helps software teams answer one question inside Jira:

> **If we almost shipped this mistake once, would anything actually stop us from shipping it tomorrow?**

[Install Close Call (Production)](https://developer.atlassian.com/console/install/61041140-819e-4193-a97a-247e46fcc01a?signature=AYABeENJQAZ1Z02Cp%2BvHrRBFQQwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBGUxBh2iUIFaVfiZ%2Bd%2FJA3AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJON3LTXVCWsxdiTvQIBEIA7dznQPchuK18QqzsZngdW5VQCY53XoERYJmRtBraibplEGmKYbBPQp%2B1%2FF5UMmDWOzVyNommncJYR4OUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVfKGaI9M2Xl2xuKheZgElAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMEyI%2FI0ox3qroeDPSAgEQgDscbTXPHRxei%2B7Na57iW5JBoKJpFgCIf90xf7Y0XPsiHTvUr%2BJcSLABWhHe8c8CgIVMhonOq2MaYmT4ywAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARDhRKGuaAzpSAx59rg%2BLWkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy4iRBu3Uxast%2BNqjECARCAO0Pzhc25eTTCIB9tghyzqm3rz6mCc%2FzDdyop0fAgD3OYxFxHLkhej1YGB9ouCo%2BhS2nrLDZzAakxGmrAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFIL6slWKRfyawXEyjyHGx7%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL1GN1g3RkoIZZ1dEwkS7PAfhVhUd9HbCsN1uY11T3T7qJtcCUYxpeRHxxpidVmZTzFDaxDCZ6VRGeLKGX0pRB%2F%2Bt8%3D&product=jira&product=confluence) · [Install Bitbucket Companion (optional)](https://developer.atlassian.com/console/install/1ae11761-4457-47b5-967d-c0209ba4d746?signature=AYABeCn67S8FmZqG5xpLgoRisksAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBx7glEtKqKiaEVBmaiDAlKAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDH9vAC%2FjiZYxoSN%2BHgIBEIA7ba5yAJWxv4LQpRIo2MkSOl4qoku1UW5BibodU%2FjWMkpbB1dehnGA84lfQ2Hpe6sMYDZ%2FMLdXtcfIFNsAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH%2B1CRP7TfVj%2BBBsWEChZt6AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM6nrgFhd1WkorVzt7AgEQgDsT7b9kCS7GpT5H9NcYLEjPGqa%2BdvoGT4oNg%2FcrqW4zfI%2FXZlgajLIJTRJMRJvUTootsXGwss3rVH0OGAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAcaXSQwpGj%2FEkHObVJCbVsEAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAx45RddZSTo7dt0z6MCARCAO6JbI9%2BlFO3SV1nyk%2FyA6dwBMvvZGpNVHGkhxmVhh%2BdJngGDPmodgLw5eQg5%2FgrBG%2F%2F4EKpjoOO6%2FOzFAgAAAAAMAAAQAAAAAAAAAAAAAAAAABCccgEE7qYD6xw5w%2Bf%2F687%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLyYSAC8nwrYoGLQp2ojeboIOeGHlIfwuFLnO5%2F1YGa55Wi0J9Iv1aO9%2FpPHA6P%2FsPFH3os%2B0SkMHRxcmnF17Cz9UQ%3D&product=bitbucket) · [Judge walkthrough](testing-instructions.md) · [Architecture & boundaries](architecture.md) · [Evidence appendix](evidence-appendix.md) · [Self-case-study](self-case-study.md) · [Local 21-run replay](testing-instructions.md#local-replay) · [Verification log](progress.md)

## Evidence labeling convention

Every claim below is labeled by provenance:

- **`Local simulation`** — deterministic TypeScript/Vitest/browser-local engines, synthetic benchmarks, or mocked Forge services.
- **`Recorded pytest run`** — real Python `pytest` + `git apply` executions on `demo-repo/` (`21` runs across 5 Payments stages + Inventory + Scheduling) matched against `packages/demo-data/recorded-runs/billing-retry-runs.json`.
- **`Live development`** — executed against Atlassian Cloud (`one-atlas-inhy.atlassian.net` and `bitbucket.org/codegeist-2026_2808`) on development installations with zero runtime errors in `forge logs`.
- **`Pending owner action`** — requires owner/admin actions outside automated development (production sharing link, live external repo branch pushes, persisted Teamwork Graph query registration, external MCP admin toggle, or consented human study recruitment).

## Why the ledger matters: duplicate payment capture

An order has two authorized `$30` shipments, **`A`** and **`B`**. A network retry sends **`A, A, B`**.

- The **defective ledger** records **`A, A`** (`$60` total — duplicate capture on `A`, missing `B`).
- The **correct ledger** records **`A, B`** (`$60` total — each authorized shipment captured once).
- An **over-broad fix** ("allow at most one capture per order") stops the retry of `A` but incorrectly blocks authorized shipment **`B`**. **Refunds** is the team whose Confluence policy (*Partial Capture & Split Settlement*) identifies that exception.

A useful safeguard must reject both the original defect and the over-broad fix for the intended reasons, then pass the corrected implementation with the same tests selected. Across **five Payments stages** (`before`, `moved` discovery gap, `direct` file run, `weakened` assertion where all 4 tests still pass, and `restored`) plus **Inventory** (stock reservation) and **Scheduling** (daylight-saving recurrence), `demo-repo/verify-replay.py` executes **21 real `pytest` runs** (`Recorded pytest run`).

## How a team uses Close Call

1. **Try or explore in 60 seconds (`Local simulation` + `Live development` UI)** — First-time users get three clear choices on opening the project page: **Try a challenge** (~60s interactive Counterexample Discovery & **Blind challenge mode**), **Explore a complete example** (~2–3m full **Read-Only Example Workspace** with zero SQL writes, LLM calls, or project provisioning), or **Connect your organization** (showing live integration prerequisites).
2. **Capture the lesson (`Live development`)** — A Jira or Confluence comment prompts a private suggestion for the catcher, who edits consequence, area, and defense layers before confirmation. Records track what slipped through layers; there are zero author-blame metrics.
3. **Inspect gaps & follow-up effectiveness (`Local simulation` + `Live development`)** — The SVG Defense Map (with accessible table, single-close-call trace mode, and chronological pattern timeline) shows where near misses slipped past automated checks. Inside the map toolbar, **Protection effectiveness** answers *"What happened to the lessons we learned?"* with explicit non-exclusive units and denominators, recurring human-dependent patterns (with small-group suppression `< 5`), unresolved gap age, and direct repair/verify actions.
4. **Check neighboring teams before overcorrecting (`Live development`)** — Billing proposes "Allow at most one capture per order." Refunds runs an exposure check against its Confluence page *Partial Capture & Split Settlement* (`claude-sonnet-4-6`, locator-verified verbatim citations reconstructed at read time, zero source text persisted in SQL). Refunds sees `applies: yes`, `fit: conflicts`, reassesses with *"Allow one effect per distinct capture operation"* (`fit: fits`), and shares back an explicitly approved de-identified contrast pair (`A, A` retry vs `A, B` valid split shipment). The **Cross-team Verification Matrix** compares approved behavioral cases independently across Billing, Refunds, and Checkout while redacting commit SHAs outside viewer-accessible projects.
5. **Prove protection survives real code changes (`Recorded pytest run` + `Local simulation` + `Live development` companion)** — The **Protection Claim Card** strictly separates historical milestones (**Patched**, **Demonstrated**, **Observed**) from current protection state (`protected`, `protection_lost`, `needs_recheck`, `inconclusive`, `unverified`). **A replay alone never earns Observed credit.** When a file rename (`discovery_gap`) or weakened assertion (`assertion_weakened`) silently breaks coverage on a green build, Close Call surfaces the exact or interval revision transition and lets a human create an idempotent Jira repair work item.

## How we built it on Forge

| Surface | Contribution & verified status |
| --- | --- |
| Jira (`apps/main`) | UI Kit issue panel & context glance, React Custom UI project page (Read-Only Example Workspace, Defense Map, Protection Effectiveness, Pattern Timeline, Holes & Blind Challenge playground, Callbacks, Dependencies & Decision Drift, Privacy & Readiness), dashboard gadget, and admin global page (`Live development`). |
| Confluence (`apps/main`) | Page/comment events, Defense Summary & Design Checklist macro, content byline, locator-verified exposure citations, and normative decision drift detection (`Live development`). |
| Forge SQL, queues & Realtime | 45 append-only migrations (`v001`–`v045`), prepared statements, async consumers with abandoned-job recovery, and global Realtime signals with polling fallback (`Live development`). |
| Forge LLM | Deterministic Stage 1 pre-filter + small/large Claude tiers (`claude-haiku-4-5-20251001`, `claude-sonnet-4-6`) with atomic SQL budget reservations and read-time SHA-256 citation verification (`Live development`). |
| Bitbucket companion (`apps/bitbucket`) | Counts-only PR card, workspace bridge settings, signed HMAC-SHA256 bridge, automated `onPush` replay trigger (`report.replay_started`), `onBuildStatus` multi-variant step collection (with `CLOSE_CALL_JUNIT_SUMMARY` step-log parsing because Bitbucket's `test_reports/test_cases` API omits passed tests), daily recovery polling (`onDailyScheduled` + `lookup.pending_replays`), and out-of-order replay guards. Full 3-stage weakened-assertion push-to-replay lifecycle (`protected` → `protection_lost` / `assertion_weakened` with 4/4 green tests → idempotent repair `CCBILL-312` → restored `protected`, `observedAt: null`), PR card, and HMAC bridge verified in `Live development` (`apps/bitbucket` `v2.6.0` + `apps/main` `v2.13.0`); both apps deployed to `production` `v2.0.0`. |

See [Architecture & boundaries](architecture.md), [`apps/main/manifest.yml`](../apps/main/manifest.yml), and [`apps/bitbucket/manifest.yml`](../apps/bitbucket/manifest.yml).

## Teamwork Graph

A shared repository can connect teams whose project names share nothing in common. Close Call queries repository/PR/issue links through a configured persisted Cypher query (`apps/main/src/platform/graph.ts`) and filters inaccessible project keys **before** writing `graph_cache` (`Local simulation`: tested with unrelated `NOVA`/`ORBIT`, negative control `NEBULA`, and restricted `SECRET` proving zero leakage). When Graph evidence is unavailable or unconfigured, Close Call displays an explicit fallback notice (`GRAPH_FALLBACK_NOTICE`) and falls back to Jira area/clue/subscription matching (`Live development` fallback verified; persisted Cypher query registration on a live org tenant is `Pending owner action`).

## Atlassian MCP and Rovo

`apps/main/manifest.yml` declares `app.rovo` (`tag: closecal`, 0 errors / 0 warnings in `forge lint`), the **Close Call** Rovo agent, the open-source **`check-close-calls-before-change`** skill (`SKILL.md`), and **10 MCP tools** (`rovo:mcp`):

1. `get_close_calls`
2. `get_protection_status`
3. `get_safeguard_evidence`
4. `get_agent_guardrails`
5. `preflight_audit_diff`
6. `start_fire_drill`
7. `complete_fire_drill`
8. `get_fire_drill_status`
9. `investigate_change_risk`
10. `query_org_memory`

Before changing retry logic in `payment-client`, a coding agent calls `query_org_memory` (which prioritizes `protection_lost` ahead of newly served guardrails), evaluates `"Allow at most one capture per order"` via `investigate_change_risk` (surfacing Refunds' split-shipment exception and recommending per-operation deduplication), and can run an approved local fire drill (`start_fire_drill` -> `complete_fire_drill`, single-use token, explicit human confirmation, **Attested** provenance — never `ci_confirmed` or `observed`). Live Ask Rovo (`Close Call` agent, `v2.13.0`) evaluated `"Allow at most one capture per order"` on `one-atlas-inhy.atlassian.net` and returned all 5 retry near misses, the `A → A → B` counterexample, `Protection Lost`, and `01DEMO_CHALLENGE_LIVE00002` (`Live development`). External MCP (`Expose tools to MCP-compatible apps`) was enabled in Atlassian Administration and an OAuth 2.1 external MCP client connected live to `https://mcp.atlassian.com/v2/mcp` (`HTTP 200`, 50 first-party Jira/Confluence/Teamwork Graph tools); third-party `development`-installed Forge `rovo:mcp` actions were not yet exposed on `v2/mcp` and remain verified end-to-end in `Local simulation` (`mcpWorkflow.test.ts`).

## Evaluation, self-case-study & honest limits

- **Synthetic offline benchmarks (`Local simulation`, [`docs/evaluation.md`](evaluation.md)):**
  - Comment screening on 300 synthetic threads: Stage 1 captures `115/115` labeled close calls with **90 false positives** (`205/300` flagged — kept strictly separate from the offline hint-excluding simulation's **9 false positives**, `124/300` flagged).
  - Post-review diff filter: `20/20` recall, `0` FP on 40 synthetic diffs.
  - Citation guard: `20/20` fabricated quotes forced to `unknown`.
  - **60-case synthetic temporal benchmark:** **Self-written and synthetic** across 6 cohorts with `0` temporal leakage violations. Its `100%` deterministic arm score on `full_system_verified` verifies system logic offline and is **not** measured live AI performance.
- **Live reference-reviewer runs on 5 bundled examples (`Live development`):** An earlier reference trial caught `0/2` -> `1/2` (`0/3` FP each), whereas the later `v2.8.0` live `claude-sonnet-4-6` run on `CC-R1` caught `1/2` -> `1/2` (`0/3` FP each, honestly reported as `no_improvement`).
- **Self-case-study (`Local simulation` + `Live development`, [`docs/self-case-study.md`](self-case-study.md)):** While hardening `DemoService` against Forge SQL (TiDB), an integration check exposed a 4-placeholder vs 2-parameter SQL mismatch (`commit 62f4724`) that raw `node:sqlite` silently tolerated while leaking a hole-only drift row. Adding a strict placeholder-count guard in `sqliteTestDb.ts` turned that silent miss into an automated failure (`selfCaseStudy.test.ts`). This is reported honestly as a **development defect found during integration verification**, not an incident prevented by Close Call.
- **Human impact study kit (`Pending owner action`, [`docs/impact-study-protocol.md`](impact-study-protocol.md) & [`docs/study-kit/`](study-kit/facilitator-script.md)):** Pre-registered protocol, facilitator script, empty anonymized template, and hardened analyzer (`npm run eval:study`) returning `protocol_ready_no_human_sessions` — zero fabricated human data.
- **Installation & distribution (`Live production`):** Both `Close Call` (`apps/main`) and `Close Call Bitbucket` (`apps/bitbucket`) are deployed cleanly to **`production` `v2.0.0`** with **Sharing with anyone** enabled and public installation links published above. Clean production install (Jira + Confluence) via the public link and clean uninstall were verified live on a fresh site (`kashyapvarun2808.atlassian.net`, zero UI error banners across all 5 production Admin tabs, Dev Console hidden in production).
