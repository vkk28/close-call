# Codegeist 2026 Forum Question Draft (Owner Action Required)

> **Status:** Draft prepared for the project owner to post on the Atlassian Developer Community under tag **`codegeist-2026`**. Do not claim external installation or organizer approval until an official reply is received and logged in [`docs/decisions.md`](decisions.md) and [`docs/m0-findings.md`](m0-findings.md).

---

**Subject:** Codegeist 2026 judging setup: distribution links, main + optional Bitbucket companion app, org-admin Teamwork Graph consent, and Bitbucket Tests [Beta]

**Body:**

Hi Atlassian team,

We are preparing **Close Call** for Codegeist 2026 (*Apps for Software Teams*). Because Forge cannot combine site-scoped Jira/Confluence modules with workspace-scoped Bitbucket modules in one manifest, Close Call uses a **main Jira/Confluence app** (`apps/main`, Jira required, Confluence optional) and an **optional Bitbucket companion app** (`apps/bitbucket`) connected via a signed HMAC web trigger.

Could you clarify five judging-environment questions so we can provide clean, compliant installation instructions?

1. **Standard sharing link vs. non-production constraint:** The Codegeist 2026 rules require a working installation link for the judges' environment, and Forge's standard sharing flow requires deploying to `production` and enabling sharing in the Developer Console. Is there any organizer-approved non-production installation route for judging, or is a `production` sharing link strictly required for every submitted entry?
2. **Main app + optional Bitbucket companion link:** May one entry provide a primary installation link for the main Jira/Confluence app alongside a clearly labeled optional second installation link for the Bitbucket companion app (with the core walkthrough and read-only example workspace working fully on the main app alone)?
3. **Organization-admin consent for Teamwork Graph scopes:** Our main app declares read-only `read:graph:<object>:<product>` scopes (`read:graph:issue:jira`, `read:graph:team:atlassian`, `read:graph:user:atlassian`, `read:graph:space:confluence`, `read:graph:pull-request:external`, `read:graph:deployment:external`, `read:graph:build:external`, `read:graph:repository:external`). Do judges install apps with **organization admin** privileges on their judging site? If a judge only holds **site admin** rights, installation is blocked at consent time (runtime fallback cannot resolve missing install permission) — would organizers allow a documented fallback manifest without `read:graph:*` scopes?
4. **Team workspace access & external MCP enablement:** Will judges have permission to enable external MCP access (`rovo:mcp`) in Atlassian Administration and access a disposable Bitbucket workspace if they choose to test optional integrations?
5. **Bitbucket Pipelines & Tests [Beta] availability:** For judges who test the optional Bitbucket companion, does the judging Bitbucket workspace have Pipelines and the **Tests [Beta]** test-report API enabled (Standard/Premium plan), or should our optional Bitbucket instructions assume only standard JUnit artifacts + local `verify-replay.py` reproduction?

Thank you!

---

*Record official answers with date and URL in [`docs/decisions.md`](decisions.md) and [`docs/m0-findings.md`](m0-findings.md) once received.*
