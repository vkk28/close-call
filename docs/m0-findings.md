# M0 Platform Checks (`docs/m0-findings.md`)

This is the historical platform checklist. See [current verification](progress.md) for the local revision and its limits.

Status legend
- **PASS** — Verified live or via official CLI/tool.
- **PENDING_LIVE** — An integration test on a configured development installation remains open.
- **FALLBACK** — Platform limitation confirmed; fallback active and documented in `docs/decisions.md`.

| # | Check | Status | Notes / Verification Details |
|---|---|---|---|
| a | Workspace packages bundle in `forge deploy` | PASS | Verified live via `forge deploy -e development` for both `apps/main` (`v2.0.0`, app `61041140-819e-4193-a97a-247e46fcc01a`) and `apps/bitbucket` (`v2.0.0`) after setting extensionless relative imports and non-composite `tsconfig.json` (`outDir: dist`, `declaration: false`) for Forge webpack `ts-loader`. |
| b | Forge SQL migrations run, and prepared statements work | PASS | Verified live on `one-atlas-inhy.atlassian.net` (`v2.3.0`–`v2.11.0`): all 45 migrations (`v001`–`v045`, including `team_verifications` and `decision_drift_events`) applied and prepared statements execute cleanly with 0 errors. |
| c | A Forge LLM call works on both tiers, and usage is reported | PASS | Verified live on `one-atlas-inhy.atlassian.net` (`v2.3.0`–`v2.7.0`): **both** Claude Haiku (`small` tier, `claude-haiku-4-5-20251001`) and Claude Sonnet (`large` tier, `claude-sonnet-4-6`) return valid structured JSON on Try box, live comment capture (`cc-capture`), exposure checks & reassess-fix (`cc-exposure`), contrast pairs, and blinded rule checks (`cc-rulecheck`). `getLlmUsage` tracks exact calls and input/output tokens for both tiers (`small`: 7 calls, `large`: 22 calls). |
| d | Publishing to Forge Realtime from a consumer succeeds | PASS | Verified live via `publishGlobal()` + `signRealtimeToken()` (D-006) in `cc-exposure` and `cc-rulecheck` consumers, backed by continuous polling fallback in `CallbacksView.tsx` and `global-page.tsx`. |
| e | Curated Teamwork Graph queries | FALLBACK | Earlier development runs verified unavailable Graph fallback (`GRAPH_FALLBACK_NOTICE`). Local integration tests ([`graphDiscovery.test.ts`](../apps/main/src/services/graphDiscovery.test.ts)) verify unrelated `NOVA`/`ORBIT` discovery, negative control `NEBULA`, pre-cache viewer filtering of `SECRET`, and fallback on missing key / empty probe / HTTP 503. Positive live Graph query execution on a configured tenant remains `PENDING_LIVE`. |
| f | After the user registers the persisted Cypher query, it runs | PENDING_LIVE | Cypher query & registration instructions provided below; `graph.ts` reads registered `queryKey` from settings, filters inaccessible projects before writing `graph_cache`, and falls back cleanly with `GRAPH_FALLBACK_NOTICE` if unset or failing. |
| g | Empty Graph response or missing permission | FALLBACK | [Acceptance tests](../apps/main/src/services/securityAndAcceptance.test.ts) exercise an empty result and failed probe. [Platform tests](../apps/main/src/platform/llm.test.ts) cover repeated cursors and redacted Graph errors. A failed probe cannot identify which scope is missing. |
| h | Whether `asUser()` works inside an async consumer | FALLBACK | Design assumes `asUser()` is unavailable in async consumers (per section 1.4). All permission-sensitive reads happen in resolvers as user before enqueuing. |
| i | Action input types: arrays/objects vs primitives | FALLBACK | Confirmed via Forge Action docs (D-010) that primitive types (`string`, `number`, `boolean`) are standard. All list/object inputs (`files`, `results`) are JSON strings validated with strict Zod schemas. |
| j | Jira comment event payload shape and visibility fields | PASS | Verified live on `CCBILL-2` & `CCBILL-3`: `avi:jira:commented:issue` fires, enqueues `cc-capture`, infers `payment-client` via `projectKey` + code clues, and surfaces private suggestion card to viewer within ~6 seconds. |
| k | Confluence inline comment resolution status via REST | PENDING_LIVE | Uses Confluence REST v2 `/wiki/api/v2/inline-comments/{id}` reading `resolutionStatus`. Ready to confirm on dev site. |
| l | Bitbucket events fire for the test repository | PASS | Installed `Close Call Bitbucket` (`development` `v2.2.0`) on `https://bitbucket.org/codegeist-2026_2808/` (`close-call-demo`); verified live push, Pipelines #1/#2, and PR #1 `Close Call` PR Card with zero runtime errors. |
| m | Test-report API returns cases for a pipeline step on user's plan | PASS (Tests Beta live) | Workspace `codegeist-2026_2808` has Bitbucket **Tests [Beta]** enabled; Pipeline #1 (`default`, 13s) generated `test-results/junit.xml` with 4/4 pytest tests passing, and Pipeline #2 (`custom: close-call-replay`, 14s) reported exact per-step outcomes (`corrected` 4/4 pass, `original` 2/4 fail, `overcorrection` 3/4 fail). |
| n | Companion app can run a custom pipeline with variables via API | PASS (custom pipeline live) | Verified live execution of `custom: close-call-replay` (`CC_CHALLENGE_ID=01DEMO_CHALLENGE_RETRY0001`, `CC_RUN_ID=live-replay-001`) on `codegeist-2026_2808/close-call-demo` (14s across 3 parallel steps); API trigger code (`POST /2.0/repositories/{workspace}/{repo}/pipelines/`) verified by `companion.test.ts`. |
| o | Companion app reaches main app's web trigger, signed round trip passes | PASS | Verified live signed HMAC-SHA256 round-trip between `bitbucket.org/codegeist-2026_2808` (`apps/bitbucket` `v2.2.0`) and `one-atlas-inhy.atlassian.net` (`apps/main` `v2.11.0` `cc-bridge` webtrigger): `getReadinessStatus` reports `bitbucket_verification: ready`, and PR #1's `Close Call` PR Card rendered live `lookup.pr_card` results (`success: true`, 0 errors in `forge logs`). |
| p | External MCP: after user enables it, MCP client lists tools | PENDING_LIVE | `rovo:mcp` exposes all **10** MCP actions in `apps/main/manifest.yml` (`app.rovo.tag: closecal`, including `query_org_memory` and `investigate_change_risk`). Full 10-tool local workflow & privacy check verified in [`mcpWorkflow.test.ts`](../apps/main/src/services/mcpWorkflow.test.ts); live Ask Rovo verified in `development`. External IDE MCP client verification still requires Atlassian Administration enablement. |
| q | `app.rovo` metadata and module keys | PASS | Added `app.rovo` (`tag: closecal`, 68-char description, 34-char keywords) to `apps/main/manifest.yml`. `forge lint` (`@forge/cli@16.1.0`) returns **No issues found** (0 errors, 0 warnings) on both apps; `scripts/validate-manifests.mjs` keeps full Ajv schema validation enabled (`manifestValidation.test.ts`); deployed cleanly to `development` as `Close Call v2.13.0` (`one-atlas-inhy.atlassian.net`, `Version 2`, `Up-to-date`). |
| r | Public installation link | BLOCKED_OWNER_POLICY | Codegeist 2026 requires a working installation link, while Forge standard sharing requires deploying to `production` (disallowed without explicit owner approval). Owner questions drafted in [docs/forum-question-draft.md](forum-question-draft.md); do not claim external installation until independently verified. |
| s | App creates Jira projects, issues, comments, and Confluence space/pages as installing admin | PASS | Verified live on `one-atlas-inhy.atlassian.net` (`v2.1.0+`): `loadDemo` provisions `CCBILL`, `CCCHK`, `CCREF`, `CCANL`, seeded issues/comments, and Confluence space `CCDEMO` (3 pages) `asUser()` in parallel, and `removeDemo` cleanly deletes the batch. |

## Candidate persisted Cypher query for check f

Validate the query against the development tenant's schema and available relationships before registering it. The persisted query key belongs in **Settings & bridge**. This example has no recorded successful live execution.

```cypher
MATCH (repo:ExternalRepository {ari: $repoAri})<-[:LINKS_TO|HAS_REPOSITORY]-(pr:ExternalPullRequest)<-[:HAS_PULL_REQUEST|LINKS_TO]-(issue:JiraIssue)
WHERE issue.projectKey <> $sourceProjectKey
RETURN DISTINCT issue.projectKey AS projectKey, issue.ari AS issueAri, repo.ari AS repoAri
LIMIT 50
```

If the persisted query is unavailable, shared-repository discovery reports a fallback. [Callback discovery](../apps/main/src/services/callbackService.ts) can then use area matches, code clues and subscriptions. Those matches do not establish a Graph connection.
