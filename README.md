<p>
  <img src="docs/assets/close-call-logo.png" alt="Close Call logo" width="64" height="64" />
</p>

# Close Call

**Would your tests still catch the bug you almost shipped?**

Close Call turns a near miss recorded in Jira into a check your team can run again. Replay the old bug against today's tests, see when protection disappeared, and verify the repair.

**Two green builds. The same four tests. Only one caught the duplicate charge.**

[Install Close Call](https://developer.atlassian.com/console/install/79165b94-d768-4b93-a345-209635eb3943?signature=AYABeCCFk5JwMiQXU22vX3cvBLcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBKamoXpDB9CxokYYEI4yyYgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJf%2BC6uduBs%2Bhy1gqwIBEIA7wM3hARylNdi14SJLRi7C1ryD%2F5vsmFnibEpVE4GR1vcZ%2Fjai%2BLtNGXc3pVIKJWP6jD7qDj64W0Z4aygAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgExyLo7k90QcCbfqhgsRxc5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIgIkKyiC1%2BVbUad4AgEQgDun2U%2FUlYMQIKL6l7xvV4z1EXeh7Qhekj%2F%2BeLB%2ByJZV8284fL13paa4I6NCyh8eOJBF6aVNe%2FVacpcURAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARFnZC%2BoUkWPjoVzMY8kbN0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxdi9T3V3n0nFeWUjwCARCAOyJy44stthgQOQQv8Zr0ztNQyud4WsBZOHVH8awOQJ8JoYL4SQWn4EGh2siIS6TYv2lVQQEn2iyk11iLAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHlWyw224d%2Bv77A4kUz3OJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvqgolK8513xEbDTq%2B4khIrqdW0AWde61MnCH4MMhOpqNi%2FFQqzmjmIOX8NZNHa2hgh3UmUloBaF9kjB0zlZLNCqk%3D&product=jira&product=confluence) · [Try the two-minute example](docs/testing-instructions.md) · [Run it locally](#run-it-locally)

*The read-only example opens inside Jira after installation — no setup, writes, or Bitbucket connection required.*

![Comparison card in Close Call's read-only example: both the earlier build and the selected build pass all 4 ordinary tests. The earlier replay catches the duplicate charge, while the later replay misses it and records shipment A twice for the same $60 total.](docs/assets/readme/compare-runs.png)

*Controlled example in the installed Jira interface (recorded replay runs). Both builds passed all four tests. Replay exposed what the total hid: shipment A was charged twice, and shipment B was missed.*

## What did the green build miss?

Two $30 shipments, **A** and **B**, are authorized. A retry produces `A → A → B`. A ledger capped at two entries can keep the right $60 total while recording the wrong shipments.

This table compares the three code variants under replay (separate from the earlier vs. later test suites above):

| Code variant | Entries | Total | Outcome |
| --- | --- | ---: | --- |
| Apply each attempt until cap | A, A | $60 | A charged twice, B missed |
| Limit order to one charge | A | $30 | Valid shipment B blocked |
| Deduplicate each operation | A, B | $60 | Both charged once |

## Where did protection break?

A reviewer catches the retry issue in Jira. A human confirms the lesson and links a safeguard.

![Traced Defense Map in Close Call's read-only example: the duplicate payment capture close call slips past Tests, CI, and AI review before stopping at Human review. The Tests cell is outlined in red as protection lost with a D badge for previously demonstrated.](docs/assets/readme/defense-map.png)

*Read-only example (`EXAMPLE-BILL`) in the installed Jira interface. The traced near miss slipped past Tests, CI, and AI review before stopping at Human review; `Tests` shows a lost safeguard previously marked `D` (Demonstrated).*

A **missing test** needs test discovery fixed. A test that still runs with a **weakened assertion** needs a better assertion.

## Why did Refunds reject the obvious fix?

Limiting each order to one charge would block valid split shipments.

![Refunds Team requests card in Close Call's read-only example: the retry lesson applies, while the proposed one-capture-per-order fix conflicts with the cited sample policy Partial Capture and Split Settlement, followed by an approved Adapt contrast pair.](docs/assets/readme/refunds-conflict.png)

*Read-only example (`EXAMPLE-REFUNDS`) in the installed Jira interface.*

A receiving team keeps its exception private, then explicitly approves the de-identified contrast pair it shares back (`A, A → A` and `A, B → A, B`). This example uses static sample policy text, separate from live automated Confluence analysis (off by default).

## How do we know the repair works?

The team checks operation identity, so replay rejects both bad variants (`A, A` and `A`) and accepts the correct one (`A, B`).

![After repair callout in Close Call's read-only example: commit e5f6a7b is marked Restored (Demonstrated) and labeled Example Artifact SAMPLE-204, explaining that replay alone never grants Observed credit.](docs/assets/readme/repair-verified.png)

*Read-only example in Jira (`EXAMPLE ARTIFACT SAMPLE-204`). Replay restores the safeguard as **Demonstrated**; **Observed** remains unproven until a later, distinct catch occurs during ordinary work.*

A successful replay earns **Demonstrated**. **Observed** requires a later, independent catch during ordinary work.

## Can you fool the test yourself?

Open **Close Call → Try a challenge** in Jira to predict the failure in **Blind challenge mode** before revealing the change. The same approach ships for **Inventory** stock reservations and **Scheduling** across daylight-saving changes.

## Built on Atlassian

This diagram shows the **connected workflow** (adapted from [architecture & boundaries](docs/architecture.md)). The read-only example runs locally in the browser without these integrations.

```mermaid
flowchart TD
    A["Jira · Confirm a near miss"] --> B["Close Call on Forge · Link a safeguard"]
    C["Confluence · Review a team exception"] -.-> B
    B --> D["Bitbucket Pipelines · Replay three variants"]
    D --> E["Jira · Compare runs and verify the repair"]
    B -.-> F["Rovo and MCP · Check related work before a change"]

    classDef core fill:#0002ab,stroke:#60a5fa,color:#ffffff,stroke-width:1.5px;
    classDef jira fill:#ffffff,stroke:#0002ab,color:#0f172a,stroke-width:1.5px;
    classDef optional fill:#fff8e1,stroke:#fdb001,color:#1f2937,stroke-width:1.5px;

    class B core;
    class A,E jira;
    class C,D,F optional;
```

*Plain-text flow: confirm a near miss in Jira, link a safeguard in Close Call on Forge, optionally review a team exception in Confluence, replay three variants in Bitbucket Pipelines, compare runs and verify the repair in Jira, and optionally check related work via Rovo and MCP before changing code.*

In Rovo or MCP, ask: *"Would limiting each order to one charge break split shipments?"* Close Call returns matching lessons, the smallest counterexample, accepted exceptions, and protection status — and reports insufficient evidence instead of guessing or leaking restricted records.

## What we verified

During live integration testing, a local SQLite test passed despite four SQL placeholders and only two bound values; TiDB rejected it, and the team added a regression check (a development defect, not a customer incident or a catch made by Close Call). Fixture counts and offline benchmarks never represent adoption, prevented losses, dollars saved, or live AI accuracy.

| Area | Verified scope | Details |
| --- | --- | --- |
| Automated checks | 259 tests passed across 45 files (`npm run check`) | [Evidence appendix](docs/evidence-appendix.md) |
| Local replay | 21 `pytest` runs across Payments, Inventory, and Scheduling | [Verification log](docs/progress.md) |
| Offline benchmarks | Self-written synthetic comment, diff, citation, and temporal checks | [Evaluation](docs/evaluation.md) |
| Development defect | TiDB 4-vs-2 SQL placeholder mismatch and regression check | [Real development defect](docs/self-case-study.md) |

Production deployments recorded in the log are main `v2.4.0` and companion `v2.2.0`. MCP verification on main `v2.3.0` listed ten tools and ran two read-only calls against an empty ledger; earlier populated-ledger and full live Bitbucket checks used the previous development registration.

## Try it and reproduce it

**In Jira:** After installation (one-time org-admin scope consent), any project viewer can open **Close Call** and select **Explore a complete example** or **Try a challenge** — no optional provider, Bitbucket pairing, or demo provisioning needed. See the [walkthrough & judge route](docs/testing-instructions.md).

**Public default:** Public installs run in rules-only mode inside Atlassian with external Gemini off.

### Run it locally

Requires Node 22+ (tested on Node 24/26), npm, Python 3, and Git (no Atlassian account needed). Run all 21 local `pytest` replays:

```sh
cd demo-repo
python3 -m venv .venv
.venv/bin/python -m pip install pytest
.venv/bin/python -m pytest -q
.venv/bin/python verify-replay.py
```

Build and run the repository checks from the root:

```sh
npm ci
npm run build
npm run check
```

Optional CI replay: [Install Bitbucket Companion (optional)](https://developer.atlassian.com/console/install/31414cdc-0334-48f2-bd03-c380c6ed4406?signature=AYABeBUniBpcZbg1%2BRnN26591akAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1FBf937tvaZDg%2F2Stt8QggAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGZh2nj9CLodCuE8wIBEIA7Bs2aCPAfd%2BbIMeFO2wff2HOUOshB5%2FjIqJsRB49ClNpoWYuip1gQYD4NPC0H6%2B4drQy3%2FKIRU%2FS00tQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFe0pLm3HpKCDbMQG9TQoWmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhmbyuj7QPugephgxAgEQgDsnzJubmwq5hreadKTbiRVEHoEeheg0SWgdNotGpEtlm2rFqKIz5dwlo2SOooEWeolCCm8sLHtK2Duk5gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfP88Fn70LQLnNNw45%2B16GIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw%2FyncTjUNbQ0szfYYCARCAO0%2FdmUoUz6vjmbUaRBW%2F9zMzcqBC8bVZGbIqdzayo0w3dPZd2A5cGMc8Wl1tla5jIs0NT72c9gXBUF%2BhAgAAAAAMAAAQAAAAAAAAAAAAAAAAABfKMG%2FkIPCZb6OlPDcPmGX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJv76RxzRI8fDHOdqPn6Qp57I3B8PZ3PUiMHnHXrXZ2rU%2Fd2ZGBd%2F11%2FfjfDTNNgvh2L4fY9ipL59q5Ean0fivx3Fw%3D&product=bitbucket) and follow the [Bitbucket replay instructions](snippets/README.md).

**Privacy:** Human confirmation gates every saved record and cross-team share. Viewer permissions are checked on every read, with no raw comments, source code, diffs, prompts/outputs, bridge secrets, or blame scores stored. Adapt notes stay private to the receiving team unless explicitly approved. See [full architecture & boundaries](docs/architecture.md).

## Technical reference

<details>
<summary>Rovo agent, coding-agent skill, and MCP tool inventory (10 tools)</summary>

Close Call declares `app.rovo` (`tag: closecal`), the **Close Call** Rovo agent, the open-source coding-agent skill at [`apps/main/src/skills/check-close-calls-before-change/SKILL.md`](apps/main/src/skills/check-close-calls-before-change/SKILL.md), and **10 Atlassian MCP tools** (`rovo:mcp`).

Per-app Forge MCP endpoint (OAuth 2.1 PKCE, after enabling external MCP exposure in Atlassian Administration; see the [canonical MCP tool inventory](docs/architecture.md#mcp-tool-inventory)):

```text
https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943
```

<!-- mcp-inventory:start -->
- **Read-only (`GET`) organizational memory, defense map & preflight checks:** `query_org_memory`, `investigate_change_risk`, `get_close_calls`, `get_defense_map`, `get_protection_status`, `get_agent_guardrails`, `preflight_audit_diff`
- **Write / stateful actions requiring human confirmation:** `report_close_call` (`CREATE` write action — creates a pending close-call suggestion only, never auto-confirmed), `start_fire_drill` (`CREATE` — issues a single-use bound drill token), `complete_fire_drill` (`UPDATE` — records an `Attested` local drill receipt pending human confirmation; never claims `CI-confirmed` or `Observed` status)
<!-- mcp-inventory:end -->

Production `v2.3.0` (`2026-12-16`) listed all 10 unsuffixed tools via OAuth 2.1 PKCE and invoked two read-only calls (`query_org_memory` and `investigate_change_risk`) against an empty ledger with zero errors in Forge production logs. Earlier populated-ledger checks (`CCBILL` retrieval and `NOACCESS999` viewer-denial wording) used the previous development registration (`2026-12-15`, see [Evidence appendix](docs/evidence-appendix.md)). Development installations suffix tool names with `_development` (for example, `query_org_memory_development`).

</details>

<details>
<summary>Developer checks and repository map</summary>

`npm run check` runs TypeScript type-checking, ESLint plus the UI Design System token guard, strict Forge manifest validation (`npm run validate:manifests`), documentation link/anchor and exact manifest MCP tool-inventory validation (`npm run validate:docs`), and the full Vitest suite. Additional verification commands from the repository root:

```sh
npm run test:coverage
npm run eval:rules
npm run eval:study
```

`demo-repo/verify-replay.py` verifies exact JUnit test selections and failures against [recorded histories](packages/demo-data/recorded-runs/billing-retry-runs.json).

| Component | Responsibility |
| --- | --- |
| [Main Forge app](apps/main/src/index.ts) | Jira & Confluence modules, Forge SQL (45 migrations with installation-scoped cold-start recovery), async queues, Realtime, rules-only default detection inside Atlassian (plus optional explicitly opted-in Google Gemini API backend), Teamwork Graph, Rovo agent, `app.rovo` metadata, and 10 declared MCP tools |
| [Defense Map Custom UI](apps/main/static/map-ui/src/App.tsx) & [UI Kit](apps/main/src/frontend/) | Read-only Example Workspace, SVG Defense Map, Protection Effectiveness follow-up, Pattern Timeline, Protection Loss investigation, Counterexample & Blind Challenge playground, Cross-team Verification Matrix, Callbacks, Settings, Gadget, Macro & Byline |
| [Bitbucket companion](apps/bitbucket/src/index.ts) | Signed HMAC-SHA256 workspace bridge, repository/pipeline triggers, automated `close-call-replay` variant collection (JUnit API + `CLOSE_CALL_JUNIT_SUMMARY` fallback), daily recovery polling, and counts-only PR card |
| [Core](packages/core/src/), [contracts](packages/contracts/src/) & [demo data](packages/demo-data/src/) | Pure deterministic engines (>= 90% enforced V8 coverage), strict Zod schemas, blind-challenge engine, protection-effectiveness engine, and labeled demo fixtures |
| [Demo repository](demo-repo/SCENARIOS.md) & [pipeline snippet](snippets/README.md) | 21-execution multi-domain `pytest` challenges (5 Payments stages + Inventory + Scheduling) and drop-in Bitbucket Pipelines replay setup |
| [Evaluation](evaluation/) & [docs](docs/) | Offline rule benchmarks (`eval:rules`), hardened human study analyzer (`eval:study`), [study kit](docs/study-kit/facilitator-script.md), [self-case-study](docs/self-case-study.md), [architecture](docs/architecture.md), and [evidence appendix](docs/evidence-appendix.md) |

</details>

<details>
<summary>Deeper design docs, study kit, and license</summary>

- [Walkthrough & judge route](docs/testing-instructions.md) — non-admin route, install-time consent, live runbooks, and troubleshooting
- [Architecture & data boundaries](docs/architecture.md) — end-to-end flow, permission enforcement, Forge modules, and canonical MCP table
- [Architecture decisions](docs/decisions.md) — design rationale and trade-offs
- [Evidence appendix](docs/evidence-appendix.md) — claim-by-claim provenance table
- [Verification log](docs/progress.md) — chronological local and live deployment checks
- [Evaluation](docs/evaluation.md) — offline synthetic benchmark outputs and limits
- [Real development defect](docs/self-case-study.md) — TiDB SQL placeholder mismatch case study
- [Study kit facilitator script](docs/study-kit/facilitator-script.md) — independent human study materials (`protocol_ready_no_human_sessions`)
- [MIT License](LICENSE)

</details>
