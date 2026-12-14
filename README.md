# Close Call

A reviewer spots a duplicate refund, a regression test lands, and a month later a file move quietly takes the test out of the normal build. **Close Call** connects a recorded near miss in Jira to verifiable evidence that the safeguard still works — across Jira, Confluence, Bitbucket, Rovo, MCP, Forge SQL, Forge LLM, and Forge Realtime.

**For judges** · [Development walkthrough](docs/testing-instructions.md) · [Open-source agent skill (`SKILL.md`)](apps/main/src/skills/check-close-calls-before-change/SKILL.md) · [Verification log](docs/progress.md) · [Evaluation](docs/evaluation.md) · [Architecture decisions](docs/decisions.md)

Start with **Billing → Close Call → Compare runs** on a prepared site. Follow the test count from four to one. Then try **Holes & exercise** with `A, A, B`: a duplicate `A` and a missing `B` can cancel out in the total, while the ledger exposes both errors. In **Refunds → Callbacks**, check whether Billing's proposed fix would block an authorized second shipment, reassess the fix per operation, and inspect the cross-team executable verification matrix.

## Open-source Agent Skill (`SKILL.md`) & MCP Tools

Close Call exposes 10 Atlassian MCP tools (`rovo:mcp`) alongside an open-source skill at [`apps/main/src/skills/check-close-calls-before-change/SKILL.md`](apps/main/src/skills/check-close-calls-before-change/SKILL.md) that third-party coding agents can load to query organizational memory (`query_org_memory`), investigate planned-change risks (`investigate_change_risk`), check approved guardrails (`get_agent_guardrails`), audit diffs in memory (`preflight_audit_diff`), and run bounded fire drills (`start_fire_drill`, `complete_fire_drill`).

## Reproduce locally

Use Node 22+ / 24 with npm, Python 3, and Git. From the repository root:

```sh
npm ci
npm run build
npm run check
npm run test:coverage
npm run eval:rules
```

The [local replay](docs/testing-instructions.md#local-replay) runs `pytest` across multi-domain challenges (Payments, Inventory, and Scheduling) in isolated temporary directories — no Atlassian account or repository connection is required. [Offline evaluation](docs/evaluation.md) runs the 300-comment, 40-diff, 20-citation, and 60-case temporal blind benchmarks.

## Repository layout

| Component | Responsibility |
| --- | --- |
| [Main Forge app](apps/main/src/index.ts) | Jira & Confluence modules, Forge SQL (45 migrations), async queues, Realtime, Forge LLM, Teamwork Graph, Rovo agent, and 10 MCP tools |
| [Defense Map Custom UI](apps/main/static/map-ui/src/App.tsx) & [UI Kit](apps/main/src/frontend/) | Interactive SVG Defense Map, Protection Loss investigation, Counterexample playground, Cross-team Verification Matrix, Callbacks, Settings, Gadget, Macro & Byline |
| [Bitbucket companion](apps/bitbucket/src/index.ts) | Signed HMAC-SHA256 workspace bridge, repository/pipeline triggers, custom `close-call-replay` collection, and counts-only PR card |
| [Core](packages/core/src/), [contracts](packages/contracts/src/) & [demo data](packages/demo-data/src/) | Pure deterministic engines (100% line coverage), strict Zod schemas, and labeled demo fixtures |
| [Demo repository](demo-repo/SCENARIOS.md) & [pipeline snippet](snippets/README.md) | Reproducible multi-domain `pytest` challenges and drop-in Bitbucket Pipelines replay setup |
| [Evaluation](evaluation/) & [docs](docs/) | Synthetic & temporal blind benchmarks, UI specs, impact study protocol, and verification logs |

## Privacy & safety principles

Close Call is advisory only and designed around psychological safety: raw comments, diffs, LLM prompts/outputs, and credentials are never stored in SQL or logs; there are no author-blame scores; cross-team views are de-identified and permission-checked at view time; and all automated captures, guardrails, and cross-team shares require explicit human confirmation. See [Architecture decisions](docs/decisions.md) and [MIT License](LICENSE).
