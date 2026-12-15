# Close Call Architecture & Data Boundaries

Close Call separates untrusted text processing, viewer-scoped permission checks, structured Forge SQL persistence, and repository test execution across strict boundaries.

## End-to-end flow

```mermaid
flowchart LR
  subgraph ZeroWrite["Read-Only Example Workspace (Browser Local)"]
    SampleUI["Custom UI Sample Fixtures - 0 SQL writes, 0 LLM calls, 0 bridge calls"]
  end

  subgraph JiraConfluence["Jira and Confluence (Main Forge App - apps/main)"]
    Capture["1. Jira or Confluence Comment (Stage 1 rules + transient LLM)"]
    Confirm["2. Private Catcher Review (Human confirms structured lesson)"]
    Map["3. Defense Map and Protection Effectiveness (Viewer-filtered Forge SQL v001-v045)"]
    Confluence["4. Confluence Exception Check (Live asUser read + SHA-256 citation + Drift)"]
    Graph["Teamwork Graph or Fallback (Viewer filter BEFORE graph_cache and on read)"]
    RovoMCP["Rovo Agent + 10 MCP Tools (query_org_memory, investigate_change_risk)"]
  end

  subgraph Bitbucket["Bitbucket Companion (apps/bitbucket) and Team CI"]
    Pipeline["5. Team Bitbucket Pipelines (3-way replay: original, overcorrection, corrected)"]
    Collector["6. Companion Collector and Daily Recovery (onBuildStatus + onDailyScheduled)"]
  end

  Capture -->|"Structured label only (raw text discarded)"| Confirm
  Confirm -->|"Confirmed close call and challenge"| Map
  Map <-->|"De-identified callback and approved contrast pair"| Confluence
  Map -.->|"Shared repo discovery or explicit fallback"| Graph
  Map <-->|"Read-time viewer auth"| RovoMCP
  Map -->|"Signed HMAC-SHA256 (CC_CHALLENGE_ID + CC_RUN_ID)"| Pipeline
  Pipeline -->|"JUnit API + CLOSE_CALL_JUNIT_SUMMARY fallback"| Collector
  Collector -->|"Signed HMAC report.replay_result (no source code)"| Map
  Map -->|"Forge Realtime token + Jira refresh + human repair issue"| Confirm
```

## Permission and data boundaries

| Boundary | Enforcement mechanism | What crosses the boundary | What NEVER crosses or persists |
| --- | --- | --- | --- |
| **Read-Only Example Workspace** | Static browser-local fixtures (`sampleWorkspace.ts`) bypass `bridge.invoke` and `bridge.realtime`; pending live requests and active Realtime subscriptions are cancelled on entry | Rendered UI state in browser memory only | Zero Forge SQL writes, zero LLM calls, zero project provisioning, zero live Jira/Confluence/Bitbucket requests |
| **Jira / Confluence capture & exposure checks** | `viewerAccess.ts` checks current viewer permissions via `asUser()` on every read; SHA-256 quote digests verified against live accessible source; public installs default to rules-only inside Atlassian (external Gemini requires explicit `CLOSE_CALL_ENABLE_GEMINI=true` opt-in + positive cap; internal JSM comments always stay local) | Structured fault vectors, areas, defense layers, locator fingerprints, approved summaries, and counts | Raw comment bodies, source code, diffs, LLM prompts/transcripts, private receiver citations, or unapproved external AI egress |
| **Cross-team callbacks & verification matrix** | Admin approval for outgoing lessons; Adapt saves drafts privately (`shareBack: false`) until explicit receiver approval of de-identified contrast pairs & optional Adapt note; `sharedApproved` gates team matrix outcomes | De-identified behavioral inputs/outputs (`A, A, B` -> `A, B`) and approved pass/fail verdicts | Private receiver pages, unapproved Adapt notes, unapproved outcomes, commit SHAs outside viewer-accessible projects, or groups with `n < 5` (suppressed) |
| **Teamwork Graph discovery** | Viewer project browse permission (`canAccessProject`) applied **before** writing `graph_cache` and re-applied on cache read; explicit `GRAPH_FALLBACK_NOTICE` on error/empty/unconfigured | Permitted shared repository ARIs and accessible project keys | Inaccessible project keys, unpermitted issue metadata, or silent unlabelled fallbacks |
| **Bitbucket HMAC bridge** | Web trigger `cc-bridge` validates HMAC-SHA256 signature, timestamp window, and single-use nonce (`>= 8` chars); shared secret stored only in Forge secret storage (`kvs.setSecret()`) | `CC_CHALLENGE_ID`, `CC_RUN_ID`, commit SHA, step statuses, selected test names, and JUnit pass/fail counts | Repository source code, patch contents, credentials, or arbitrary executable scripts |
| **Evidence provenance & safety** | Pure core rules (`packages/core`) separate historical milestones (`Patched`, `Demonstrated`, `Observed`) from current protection state (`protected`, `protection_lost`, `needs_recheck`, `inconclusive`, `unverified`) | Verifiable CI replay results, human-confirmed local fire-drill receipts (`attested`), and distinct `Observed` catches (`test_failure` / `reviewer_citation`) | Replays never grant `Observed` credit; inconclusive/direct/stale-order runs never clear `protection_lost`; zero per-person blame scores |

