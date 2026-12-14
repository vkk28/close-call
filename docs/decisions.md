# Close Call: Platform Checks & Architectural Decisions

Every verified Forge platform fact, scope choice, and architectural tradeoff is logged here with date and reference.

## 2026-12-14 — Initial Platform Verification (M0)

| # | Topic | Verified Fact / Decision | Reference |
|---|---|---|---|
| D-001 | Runtime | `nodejs22.x` is supported for modern Forge apps with Rovo modules (`app.runtime.name: nodejs22.x`, `memoryMB: 512`). | Atlassian Forge Manifest Reference (`app.runtime`) |
| D-002 | App Compatibility | Multi-app compatibility uses `app.compatibility.jira.required: true` and `app.compatibility.confluence.required: false`, sharing one installation and one Forge SQL database. Bitbucket uses a separate companion app (`apps/bitbucket`). | Atlassian Forge App Compatibility docs |
| D-003 | `app.rovo` Metadata | Required for `rovo:mcp` and `rovo:skill` from Jan 5, 2027 (matching the Codegeist 2026 judging start date). Added to `apps/main/manifest.yml`: `tag: closecal` (8/8 chars), `description` (68/100 chars), `keywords` combined length 34/50 chars (`close-call`, `defenses`, `safety`, `guardrails`). All 13 action keys (max 23 chars) and skill key (`check-close-calls-before-change`, 31 chars; `closecal:` prefixed 40 chars) are well under the 55-char limit. Verified with `forge lint` (`@forge/cli@16.1.0`): **0 errors, 0 warnings**, and deployed cleanly to `development` as `Close Call v2.13.0` on `one-atlas-inhy.atlassian.net` with no major-version upgrade. | Atlassian Changelog (`rl_entry=f18d54509fb1`, checked 2026-12-14), `forge lint`, & `forge deploy -e development` (`v2.13.0`) |
| D-004 | Forge SQL (`@forge/sql`) | Manifest requires `modules.sql: [{ key: main, engine: mysql }]`. Uses `migrationRunner.enqueue(name, ddl).run()` for DDL and `sql.prepare(query).bindParams(...).execute()` for DML. `DATETIME(3)` values return as strings over JSON and are parsed explicitly in `db.ts`. | `@forge/sql` v4.0.12 reference |
| D-005 | Forge LLMs (`@forge/llm`) | Manifest requires `modules.llm: [{ key: main-llm, model: [claude] }]` (triggers major version; included in M0). Uses `chat({ model, messages })` and `list()`. Small tier targets Haiku (`claude-haiku-4-5-20251001`, configurable via settings/list fallback); large tier targets Sonnet (`claude-sonnet-4-6`, configurable). Response text extracted safely from `choices[0].message.content` (string or block array). | `@forge/llm` v1.1.1 reference |
| D-006 | Forge Realtime (`@forge/realtime`) | Async queue consumers have no active UI module context, so standard `publish()` is unavailable there. Consumers publish via `publishGlobal()` authenticated with tokens signed via `signRealtimeToken()` scoped to the originating job/context, carrying IDs and status only (never content). | Atlassian Forge Realtime docs |
| D-007 | Forge Async Events (`@forge/events`) | Uses `new Queue({ key })` and `queue.push({ body, delayInSeconds })`. Consumer functions declare `timeoutSeconds: 900`. | `@forge/events` v3.0.12 reference |
| D-008 | Forge Secret Storage (`@forge/kvs`) | Bridge secrets stored exclusively via `kvs.setSecret()` and read via `kvs.getSecret()`. Never stored in SQL, KVS plain keys, logs, or git. | `@forge/kvs` v2.1.4 reference |
| D-009 | Web Trigger & Bridge Host | Main app declares `webtrigger` `cc-bridge` with `urlFormat: v2` (`*.webtrigger.atlassian.app`) and `response.type: dynamic`. Bitbucket companion declares `permissions.external.fetch.backend` for both `*.webtrigger.atlassian.app` and `*.hello.atlassian-dev.net` (covering v2 and v1 fallback). | Atlassian Forge Web Trigger docs |
| D-010 | Action Input Schema | Forge `action` `inputs` entries accept primitive types (`string`, `number`, `boolean`) with `title`, `type`, `required`, `description`. Complex inputs (`files`, `results`) are passed as JSON strings and validated with strict Zod schemas. `actionVerb` uses `GET`, `CREATE`, `UPDATE`. | Atlassian Forge Action module docs |
| D-011 | Teamwork Graph Scopes | Read-only scopes follow `read:graph:<object>:<product>`. Frozen list: `read:graph:issue:jira`, `read:graph:team:atlassian`, `read:graph:user:atlassian`, `read:graph:space:confluence`, `read:graph:pull-request:external`, `read:graph:deployment:external`, `read:graph:build:external`, `read:graph:repository:external`. Intermediate hops require scopes; missing scopes return empty results without errors, handled via `graph.ts` health probes. | Atlassian Teamwork Graph Scopes docs |
| D-012 | Demo resource ownership | The admin flow creates dedicated projects and an optional Confluence space. The existing-project resolver fallback can create tracked Jira issues. It skips Confluence pages in pre-existing spaces. Removal uses tracked identities and leaves unverified containers in place. | [Lifecycle tests](../apps/main/src/services/demoService.test.ts) |
| D-013 | Bitbucket Companion Modules & Scopes | Uses `bitbucket:repoPullRequestCard`, `bitbucket:workspaceSettingsMenuPage`, triggers for PR comment/PR update/reviewer status/fulfilled/build-status/push/deployment, and daily `scheduledTrigger`. Scopes: `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `read:pipeline:bitbucket`, `write:pipeline:bitbucket`, `storage:app`. | Atlassian Forge Bitbucket module & events docs |
| D-014 | Local packaging | Workspaces compile with TypeScript project references. Both Forge apps retain extensionless relative imports and non-composite app configs. | [Verification](progress.md) |
| D-015 | Manifest compatibility | Confirmed 2026-12-14: `@forge/manifest@13.10.0` (and `13.11.0-next.5` / `13.10.0-next.3-experimental-f9cb552`) ships a local `manifest-schema.json` whose `AppSchema` still omits `rovo`, while `@forge/cli@16.1.0` (`forge lint` and `forge deploy`) runs Atlassian's live server-side schema validator which actively enforces `app.rovo` ahead of 5 Jan 2027. Resolved without disabling schema validation: `apps/main/manifest.yml` now declares valid `app.rovo`, `forge lint` passes with **No issues found** (0 errors, 0 warnings), and `scripts/validate-manifests.mjs` augments only the missing `AppSchema.properties.rovo` sub-schema in `@forge/manifest/schema.json` while keeping full Ajv schema validation + strict Rovo length/key checks enabled (verified by `manifestValidation.test.ts`). | [Manifest validation](../scripts/validate-manifests.mjs), [Manifest tests](../apps/main/src/manifestValidation.test.ts) |
| D-017 | Distribution & installation boundary | Codegeist 2026 rules (`codegeist2026.devpost.com/rules`, checked 2026-12-14; judging Jan 5 – Feb 3, 2027) require a working installation link and setup instructions. Standard Forge external sharing (`developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app`) requires a `production` deploy and sharing enabled in the Developer Console, which conflicts with the owner's hard no-production boundary during development. Distribution remains an explicit owner decision; [`docs/forum-question-draft.md`](forum-question-draft.md) captures the five organizer questions (non-prod route, main + optional Bitbucket link, org-admin Teamwork Graph consent, MCP admin toggle, Bitbucket Tests [Beta]). Core onboarding and the read-only example workspace run on the main app alone, with Confluence, Graph, MCP, and Bitbucket documented separately from install prerequisites. | [Codegeist 2026 rules](https://codegeist2026.devpost.com/rules), [Forum draft](forum-question-draft.md) |
| D-016 | Local `pytest` Discovery & Weakened-Assertion Check (`demo-repo/`) | Installed `pytest` in `demo-repo/.venv` (Python 3.13.13) and executed `git apply` + `pytest --junit-xml` across all 5 Payments stages (`before`, `moved`, `direct`, `weakened`, `restored`) plus Inventory and Scheduling (**21 local pytest executions**). Confirmed both discovery loss (`moved`: 1 test selected, original PASS) and weakened assertion (`weakened`: all 4 tests selected & green, original PASS), matched verbatim to `packages/demo-data/recorded-runs/billing-retry-runs.json`. | `demo-repo/SCENARIOS.md` |
| D-018 | Out-of-order replay, read-only workspace, blind challenge & effectiveness boundaries | Added out-of-order replay guards (stale older passes and inconclusive/direct runs never clear `protection_lost`), pre-cache Teamwork Graph viewer filtering (`canAccessProject`), browser-local Read-Only Example Workspace (0 bridge/SQL/LLM/Realtime calls), observable-evidence-only Blind Challenge classifier (relabeling-invariant), and non-exclusive Protection Effectiveness view inside Defense Map (O(1) batched queries, strict `Observed` provenance, `n < 5` suppression). | [`docs/architecture.md`](architecture.md), [`docs/evidence-appendix.md`](evidence-appendix.md) |

## Audit decisions for the local revision

- **Identity and scope.** Use the authenticated resolver or action context, resolve the stored object and check current product access. A project parameter alone grants no access. Site administration requires Jira's `ADMINISTER` permission. Material callback approval and rule changes require project administration. The console also requires `DEVELOPMENT`. See [Forge context security](https://developer.atlassian.com/platform/forge/app-context-security/), [Rovo actions](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) and [Jira permissions](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-permissions/).
- **Sharing.** Admins review material lessons before sending. Replies reach the source only on explicit share-back. Names and credentials must be removed during review. Automated checks block common identifier and credential formats but cannot recognize every name in ordinary prose. No raw source excerpts belong in shared fields. Site aggregates omit demo and minor records and suppress groups below the configured threshold, with a floor of five.
- **Retention.** Transient tasks can receive bounded input for one run. SQL stores citation locations and fingerprints, model-independent labels, approved summaries and scores. The viewer must still be able to retrieve matching source text. Old unverifiable evidence needs a fresh assessment. No migration rewrites prior records.
- **Evidence.** A rule comparison must use the same reference model and an active revision. Unavailable scores remain incomplete. Recorded examples are labeled. Normal-build discovery, direct runs and local attestations are separate forms of evidence.
- **Bitbucket.** The settings function is separate from the read-only card. Rotating the destination requires re-entering the shared secret. Card results are repository-scoped counts. Pipeline delivery and the report API still need a connected workspace check.

## Main app scopes

### Jira
- `read:jira-work` — Read issues, comments, components, fix versions, search via JQL, read-time permission checks
- `write:jira-work` — Create missing-test / repair / callback work items (`asUser()`), link issues, post generic notice comments (`asApp()`), post accepted contrast-pair comments (`asUser()`)
- `read:jira-user` — Read user display info / verify viewer membership in project
- `manage:jira-project` — Create Jira components (`createJiraComponentForArea` when user has permission) and demo projects
- `manage:jira-configuration` — Create Jira projects in demo loader (removable if fallback-only demo mode is selected before freeze)

### Confluence
- `read:page:confluence` — Read Confluence pages (v2) for exposure checks, citation checks, and viewer permission checks
- `write:page:confluence` — Create monthly Callback drafts, design checklist drafts, and demo pages
- `read:comment:confluence` — Read Confluence inline/footer comments and inline resolution status via REST
- `read:space:confluence` — Read spaces linked to projects
- `write:confluence-space` — Create demo Confluence space (removable if fallback-only demo mode is selected before freeze)
- `search:confluence` — Bounded CQL search for exposure checks

### Teamwork Graph (requires org admin install)
- `read:graph:issue:jira`
- `read:graph:team:atlassian`
- `read:graph:user:atlassian`
- `read:graph:space:confluence`
- `read:graph:pull-request:external`
- `read:graph:deployment:external`
- `read:graph:build:external`
- `read:graph:repository:external`

### Storage
- `storage:app` — Forge SQL (`@forge/sql`) and Forge KVS / secret storage (`@forge/kvs`)

## Frozen Scope List (Bitbucket Companion App)
- `read:repository:bitbucket` — Repository push/build events, commit/diff hunks, review-instruction files
- `read:pullrequest:bitbucket` — PR comment, reviewer-status, merge, and changed-file lookups
- `read:pipeline:bitbucket` — Pipeline runs, steps, test-report API, deployment events
- `write:pipeline:bitbucket` — Trigger `close-call-replay` custom pipeline via Pipelines API
- `storage:app` — Companion config and bridge secret in Forge secret storage
