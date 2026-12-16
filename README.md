<p>
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/readme/art/hero-banner-mobile.png" />
    <img src="docs/assets/readme/art/hero-banner.png" alt="Close Call — replayable safeguard checks. The double-C mark sits beside a test gate where an amber retry operation slips past as A plus A equals $60." width="100%" />
  </picture>
</p>

# Would your tests still catch the bug you almost shipped?

Close Call turns a near miss in Jira into a check you can run again. Replay the old bug against today's tests and see whether the safeguard still works.

**Two green builds. The same four tests. Only one caught the duplicate charge.**

**[Install Close Call](https://developer.atlassian.com/console/install/79165b94-d768-4b93-a345-209635eb3943?signature=AYABeCCFk5JwMiQXU22vX3cvBLcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBKamoXpDB9CxokYYEI4yyYgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJf%2BC6uduBs%2Bhy1gqwIBEIA7wM3hARylNdi14SJLRi7C1ryD%2F5vsmFnibEpVE4GR1vcZ%2Fjai%2BLtNGXc3pVIKJWP6jD7qDj64W0Z4aygAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgExyLo7k90QcCbfqhgsRxc5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIgIkKyiC1%2BVbUad4AgEQgDun2U%2FUlYMQIKL6l7xvV4z1EXeh7Qhekj%2F%2BeLB%2ByJZV8284fL13paa4I6NCyh8eOJBF6aVNe%2FVacpcURAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARFnZC%2BoUkWPjoVzMY8kbN0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxdi9T3V3n0nFeWUjwCARCAOyJy44stthgQOQQv8Zr0ztNQyud4WsBZOHVH8awOQJ8JoYL4SQWn4EGh2siIS6TYv2lVQQEn2iyk11iLAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHlWyw224d%2Bv77A4kUz3OJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvqgolK8513xEbDTq%2B4khIrqdW0AWde61MnCH4MMhOpqNi%2FFQqzmjmIOX8NZNHa2hgh3UmUloBaF9kjB0zlZLNCqk%3D&product=jira&product=confluence)** · **[Try the two-minute example](docs/testing-instructions.md)** · **[Run it locally](#run-it-locally)**

*The read-only example is available inside Jira after installation and needs no Bitbucket connection or AI key.*

<p>
  <a href="docs/assets/readme/compare-runs.png">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/assets/readme/framed/compare-runs-mobile.png" />
      <img src="docs/assets/readme/framed/compare-runs-lead.png" alt="Compare runs card in Close Call's read-only Jira example: both the earlier build and the selected build pass 4 of 4 ordinary tests, while replay shows Duplicate caught earlier and Duplicate missed later, with Expected A + B ($60) versus Replayed A + A ($60)." width="100%" />
    </picture>
  </a>
</p>

*Read-only example in Jira (recorded replay runs). Both builds passed 4 of 4 ordinary tests; replay compares two test suites against the same bug and exposes A charged twice instead of A and B. Select the image for the full-size capture.*

## <img src="docs/assets/readme/art/motif-replay.svg" alt="" width="25" height="20" align="absmiddle" />How can $60 be wrong?

Two $30 shipments, **A** and **B**, are authorized. A retry delivers `A → A → B`, and only two ledger entries fit. Spot the mistake below before reading on.

<p>
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/readme/art/ledger-60-mobile.png" />
    <img src="docs/assets/readme/art/ledger-60.png" alt="Controlled replay of input A, A, B across three implementations with a 2-entry ledger cap: the original defect records A plus A for $60 and drops B; per-operation deduplication records A plus B for $60; a one-charge-per-order limit records A for $30 and blocks valid shipment B." width="100%" />
  </picture>
</p>

The original defect records `A + A` ($60), charging **A** twice and dropping **B**. A one-charge limit records `A` ($30), blocking valid **B**. Deduplicating per operation records `A + B` ($60). This compares three implementations on one input — separate from the earlier-vs-later test suites above.

<details>
<summary>View the three-variant ledger table</summary>

| Input for all variants | Entries | Total | Reader takeaway |
| --- | --- | ---: | --- |
| `A → A → B` under the original defect | A + A | $60 | A charged twice, B missed |
| Same input with a one-charge limit | A | $30 | The retry stops, but B is blocked |
| Same input with per-operation deduplication | A + B | $60 | Both authorized shipments charged once |

</details>

## What changed in the test?

A reviewer catches the retry issue before release; the team confirms the lesson in Jira and links a safeguard. Later, the test still runs but checks only the total instead of which shipments were charged (excerpt from `test_both`; the full [weakened fixture](demo-repo/verify-replay.py) also changes `test_retry` and `test_second`, while the [repaired test](demo-repo/tests/test_operations.py) checks identities again):

```diff
- self.assertEqual(30 * len(effects("AAB")), 60)
+ self.assertEqual(effects("AAB"), "AB")
```

A weakened assertion stays green and needs a stronger check; a test dropping out of discovery needs test discovery fixed.

<p>
  <a href="docs/assets/readme/defense-map.png">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/assets/readme/framed/defense-map-mobile.png" />
      <img src="docs/assets/readme/framed/defense-map-framed.png" alt="Traced Defense Map in Close Call's read-only example (EXAMPLE-BILL): the retry close call slips past Tests (4 slipped, outlined red as protection lost), CI, and AI review before stopping at Human review (4 caught), with the map key visible below." width="100%" />
    </picture>
  </a>
</p>

*Read-only example (`EXAMPLE-BILL`) in Jira showing the traced path and key. Select the image for the full-size capture.*

<details>
<summary>Watch the 10-second replay (recorded from the built-in Jira example)</summary>

![Silent 10-second looping capture recorded from Close Call's built-in read-only Jira example: starts on Defense map showing the Protection lost card, clicks Compare runs showing both 4 of 4 builds and equal $60 totals, then clicks View recorded repair and holds on After repair Restored (Demonstrated).](docs/assets/readme/preview/replay-10s.gif)

*Silent 10-second clip recorded directly from the installed read-only example (0–2 s Defense map, 2–6 s Compare runs, 6–7 s View recorded repair, 7–10 s After repair). Separate from the submission video.*

</details>

**Which fixes still need proof?** **Protection effectiveness** contrasts Billing's demonstrated repair with **Inventory → Tests (`SAMPLE-310`)**, where a test exists (`Patched`) but replay has not verified it yet.

## <img src="docs/assets/readme/art/motif-decision.svg" alt="" width="25" height="20" align="absmiddle" />Why did Refunds say no?

Billing proposes one charge per order. Refunds needs two legitimate shipments to go through. The teams agree on the risk and disagree on the fix.

<p>
  <a href="docs/assets/readme/refunds-conflict.png">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/assets/readme/framed/refunds-conflict-mobile.png" />
      <img src="docs/assets/readme/framed/refunds-conflict-focus.png" alt="Refunds Team requests crop in Close Call's read-only example: the retry lesson applies, while the proposed one-capture-per-order fix is marked Conflicts against the cited sample policy Partial Capture and Split Settlement (Sample) (v1)." width="100%" />
    </picture>
  </a>
</p>

*Read-only example (`EXAMPLE-REFUNDS`) using static sample policy text, distinct from live automated Confluence analysis (off by default). Select for the full panel.*

Refunds keeps its exception private and turns the objection into two approved, testable rules shared back: `A, A → A` and `A, B → A, B`.

## <img src="docs/assets/readme/art/motif-repair.svg" alt="" width="25" height="20" align="absmiddle" />Did the repair work?

<p>
  <a href="docs/assets/readme/repair-verified.png">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/assets/readme/framed/repair-verified-mobile.png" />
      <img src="docs/assets/readme/framed/repair-verified-framed.png" alt="After repair callout in Close Call's read-only example: commit e5f6a7b on 2026-12-10 is marked Restored (Demonstrated) and labeled Example Artifact SAMPLE-204." width="100%" />
    </picture>
  </a>
</p>

*In this recorded example, the repaired test rejects both bad versions and accepts the correct one. That earns **Demonstrated**. **Observed** requires a later, independent catch during ordinary work.*

## What happens before the next change?

Before touching retry logic, a developer asks: *"Would one charge per order break split shipments?"* Rovo or an MCP client retrieves permitted lessons and approved exceptions, and reports when evidence is unavailable instead of guessing. Coding agents can follow the open-source [pre-change skill](apps/main/src/skills/check-close-calls-before-change/SKILL.md).

In Jira, open **Close Call → Try a challenge**. Predict what went wrong in a Payments or Inventory case in **Blind challenge mode**. For daylight-saving scenarios, choose **Counterexample discovery → Scheduling**.

## Built on Atlassian

<p>
  <img src="docs/assets/readme/art/badge-forge.png" alt="Atlassian Forge" width="148" height="26" />
  <img src="docs/assets/readme/art/badge-jira.png" alt="Jira" width="68" height="26" />
  <img src="docs/assets/readme/art/badge-confluence.png" alt="Confluence" width="112" height="26" />
  <img src="docs/assets/readme/art/badge-bitbucket.png" alt="Bitbucket Pipelines" width="163" height="26" />
  <img src="docs/assets/readme/art/badge-rovo-mcp.png" alt="Rovo and MCP" width="113" height="26" />
</p>

<p>
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/readme/art/architecture-mobile.png" />
    <img src="docs/assets/readme/art/architecture.png" alt="Two-row connected workflow on Atlassian: Jira confirms a near miss with human review, Close Call on Forge links the safeguard centrally, optional Bitbucket Pipelines replays three variants and returns JUnit summaries to Compare runs in Jira, optional Confluence supplies team policy context, and optional Rovo and MCP read permitted evidence before the next change." width="100%" />
  </picture>
</p>

Bitbucket replay, Confluence reads, Teamwork Graph, external MCP, and optional Gemini API each require separate setup; the read-only example runs locally without a connected pipeline. See [complete architecture](docs/architecture.md).

## What we verified

Integration testing exposed a local SQLite test passing with four SQL placeholders and two bound values; TiDB rejected it, and the team added a regression guard (not a customer incident or a Close Call catch). Fixture counts and offline benchmarks are not adoption, prevented losses, savings, live AI accuracy, or guaranteed zero cost.

| Area | Verified scope | Source |
| --- | --- | --- |
| Automated checks | 259 tests passed across 45 files (`npm run check`) | [Verification log](docs/progress.md) |
| Local replay | 21 `pytest` runs across Payments, Inventory, and Scheduling | [Evidence appendix](docs/evidence-appendix.md) |
| Offline benchmarks | Self-written synthetic comment, diff, citation, and temporal checks | [Evaluation](docs/evaluation.md) |
| Development case study | TiDB 4-vs-2 SQL placeholder mismatch and regression guard | [Self-case-study](docs/self-case-study.md) |

## Can you make a broken payment look correct?

- **[Install Close Call](https://developer.atlassian.com/console/install/79165b94-d768-4b93-a345-209635eb3943?signature=AYABeCCFk5JwMiQXU22vX3cvBLcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBKamoXpDB9CxokYYEI4yyYgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJf%2BC6uduBs%2Bhy1gqwIBEIA7wM3hARylNdi14SJLRi7C1ryD%2F5vsmFnibEpVE4GR1vcZ%2Fjai%2BLtNGXc3pVIKJWP6jD7qDj64W0Z4aygAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgExyLo7k90QcCbfqhgsRxc5AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIgIkKyiC1%2BVbUad4AgEQgDun2U%2FUlYMQIKL6l7xvV4z1EXeh7Qhekj%2F%2BeLB%2ByJZV8284fL13paa4I6NCyh8eOJBF6aVNe%2FVacpcURAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEARFnZC%2BoUkWPjoVzMY8kbN0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxdi9T3V3n0nFeWUjwCARCAOyJy44stthgQOQQv8Zr0ztNQyud4WsBZOHVH8awOQJ8JoYL4SQWn4EGh2siIS6TYv2lVQQEn2iyk11iLAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHlWyw224d%2Bv77A4kUz3OJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvqgolK8513xEbDTq%2B4khIrqdW0AWde61MnCH4MMhOpqNi%2FFQqzmjmIOX8NZNHa2hgh3UmUloBaF9kjB0zlZLNCqk%3D&product=jira&product=confluence)** — One-time org-admin consent; any project viewer can then open the example.
- **Try a challenge** — Open any Jira project → **Close Call → Try a challenge** (see the [walkthrough](docs/testing-instructions.md)).
- **[Run 21 replays locally](#run-it-locally)** — No Atlassian account needed.

### Run it locally

Requires Node 22+ (tested on Node 24/26), npm, Python 3, and Git. Run all 21 local `pytest` replays:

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

Optional CI replay: [Install Bitbucket Companion (optional)](https://developer.atlassian.com/console/install/31414cdc-0334-48f2-bd03-c380c6ed4406?signature=AYABeBUniBpcZbg1%2BRnN26591akAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1FBf937tvaZDg%2F2Stt8QggAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPGZh2nj9CLodCuE8wIBEIA7Bs2aCPAfd%2BbIMeFO2wff2HOUOshB5%2FjIqJsRB49ClNpoWYuip1gQYD4NPC0H6%2B4drQy3%2FKIRU%2FS00tQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFe0pLm3HpKCDbMQG9TQoWmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhmbyuj7QPugephgxAgEQgDsnzJubmwq5hreadKTbiRVEHoEeheg0SWgdNotGpEtlm2rFqKIz5dwlo2SOooEWeolCCm8sLHtK2Duk5gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfP88Fn70LQLnNNw45%2B16GIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw%2FyncTjUNbQ0szfYYCARCAO0%2FdmUoUz6vjmbUaRBW%2F9zMzcqBC8bVZGbIqdzayo0w3dPZd2A5cGMc8Wl1tla5jIs0NT72c9gXBUF%2BhAgAAAAAMAAAQAAAAAAAAAAAAAAAAABfKMG%2FkIPCZb6OlPDcPmGX%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJv76RxzRI8fDHOdqPn6Qp57I3B8PZ3PUiMHnHXrXZ2rU%2Fd2ZGBd%2F11%2FfjfDTNNgvh2L4fY9ipL59q5Ean0fivx3Fw%3D&product=bitbucket) and follow the [Bitbucket pipeline instructions](snippets/README.md).

**Privacy:** Close Call saves suggestions for human review. People confirm near misses and approve what they share across teams. Adapt notes stay private unless explicitly shared. Records are filtered by viewer permissions. Bridge credentials stay in Forge secret storage. Public installs use rules with external Gemini off. See [architecture & data boundaries](docs/architecture.md) for how comments, diffs, and logs are handled.

## Technical reference

<details>
<summary>Full-size original screenshots (4 unmodified captures)</summary>

- [Compare runs (full card, 2134 × 1044)](docs/assets/readme/compare-runs.png)
- [Defense Map (traced path & key, 2134 × 1198)](docs/assets/readme/defense-map.png)
- [Refunds policy conflict (full card & contrast pair, 2134 × 1506)](docs/assets/readme/refunds-conflict.png)
- [Verified repair (After repair callout, 2054 × 286)](docs/assets/readme/repair-verified.png)

</details>

<details>
<summary>Rovo agent, coding-agent skill, deployments, and MCP tool inventory (10 tools)</summary>

Close Call declares `app.rovo` (`tag: closecal`), the **Close Call** Rovo agent, the open-source coding-agent skill at [`apps/main/src/skills/check-close-calls-before-change/SKILL.md`](apps/main/src/skills/check-close-calls-before-change/SKILL.md), and **10 Atlassian MCP tools** (`rovo:mcp`).

Per-app Forge MCP endpoint (OAuth 2.1 PKCE, after enabling external MCP exposure in Atlassian Administration; see the [canonical MCP tool inventory](docs/architecture.md#mcp-tool-inventory)):

```text
https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943
```

<!-- mcp-inventory:start -->
- **Read-only (`GET`) organizational memory, defense map & preflight checks:** `query_org_memory`, `investigate_change_risk`, `get_close_calls`, `get_defense_map`, `get_protection_status`, `get_agent_guardrails`, `preflight_audit_diff`
- **Write / stateful actions requiring human confirmation:** `report_close_call` (`CREATE` write action — creates a pending close-call suggestion only, never auto-confirmed), `start_fire_drill` (`CREATE` — issues a single-use bound drill token), `complete_fire_drill` (`UPDATE` — records an `Attested` local drill receipt pending human confirmation; never claims `CI-confirmed` or `Observed` status)
<!-- mcp-inventory:end -->

**Deployment & live-check context:** The [verification log](docs/progress.md) records production deployments of the main app at `v2.4.0` and the Bitbucket companion at `v2.2.0`. Production `v2.3.0` (`2026-12-16`) listed all 10 unsuffixed tools via OAuth 2.1 PKCE and invoked two read-only calls (`query_org_memory` and `investigate_change_risk`) against an empty ledger with zero errors in Forge production logs. Earlier populated-ledger checks (`CCBILL` retrieval and `NOACCESS999` viewer-denial wording) and full live three-stage Bitbucket replay checks used an earlier development registration (`2026-12-14`–`2026-12-15`, see [Evidence appendix](docs/evidence-appendix.md)). Development installations suffix tool names with `_development` (for example, `query_org_memory_development`).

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
