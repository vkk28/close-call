<p>
  <img src="docs/assets/close-call-logo.png" alt="Close Call logo" width="64" height="64" />
</p>

# Close Call

Two green builds. The same four tests. Only one caught the duplicate payment when we replayed it.

In our controlled replay, a weakened assertion checked only the `$60` total (`A, A`) instead of verifying the distinct `$30` shipments (`A, B`). **Close Call** connects a recorded near miss in Jira to verifiable evidence that a specific safeguard still catches the bug — across Jira, Confluence, Bitbucket, Rovo, Forge SQL, Forge LLM, and Forge Realtime.

**For judges** · [Install Close Call (Jira & Confluence)](https://developer.atlassian.com/console/install/61041140-819e-4193-a97a-247e46fcc01a?signature=AYABeENJQAZ1Z02Cp%2BvHrRBFQQwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBGUxBh2iUIFaVfiZ%2Bd%2FJA3AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJON3LTXVCWsxdiTvQIBEIA7dznQPchuK18QqzsZngdW5VQCY53XoERYJmRtBraibplEGmKYbBPQp%2B1%2FF5UMmDWOzVyNommncJYR4OUAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVfKGaI9M2Xl2xuKheZgElAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMEyI%2FI0ox3qroeDPSAgEQgDscbTXPHRxei%2B7Na57iW5JBoKJpFgCIf90xf7Y0XPsiHTvUr%2BJcSLABWhHe8c8CgIVMhonOq2MaYmT4ywAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARDhRKGuaAzpSAx59rg%2BLWkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy4iRBu3Uxast%2BNqjECARCAO0Pzhc25eTTCIB9tghyzqm3rz6mCc%2FzDdyop0fAgD3OYxFxHLkhej1YGB9ouCo%2BhS2nrLDZzAakxGmrAAgAAAAAMAAAQAAAAAAAAAAAAAAAAAFIL6slWKRfyawXEyjyHGx7%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADL1GN1g3RkoIZZ1dEwkS7PAfhVhUd9HbCsN1uY11T3T7qJtcCUYxpeRHxxpidVmZTzFDaxDCZ6VRGeLKGX0pRB%2F%2Bt8%3D&product=jira&product=confluence) · [Install Bitbucket Companion (optional)](https://developer.atlassian.com/console/install/1ae11761-4457-47b5-967d-c0209ba4d746?signature=AYABeCn67S8FmZqG5xpLgoRisksAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBx7glEtKqKiaEVBmaiDAlKAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDH9vAC%2FjiZYxoSN%2BHgIBEIA7ba5yAJWxv4LQpRIo2MkSOl4qoku1UW5BibodU%2FjWMkpbB1dehnGA84lfQ2Hpe6sMYDZ%2FMLdXtcfIFNsAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH%2B1CRP7TfVj%2BBBsWEChZt6AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM6nrgFhd1WkorVzt7AgEQgDsT7b9kCS7GpT5H9NcYLEjPGqa%2BdvoGT4oNg%2FcrqW4zfI%2FXZlgajLIJTRJMRJvUTootsXGwss3rVH0OGAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAcaXSQwpGj%2FEkHObVJCbVsEAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAx45RddZSTo7dt0z6MCARCAO6JbI9%2BlFO3SV1nyk%2FyA6dwBMvvZGpNVHGkhxmVhh%2BdJngGDPmodgLw5eQg5%2FgrBG%2F%2F4EKpjoOO6%2FOzFAgAAAAAMAAAQAAAAAAAAAAAAAAAAABCccgEE7qYD6xw5w%2Bf%2F687%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLyYSAC8nwrYoGLQp2ojeboIOeGHlIfwuFLnO5%2F1YGa55Wi0J9Iv1aO9%2FpPHA6P%2FsPFH3os%2B0SkMHRxcmnF17Cz9UQ%3D&product=bitbucket) · [Walkthrough & judge route](docs/testing-instructions.md) · [Architecture & boundaries](docs/architecture.md) · [Evidence appendix](docs/evidence-appendix.md) · [Self-case-study](docs/self-case-study.md) · [Evaluation](docs/evaluation.md) · [Verification log](docs/progress.md) · [Architecture decisions](docs/decisions.md)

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

Close Call declares `app.rovo` (`tag: closecal`), the live-verified **Close Call** Rovo agent, the open-source coding-agent skill at [`apps/main/src/skills/check-close-calls-before-change/SKILL.md`](apps/main/src/skills/check-close-calls-before-change/SKILL.md), and **10 Atlassian MCP tools** (`rovo:mcp`, per-app Forge MCP endpoint `https://mcp.atlassian.com/forge/61041140-819e-4193-a97a-247e46fcc01a`; see the [canonical MCP tool inventory](docs/architecture.md#mcp-tool-inventory)):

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
| [Main Forge app](apps/main/src/index.ts) | Jira & Confluence modules, Forge SQL (45 migrations with installation-scoped cold-start recovery), async queues, Realtime, Forge LLM, Teamwork Graph, Rovo agent, `app.rovo` metadata, and 10 declared MCP tools |
| [Defense Map Custom UI](apps/main/static/map-ui/src/App.tsx) & [UI Kit](apps/main/src/frontend/) | Read-only Example Workspace, SVG Defense Map, Protection Effectiveness follow-up, Pattern Timeline, Protection Loss investigation, Counterexample & Blind Challenge playground, Cross-team Verification Matrix, Callbacks, Settings, Gadget, Macro & Byline |
| [Bitbucket companion](apps/bitbucket/src/index.ts) | Signed HMAC-SHA256 workspace bridge, repository/pipeline triggers, automated `close-call-replay` variant collection (JUnit API + `CLOSE_CALL_JUNIT_SUMMARY` fallback), daily recovery polling, and counts-only PR card |
| [Core](packages/core/src/), [contracts](packages/contracts/src/) & [demo data](packages/demo-data/src/) | Pure deterministic engines (>= 90% enforced V8 coverage), strict Zod schemas, blind-challenge engine, protection-effectiveness engine, and labeled demo fixtures |
| [Demo repository](demo-repo/SCENARIOS.md) & [pipeline snippet](snippets/README.md) | 21-execution multi-domain `pytest` challenges (5 Payments stages + Inventory + Scheduling) and drop-in Bitbucket Pipelines replay setup |
| [Evaluation](evaluation/) & [docs](docs/) | Offline rule benchmarks (`eval:rules`), hardened human study analyzer (`eval:study`), [study kit](docs/study-kit/facilitator-script.md), [self-case-study](docs/self-case-study.md), [architecture](docs/architecture.md), and [evidence appendix](docs/evidence-appendix.md) |

## Privacy & safety principles

Close Call is strictly advisory and designed around psychological safety: raw comments, source code, diffs, LLM prompts/outputs, and bridge credentials are never stored in SQL or logs; there are no per-person blame scores; cross-team views are de-identified, small-group suppressed (`n < 5`), and permission-checked at view time; and all automated captures, guardrails, repair issues, and cross-team shares require explicit human confirmation. See [Architecture & boundaries](docs/architecture.md), [Architecture decisions](docs/decisions.md), and [MIT License](LICENSE).