## Forge platform modules

| App & surface | Modules & runtime primitives | Source |
| --- | --- | --- |
| **Main app (`apps/main`)** | `jira:issuePanel`, `jira:issueContext`, `jira:projectPage` (Custom UI), `jira:globalPage` (UI Kit Admin + dev-only console), `jira:dashboardGadget`, Confluence `macro`, `confluence:contentBylineItem`, 5 product/lifecycle triggers, 7 async queue consumers (`timeoutSeconds: 900`), 2 scheduled triggers, signed `webtrigger` (`cc-bridge`), `sql` (45 forward-only migrations `v001`–`v045`), rules-only default detection inside Atlassian (with optional explicitly opted-in Google Gemini API backend egress, per-request atomic daily caps, and explicit model allowlist), `app.rovo` (`tag: closecal`), `rovo:agent`, `rovo:skill`, `rovo:mcp`, 13 `action` handlers | [`apps/main/manifest.yml`](../apps/main/manifest.yml) |
| **Bitbucket companion (`apps/bitbucket`)** | `bitbucket:repoPullRequestCard`, `bitbucket:workspaceSettingsMenuPage`, PR/push/build/deployment triggers, daily `scheduledTrigger` recovery polling, Forge secret storage (`kvs.setSecret()`) | [`apps/bitbucket/manifest.yml`](../apps/bitbucket/manifest.yml) |
| **Cold-install recovery** | `ensureMigrated` tracks completion per installation (`installContext` / `cloudId`), coalesces overlapping initial requests in-process so callers never query incomplete tables, and retries idempotently via `migrationRunner` + `INSERT IGNORE` defaults if `onLifecycle` hits Forge's 25s trigger limit | [`apps/main/src/platform/migrations.ts`](../apps/main/src/platform/migrations.ts) |

## MCP tool inventory

This table is the single canonical inventory of the **10 tools** declared under `modules.rovo:mcp` in [`apps/main/manifest.yml`](../apps/main/manifest.yml) (validated automatically by `npm run validate:docs`). Atlassian hosts per-app Forge MCP endpoints at `https://mcp.atlassian.com/forge/<appId>`, giving Close Call's endpoint:

```text
https://mcp.atlassian.com/forge/79165b94-d768-4b93-a345-209635eb3943
```

