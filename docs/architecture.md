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
    Graph["Teamwork Graph or Fallback (Viewer filter BEFORE graph_cache)"]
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
  Pipeline -->|"JUnit test-report API"| Collector
  Collector -->|"Signed HMAC report.replay_result (no source code)"| Map
  Map -->|"Forge Realtime token + Jira refresh + human repair issue"| Confirm
```

## Permission and data boundaries

| Boundary | Enforcement mechanism | What crosses the boundary | What NEVER crosses or persists |
| --- | --- | --- | --- |
| **Read-Only Example Workspace** | Static browser-local fixtures (`sampleWorkspace.ts`) bypass `bridge.invoke` and `bridge.realtime` | Rendered UI state in browser memory only | Zero Forge SQL writes, zero LLM calls, zero project provisioning, zero live Jira/Confluence/Bitbucket requests |
| **Jira / Confluence capture & exposure checks** | `viewerAccess.ts` checks current viewer permissions via `asUser()` on every read; SHA-256 quote digests verified against live accessible source | Structured fault vectors, areas, defense layers, locator fingerprints, approved summaries, and counts | Raw comment bodies, source code, diffs, LLM prompts/transcripts, or private receiver citations |
| **Cross-team callbacks & verification matrix** | Admin approval for outgoing lessons; explicit receiver approval for de-identified contrast pairs & `sharedApproved` outcomes | De-identified behavioral inputs/outputs (`A, A, B` -> `A, B`) and approved pass/fail verdicts | Private receiver pages, unapproved outcomes, commit SHAs outside viewer-accessible projects, or groups with `n < 5` (suppressed) |
| **Teamwork Graph discovery** | Viewer project browse permission (`canAccessProject`) applied **before** writing `graph_cache`; explicit `GRAPH_FALLBACK_NOTICE` on error/empty/unconfigured | Permitted shared repository ARIs and accessible project keys | Inaccessible project keys, unpermitted issue metadata, or silent unlabelled fallbacks |
| **Bitbucket HMAC bridge** | Web trigger `cc-bridge` validates HMAC-SHA256 signature, timestamp window, and single-use nonce (`>= 8` chars); shared secret stored only in Forge secret storage (`kvs.setSecret()`) | `CC_CHALLENGE_ID`, `CC_RUN_ID`, commit SHA, step statuses, selected test names, and JUnit pass/fail counts | Repository source code, patch contents, credentials, or arbitrary executable scripts |
| **Evidence provenance & safety** | Pure core rules (`packages/core`) separate historical milestones (`Patched`, `Demonstrated`, `Observed`) from current protection state (`protected`, `protection_lost`, `needs_recheck`, `inconclusive`, `unverified`) | Verifiable CI replay results, human-confirmed local fire-drill receipts (`attested`), and distinct `Observed` catches (`test_failure` / `reviewer_citation`) | Replays never grant `Observed` credit; inconclusive/direct/stale-order runs never clear `protection_lost`; zero per-person blame scores |
