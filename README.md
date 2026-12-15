<p>
  <img src="docs/assets/close-call-logo.png" alt="Close Call logo" width="64" height="64" />
</p>

# Close Call

Two green builds. The same four tests. Only one caught the duplicate payment when we replayed it.

In our controlled replay, a weakened assertion checked only the `$60` total (`A, A`) instead of verifying the distinct `$30` shipments (`A, B`). **Close Call** connects a recorded near miss in Jira to verifiable evidence that a specific safeguard still catches the bug — across Jira, Confluence, Bitbucket, Rovo, Forge SQL, Forge Realtime, and deterministic rules-only detection inside Atlassian (with optional, explicitly opted-in Google Gemini API support for controlled non-public environments).

**For judges** · [Install Close Call (Jira & Confluence)](https://developer.atlassian.com/console/install/79165b94-d768-4b93-a345-209635eb3943?signature=AYABeCCFk5JwMiQXU22vX3cvBLcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBKamoXpDB9CxokYYEI4yyYgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJf%2BC6uduBs%2Bhy1gqwIBEIA7wM3hARylNdi14SJLRi7C1ryD%2F5vsmFnibEpVE4GR1vcZ%2Fjai%2BLtNGXc3pVIKJWP6jD7qDj64W0Z4aygAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgExyLo7k90QcCbfqhgsRxc5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIgIkKyiC1%2BVbUad4AgEQgDun2U%2FUlYMQIKL6l7xvV4z1EXeh7Qhekj%2F%2BeLB%2ByJZV8284fL13paa4I6NCyh8eOJBF6aVNe%2FVacpcURAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARFnZC%2BoUkWPjoVzMY8kbN0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxdi9T3V3n0nFeWUjwCARCAOyJy44stthgQOQQv8Zr0ztNQyud4WsBZOHVH8awOQJ8JoYL4SQWn4EGh2siIS6TYv2lVQQEn2iyk11iLAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHlWyw224d%2Bv77A4kUz3OJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvqgolK8513xEbDTq%2B4khIrqdW0AWde61MnCH4MMhOpqNi%2FFQqzmjmIOX8NZNHa2hgh3UmUloBaF9kjB0zlZLNCqk%3D&product=jira&product=confluence) · [Install Bitbucket Companion (optional)](https://developer.atlassian.com/console/install/31414cdc-0334-48f2-bd03-c380c6ed4406?signature=AYABeBUniBpcZbg1%2BRnN26591akAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1FBf937tvaZDg%2F2Stt8QggAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGZh2nj9CLodCuE8wIBEIA7Bs2aCPAfd%2BbIMeFO2wff2HOUOshB5%2FjIqJsRB49ClNpoWYuip1gQYD4NPC0H6%2B4drQy3%2FKIRU%2FS00tQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFe0pLm3HpKCDbMQG9TQoWmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhmbyuj7QPugephgxAgEQgDsnzJubmwq5hreadKTbiRVEHoEeheg0SWgdNotGpEtlm2rFqKIz5dwlo2SOooEWeolCCm8sLHtK2Duk5gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfP88Fn70LQLnNNw45%2B16GIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw%2FyncTjUNbQ0szfYYCARCAO0%2FdmUoUz6vjmbUaRBW%2F9zMzcqBC8bVZGbIqdzayo0w3dPZd2A5cGMc8Wl1tla5jIs0NT72c9gXBUF%2BhAgAAAAAMAAAQAAAAAAAAAAAAAAAAABfKMG%2FkIPCZb6OlPDcPmGX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJv76RxzRI8fDHOdqPn6Qp57I3B8PZ3PUiMHnHXrXZ2rU%2Fd2ZGBd%2F11%2FfjfDTNNgvh2L4fY9ipL59q5Ean0fivx3Fw%3D&product=bitbucket) · [Walkthrough & judge route](docs/testing-instructions.md) · [Architecture & boundaries](docs/architecture.md) · [Evidence appendix](docs/evidence-appendix.md) · [Self-case-study](docs/self-case-study.md) · [Evaluation](docs/evaluation.md) · [Verification log](docs/progress.md) · [Architecture decisions](docs/decisions.md)

## The core example: duplicate payment capture

An order has two authorized `$30` shipments, **`A`** and **`B`**. A network retry sends **`A, A, B`**.

- The **defective ledger** records **`A, A`** (`$60` total — duplicate capture on `A`, missing `B`).
- The **correct ledger** records **`A, B`** (`$60` total — each authorized shipment captured once).
- An **over-broad fix** ("allow at most one capture per order") stops the retry of `A` but incorrectly blocks authorized shipment **`B`**. **Refunds** is the team whose Confluence policy (*Partial Capture & Split Settlement*) identifies that exception.

A three-way behavioral replay checks all three variants (`original` defect, `overcorrection`, and `corrected`) with the same selected tests. Across **five Payments stages** (`before`, `moved` discovery gap, `direct` file run, `weakened` assertion where all 4 tests still pass, and `restored`) plus **two additional domains** (**Inventory** stock reservation and **Scheduling** daylight-saving recurrence), the local verifier executes **21 real `pytest` runs** in isolated temporary directories.

## Fastest way to explore Close Call

Opening Close Call in Jira gives first-time users three clear choices without requiring Bitbucket, Confluence, or AI budget up front:

1. **Explore a complete example (~2 minutes, read-only)** — Browse the full labeled Billing/Refunds/Checkout example (Defense Map, **Protection effectiveness**, Pattern Timeline, decision-first **Compare runs**, Refunds split-shipment exception, **Changes at risk**, and **Setup & privacy**) with zero SQL writes, LLM calls, or project changes.
2. **Try a challenge (~60 seconds, zero writes)** — Open browser-local **Counterexample discovery** across Payments, Inventory, and Scheduling, **Blind challenge mode** (`Predict → Diagnose → Reveal → Next case`), or the **Ledger simulator** directly.
3. **Check project setup (live product)** — Jump directly to **Setup & privacy** readiness status (`Verified`, `Configured`, `Using Jira fallback`, `Needs setup`, `Unknown`) and connect Jira, optional Confluence, Teamwork Graph, Rovo/MCP, and the optional Bitbucket companion.

## Rovo Agent, Open-source Skill (`SKILL.md`) & 10 Declared MCP Tools

Close Call declares `app.rovo` (`tag: closecal`), the **Close Call** Rovo agent, the open-source coding-agent skill at [`apps/main/src/skills/check-close-calls-before-change/SKILL.md`](apps/main/src/skills/check-close-calls-before-change/SKILL.md), and **10 Atlassian MCP tools** (`rovo:mcp`, per-app Forge MCP endpoint `https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943`; see the [canonical MCP tool inventory](docs/architecture.md#mcp-tool-inventory)). Production v2.3.0 listed all 10 MCP tools via external OAuth 2.1 PKCE (`2026-12-16`). Two read-only calls (`query_org_memory` and `investigate_change_risk`) succeeded against an empty ledger with 0 errors in Forge production logs. The populated-ledger checks (`CCBILL` retrieval and `NOACCESS999` viewer-denial wording) used the previous development registration (`2026-12-15`, see [Evidence appendix](docs/evidence-appendix.md)):

<!-- mcp-inventory:start -->
- **Read-only (`GET`) organizational memory, defense map & preflight checks:** `query_org_memory`, `investigate_change_risk`, `get_close_calls`, `get_defense_map`, `get_protection_status`, `get_agent_guardrails`, `preflight_audit_diff`
- **Write / stateful actions requiring human confirmation:** `report_close_call` (`CREATE` write action — creates a pending close-call suggestion only, never auto-confirmed), `start_fire_drill` (`CREATE` — issues a single-use bound drill token), `complete_fire_drill` (`UPDATE` — records an `Attested` local drill receipt pending human confirmation; never claims `CI-confirmed` or `Observed` status)
<!-- mcp-inventory:end -->

## Reproduce locally

Requires Node 22+ (tested on Node 24/26), npm, Python 3, and Git. No Atlassian account or external repository connection is needed:

```sh
npm ci
npm run build
npm run check
npm run test:coverage
npm run eval:rules
npm run eval:study
```

`npm run check` runs TypeScript type-checking, ESLint + the UI Design System token guard, strict Forge manifest validation (`npm run validate:manifests`), submission link/anchor and exact manifest MCP tool-inventory validation (`npm run validate:docs`), and the full Vitest suite.

To execute all **21 local `pytest` replays** across the 5 Payments stages, Inventory, and Scheduling (and verify exact JUnit test selection & failure parity against [recorded histories](packages/demo-data/recorded-runs/billing-retry-runs.json)):

```sh
cd demo-repo
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest -q
.venv/bin/python verify-replay.py
```

## Repository layout

| Component | Responsibility |
| --- | --- |
| [Main Forge app](apps/main/src/index.ts) | Jira & Confluence modules, Forge SQL (45 migrations with installation-scoped cold-start recovery), async queues, Realtime, rules-only default detection inside Atlassian (plus optional explicitly opted-in Google Gemini API backend), Teamwork Graph, Rovo agent, `app.rovo` metadata, and 10 declared MCP tools |
| [Defense Map Custom UI](apps/main/static/map-ui/src/App.tsx) & [UI Kit](apps/main/src/frontend/) | Read-only Example Workspace, SVG Defense Map, Protection Effectiveness follow-up, Pattern Timeline, Protection Loss investigation, Counterexample & Blind Challenge playground, Cross-team Verification Matrix, Callbacks, Settings, Gadget, Macro & Byline |
| [Bitbucket companion](apps/bitbucket/src/index.ts) | Signed HMAC-SHA256 workspace bridge, repository/pipeline triggers, automated `close-call-replay` variant collection (JUnit API + `CLOSE_CALL_JUNIT_SUMMARY` fallback), daily recovery polling, and counts-only PR card |
| [Core](packages/core/src/), [contracts](packages/contracts/src/) & [demo data](packages/demo-data/src/) | Pure deterministic engines (>= 90% enforced V8 coverage), strict Zod schemas, blind-challenge engine, protection-effectiveness engine, and labeled demo fixtures |
| [Demo repository](demo-repo/SCENARIOS.md) & [pipeline snippet](snippets/README.md) | 21-execution multi-domain `pytest` challenges (5 Payments stages + Inventory + Scheduling) and drop-in Bitbucket Pipelines replay setup |
| [Evaluation](evaluation/) & [docs](docs/) | Offline rule benchmarks (`eval:rules`), hardened human study analyzer (`eval:study`), [study kit](docs/study-kit/facilitator-script.md), [self-case-study](docs/self-case-study.md), [architecture](docs/architecture.md), and [evidence appendix](docs/evidence-appendix.md) |

## Privacy & safety principles

Close Call is strictly advisory and designed around psychological safety: public installs run in **rules-only mode inside Atlassian by default** (daily AI caps default to `0` and zero project text is sent to an external AI provider unless explicitly opted in for an eligible environment); raw comments, source code, diffs, prompts/outputs, and bridge credentials are never stored in SQL or logs; there are no per-person blame scores; Adapt drafts stay private to the receiving team until explicit contrast-pair approval; cross-team views are de-identified, small-group suppressed (`n < 5`), and permission-checked at view time; and all automated captures, guardrails, repair issues, and cross-team shares require explicit human confirmation. See [Architecture & boundaries](docs/architecture.md), [Architecture decisions](docs/decisions.md), and [MIT License](LICENSE).