<!-- mcp-inventory:start -->
| Tool key | Action verb | Mode | Purpose |
| --- | --- | --- | --- |
| `query_org_memory` | `GET` | Read-only | Retrieves confirmed lessons, behavioral constraints, smallest counterexample, accepted exceptions, guardrails, and protection status (`protection_lost` prioritized) for a file, area, repo, or project. |
| `investigate_change_risk` | `GET` | Read-only | Multi-step risk check combining visible open work, near misses, protection status, Confluence decision drift, and proposed-change checks against approved exceptions. |
| `get_close_calls` | `GET` | Read-only | Lists viewer-accessible confirmed non-minor close calls by area, repository, or file path / code clues. |
| `get_defense_map` | `GET` | Read-only | Returns compact Defense Map counts, fault-vector lanes, protection-lost counts, and notices for a project or area. |
| `get_protection_status` | `GET` | Read-only | Lists safeguards currently reporting `protection_lost`, `needs_recheck`, or `inconclusive` with reasons. |
| `get_agent_guardrails` | `GET` | Read-only | Returns team-approved review rules (guardrails) labeled as data for a repository, area, or file. |
| `preflight_audit_diff` | `GET` | Read-only | Matches changed files and a transient diff excerpt (`<= 24 KB`, never stored) against visible close calls, holes, callbacks, and guardrails. |
| `report_close_call` | `CREATE` | **Write** (pending only) | Creates a pending close-call suggestion linked to a Jira work item for human confirmation; never auto-confirms records. |
| `start_fire_drill` | `CREATE` | **Write** (stateful token) | Issues a short-lived, single-use token bound to user, repository, base revision, and active challenge revision. |
| `complete_fire_drill` | `UPDATE` | **Write** (attested receipt) | Submits per-version local fire-drill results against a single-use token, recording an `Attested` receipt pending human confirmation (never `CI-confirmed` or `Observed`). |
<!-- mcp-inventory:end -->

Three additional read-only actions (`get_exposure_check`, `list_callbacks`, `explain_hole`) are declared under `rovo:agent` for Ask Rovo and are not part of the 10-tool `rovo:mcp` module. On `development` installations, Atlassian's Forge MCP gateway (`integrations-service`) exposes each tool name with a `_development` suffix (for example, `query_org_memory_development` and `investigate_change_risk_development`).

## Bitbucket replay pipeline, test-identity collection & challenge binding

1. **Watched-branch setup:** A Bitbucket workspace admin configures the `cc-bridge` web trigger URL, rotated HMAC shared secret, watched branch (`mainBranch`, default `main`), and replay trigger checkbox (`replayEnabled`) in **Workspace settings → Close Call bridge** ([`apps/bitbucket/src/frontend/settings.tsx`](../apps/bitbucket/src/frontend/settings.tsx)). Both `onPush` and `onBuildStatus` evaluate only commits on that configured branch.
2. **Repository binding & matching active challenge ID:** A challenge is bound to a repository (`scope.repoRef` in `<workspace>/<repo_slug>` format) and its intended test identifiers are registered in `safeguards` via the team-gated `proposeChallenge` resolver ([`apps/main/src/services/drillService.ts`](../apps/main/src/services/drillService.ts)). There is not yet a standalone production UI form for creating custom-repo challenges; in `development`, challenges are bound via **Apps → Close Call → Developer console** (or seeded/approved challenges). The repository's committed patch directory `.closecall/challenges/<challengeId>/` must match the active challenge ULID so `lookup.relevance` triggers `close-call-replay` with matching `CC_CHALLENGE_ID` and `CC_RUN_ID`.
3. **Test-identity collection (`CLOSE_CALL_JUNIT_SUMMARY` fallback):** On completed builds, `apps/bitbucket` resolves the real pipeline UUID (falling back to recent pipelines by build number or commit SHA when Bitbucket's `build-status` event supplies a non-UUID build key) and queries Bitbucket's Pipelines Test Reports API (`GET .../steps/{stepUuid}/test_reports/test_cases`). Because live Cloud verification confirmed that Bitbucket's `test_cases` endpoint intentionally omits **passed** test cases, whenever no passed cases appear in the API response, `apps/bitbucket` reads the step log via its existing `read:pipeline:bitbucket` scope and parses the compact, source-free `CLOSE_CALL_JUNIT_SUMMARY={"testsSelected":[...],"failedTests":[...],"patchDidNotApply":false}` line generated from `test-results/junit.xml` ([`apps/bitbucket/src/bitbucketApi.ts`](../apps/bitbucket/src/bitbucketApi.ts)).
4. **Recovery & out-of-order safety:** Daily scheduled polling (`onDailyScheduled` → `lookup.pending_replays`) recovers missed webhook deliveries; `report.test_report` deduplicates by `pipeline_uuid`; and stale/older/inconclusive/direct replays never clear an active `protection_lost` state. See [`snippets/README.md`](../snippets/README.md) for the exact YAML snippet and setup steps.
