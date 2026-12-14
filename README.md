# Close Call

Two builds are green. Both run and pass the **same four tests**. Yet the second build silently lets a **duplicate payment capture** reach production — because a weakened assertion checked only the `$60` total (`A, A`) instead of the distinct `$30` shipments (`A, B`).

**Close Call** connects a recorded near miss in Jira to verifiable evidence that a specific safeguard still catches the bug — across Jira, Confluence, Bitbucket, Rovo, MCP, Forge SQL, Forge LLM, and Forge Realtime.

**For judges** · [Walkthrough & judge route](docs/testing-instructions.md) · [Architecture & boundaries](docs/architecture.md) · [Evidence appendix](docs/evidence-appendix.md) · [Self-case-study](docs/self-case-study.md) · [Evaluation](docs/evaluation.md) · [Verification log](docs/progress.md) · [Architecture decisions](docs/decisions.md)

## The core example: duplicate payment capture

An order has two authorized `$30` shipments, **`A`** and **`B`**. A network retry sends **`A, A, B`**.

- The **defective ledger** records **`A, A`** (`$60` total — duplicate capture on `A`, missing `B`).
- The **correct ledger** records **`A, B`** (`$60` total — each authorized shipment captured once).
- An **over-broad fix** ("allow at most one capture per order") stops the retry of `A` but incorrectly blocks authorized shipment **`B`**. **Refunds** is the team whose Confluence policy (*Partial Capture & Split Settlement*) identifies that exception.

A three-way behavioral replay checks all three variants (`original` defect, `overcorrection`, and `corrected`) with the same selected tests. Across **five Payments stages** (`before`, `moved` discovery gap, `direct` file run, `weakened` assertion where all 4 tests still pass, and `restored`) plus **two additional domains** (**Inventory** stock reservation and **Scheduling** daylight-saving recurrence), the local verifier executes **21 real `pytest` runs** in isolated temporary directories.

## Fastest way to explore Close Call

Opening Close Call in Jira gives first-time users three clear choices without requiring Bitbucket, Confluence, or AI budget up front:

1. **Try a challenge (~60 seconds, zero writes)** — Run browser-local counterexample discovery across Payments, Inventory, and Scheduling, or switch to **Blind challenge mode** to diagnose hidden build/replay outcomes strictly from observable signals.
2. **Explore a complete example (~2–3 minutes, read-only)** — Browse the full labeled Billing/Refunds/Checkout example (Defense Map, **Protection effectiveness**, Pattern Timeline, 5-stage Replay History, Protection Claim Card, Refunds split-shipment callback & contrast pair, Dependency Intelligence, Cross-team Verification Matrix, Decision Drift, and Privacy) with zero SQL writes, LLM calls, or project changes.
3. **Connect your organization (live product)** — Inspect live readiness prerequisites and connect Jira, optional Confluence, Teamwork Graph, Rovo/MCP, and the optional Bitbucket companion.

## Open-source Agent Skill (`SKILL.md`) & 10 MCP Tools

Close Call declares `app.rovo` (`tag: closecal`) and exposes **10 Atlassian MCP tools** (`rovo:mcp`) alongside an open-source coding-agent skill at [`apps/main/src/skills/check-close-calls-before-change/SKILL.md`](apps/main/src/skills/check-close-calls-before-change/SKILL.md):

- Query organizational memory and active challenges (`query_org_memory`, `get_close_calls`, `get_protection_status`, `get_safeguard_evidence`)
- Investigate planned-change risks against documented exceptions (`investigate_change_risk`, `get_agent_guardrails`, `preflight_audit_diff`)
- Run bounded local fire drills with single-use tokens and explicit human confirmation (`start_fire_drill`, `complete_fire_drill`, `get_fire_drill_status`) — attested local runs never claim CI-confirmed or Observed status.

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
| [Main Forge app](apps/main/src/index.ts) | Jira & Confluence modules, Forge SQL (45 migrations), async queues, Realtime, Forge LLM, Teamwork Graph, Rovo agent, `app.rovo` metadata, and 10 MCP tools |
| [Defense Map Custom UI](apps/main/static/map-ui/src/App.tsx) & [UI Kit](apps/main/src/frontend/) | Read-only Example Workspace, SVG Defense Map, Protection Effectiveness follow-up, Pattern Timeline, Protection Loss investigation, Counterexample & Blind Challenge playground, Cross-team Verification Matrix, Callbacks, Settings, Gadget, Macro & Byline |
| [Bitbucket companion](apps/bitbucket/src/index.ts) | Signed HMAC-SHA256 workspace bridge, repository/pipeline triggers, automated `close-call-replay` variant collection & daily recovery polling, and counts-only PR card |
| [Core](packages/core/src/), [contracts](packages/contracts/src/) & [demo data](packages/demo-data/src/) | Pure deterministic engines (>= 90% enforced V8 coverage), strict Zod schemas, blind-challenge engine, protection-effectiveness engine, and labeled demo fixtures |
| [Demo repository](demo-repo/SCENARIOS.md) & [pipeline snippet](snippets/README.md) | 21-execution multi-domain `pytest` challenges (5 Payments stages + Inventory + Scheduling) and drop-in Bitbucket Pipelines replay setup |
| [Evaluation](evaluation/) & [docs](docs/) | Offline rule benchmarks (`eval:rules`), hardened human study analyzer (`eval:study`), [study kit](docs/study-kit/facilitator-script.md), [self-case-study](docs/self-case-study.md), [architecture](docs/architecture.md), and [evidence appendix](docs/evidence-appendix.md) |

## Privacy & safety principles

Close Call is strictly advisory and designed around psychological safety: raw comments, source code, diffs, LLM prompts/outputs, and bridge credentials are never stored in SQL or logs; there are no per-person blame scores; cross-team views are de-identified, small-group suppressed (`n < 5`), and permission-checked at view time; and all automated captures, guardrails, repair issues, and cross-team shares require explicit human confirmation. See [Architecture & boundaries](docs/architecture.md), [Architecture decisions](docs/decisions.md), and [MIT License](LICENSE).
