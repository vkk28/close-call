# Close Call: Platform Checks & Architectural Decisions

Every verified Forge platform fact, scope choice, and architectural tradeoff is logged here with date and reference.

## 2026-12-14 — Initial Platform Verification (M0)

| # | Topic | Verified Fact / Decision | Reference |
|---|---|---|---|
| D-001 | Runtime | `nodejs22.x` is supported for modern Forge apps with Rovo modules (`app.runtime.name: nodejs22.x`, `memoryMB: 512`). | Atlassian Forge Manifest Reference (`app.runtime`) |
| D-002 | App Compatibility | Multi-app compatibility uses `app.compatibility.jira.required: true` and `app.compatibility.confluence.required: false`, sharing one installation and one Forge SQL database. Bitbucket uses a separate companion app (`apps/bitbucket`). | Atlassian Forge App Compatibility docs |
| D-003 | `app.rovo` Metadata | Required for `rovo:mcp` and `rovo:skill` from Jan 5, 2027. Chosen values: `tag: closecal` (8/8 chars), `description` (70/100 chars), `keywords` combined length 34/50 chars (`close-call`, `defenses`, `safety`, `guardrails`). All action keys and skill key (`check-close-calls-before-change`, 31 chars) are <= 55 chars. | Atlassian Changelog (`app.rovo`) & `rovo:skill` docs |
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
| D-015 | Manifest compatibility | The installed `@forge/manifest@13.10.0` rejects the `rovo` property under `app` in a temporary candidate. The registered manifest omits that field. Forge lint warns to supply it by 5 January 2027. The values in D-003 are proposals. | [Manifest validation](../scripts/validate-manifests.mjs) |
| D-016 | Local `pytest` Discovery Check (`demo-repo/`) | Installed `pytest` in `demo-repo/.venv` (Python 3.13.13) and executed `git apply` on `.closecall/challenges/01DEMO_CHALLENGE_RETRY0001/{original,overcorrection}.patch` + `pytest --junit-xml` across all 4 stages (`before`, `moved`, `direct`, `restored`). Confirmed pytest default discovery skips `tests/operations_check.py`: `before 4 FAIL FAIL PASS`, `moved 1 PASS FAIL PASS`, `direct 3 FAIL FAIL PASS`, `restored 4 FAIL FAIL PASS`. Real JUnit outputs saved to `packages/demo-data/recorded-runs/billing-retry-runs.json`. | `demo-repo/SCENARIOS.md` |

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
