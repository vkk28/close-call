# Close Call UI Specification (`docs/ui/README.md`)

All Close Call UI surfaces follow Atlassian Design System standards: native UI Kit (`@forge/react`) for panels, forms, inboxes, settings, gadgets, and macros; Custom UI (React + Vite + `@atlaskit/tokens` + `d3-scale` only) for the Jira project page.

## Surface Inventory

| Surface | Forge Module | Module Key | Technology | Resource Path | Resolvers Used |
|---|---|---|---|---|---|
| Close-call card & panel | `jira:issuePanel` | `cc-issue-panel` | UI Kit (`@forge/react`) | `apps/main/src/frontend/issue-panel.tsx` | `getIssueCloseCalls`, `confirmCloseCall`, `dismissSuggestion`, `reportCloseCall`, `inferArea`, `createJiraComponentForArea`, `getSettings`, `getPrivacyInspection` |
| Work item context glance | `jira:issueContext` | `cc-issue-context` | UI Kit (`@forge/react`) | `apps/main/src/frontend/issue-context.tsx` | `getIssueCloseCalls` |
| Project page: Read-Only Example Workspace, Defense Map, Protection Effectiveness, Pattern Timeline, Protection Gaps & Exercise, Team Requests, Changes at Risk, Setup & Privacy | `jira:projectPage` | `cc-project-page` | Custom UI (React + `@atlaskit/tokens` + `d3-scale`) | `apps/main/static/map-ui/build` | `getDefenseMap`, `getProtectionEffectiveness`, `getCell`, `getExcludePersonView`, `getPatternTimeline`, `getHole`, `investigateProtectionLoss`, `createRepairWorkItem`, `recordOwnerConfirmation`, `confirmDrill`, `runSampleExercise`, `runCounterexampleSearch`, `getRecordedRuns`, `getCallbackInbox`, `getCallbackDrafts`, `getPendingContrastPairs`, `approveCallback`, `withdrawCallback`, `startExposureCheck`, `getExposureCheck`, `confirmExposureCheck`, `reassessFix`, `respondToCallback`, `proposeContrastPair`, `approveContrastPair`, `acceptContrastPair`, `disputeContrastPair`, `getDependencyIntelligence`, `getCrossTeamVerificationMatrix`, `recordTeamVerification`, `getDecisionDriftEvents`, `reviewDecisionDrift`, `getReadinessStatus`, `getPrivacyInspection`, `getProjectRealtimeToken` *(zero resolvers called in Read-Only Example Workspace mode)* |
| Settings, Admin, Demo workspace, Preview a comment or code change, Guardrails & rule checks, Backfill & cross-team, Settings & bridge | `jira:globalPage` | `cc-global-page` | UI Kit (`@forge/react`) | `apps/main/src/frontend/global-page.tsx` | `getAdminAccess`, `getSettings`, `updateSettings`, `getGuardrails`, `editGuardrail`, `approveGuardrail`, `retireGuardrail`, `saveRuleCheckCases`, `startRuleCheck`, `getRuleCheck`, `startBackfill`, `getJob`, `previewClassification`, `getBridgeConfig`, `rotateBridgeSecret`, `getCrossTeamView`, `getLlmUsage`, `getGraphHealth`, `getReadinessStatus`, `loadDemo`, `getDemoStatus`, `resetDemo`, `removeDemo`, `devInvoke` (dev only) |
| Dashboard summary | `jira:dashboardGadget` | `cc-dashboard-gadget` | UI Kit (`@forge/react`) | `apps/main/src/frontend/dashboard-gadget.tsx` | `getGadgetSummary` |
| Confluence macro (map summary & design checklist) | `macro` | `cc-confluence-macro` | UI Kit (`@forge/react`) | `apps/main/src/frontend/confluence-macro.tsx` | `getMacroMap` |
| Confluence content byline | `confluence:contentBylineItem` | `cc-confluence-byline` | UI Kit (`@forge/react`) | `apps/main/src/frontend/confluence-byline.tsx` | `getPageCloseCalls` |
| Bitbucket PR card (M8) | `bitbucket:repoPullRequestCard` | `cc-bb-pr-card` | UI Kit (`@forge/react`) | `apps/bitbucket/src/frontend/pr-card.tsx` | `getPrCardData` |
| Bitbucket bridge settings (M8) | `bitbucket:workspaceSettingsMenuPage` | `cc-bb-settings` | UI Kit (`@forge/react`) | `apps/bitbucket/src/frontend/settings.tsx` | `getBridgeSettings`, `saveBridgeSettings` |

## Key Custom UI Modes & Accessibility Guarantees

- **Start screen & Read-Only Example Workspace (`OnboardingAndPrivacyView.tsx`, `sampleWorkspace.ts`, `App.tsx`):** Empty projects open directly on a focused start screen (**Explore a complete example** primary, **Try a challenge**, **Check project setup**), hiding zero-value metrics and unused controls until data applies. Example mode separates sample fixtures strictly at the data boundary (zero `bridge.invoke`, `router.open`, or `bridge.realtime` calls), renders a sticky **Read-only example** bar (`Practice here without changing your project.` + **Exit example**), binds every investigation/practice domain strictly to the selected case ID, and derives Defense Map and Protection Effectiveness counts from one shared 6-case fixture.
- **Decision-first Compare runs (`ProtectionLossInvestigationView.tsx`, `HoleDetailView.tsx`):** Leads with **Earlier build** vs **At the selected build**, `$60` ledger contrast (`A + B` vs `A + A`), dated **After repair** restoration (never granting `Observed`), direct **Why one charge per order breaks Refunds** link, single contextual next action, and expandable `<details>` for check diffs and unified run history. Routes live CI-only holes directly through `investigateProtectionLoss` with honest `Ordinary build unknown` when no independent `test_report_checks` record exists.
- **Protection Effectiveness inside Defense Map (`ProtectionEffectivenessView.tsx`):** Leads with **“Which fixes still need proof?”** alongside **Map** (with narrow-viewport vertical compact list by risk) and synchronized **Table view**, showing non-exclusive measures with explicit units/denominators, recurring human-dependent patterns (`n < 5` suppression), unresolved gap age, and direct links to inspect/verify/repair/revalidate.
- **Counterexample Discovery & Blind Challenge Mode (`CounterexamplePlayground.tsx`, `BlindChallengePanel.tsx`):** Direct-entry exercises across Payments, Inventory, and Scheduling (`demo-repo/domains/` paths verified) plus a strict `Predict → Diagnose → Reveal → Next case` Blind Challenge mode (`"Your guess stays in this tab."`) whose deterministic classifier reads strictly observable signals (verified by fixture-relabeling invariance tests).
- **Design System, Responsive & Accessibility Rules (`styles.css`, `scripts/check-ui-tokens.mjs`):**
  - Strictly ADS CSS custom properties (`--ds-*`) with `color-scheme: light dark`; zero hard-coded hex colors, gradients, emoji, or external CDNs (enforced in CI by `scripts/check-ui-tokens.mjs`).
  - Responsive layout tested at `320`, `390`, `540`, `832`, and `1080 × 700` CSS px in light and dark themes (`>= 32px` control targets, vertical compact map list on narrow panes, `padding-bottom: 72px` Rovo clearance, `ScrollTable` containers only where 2D grids genuinely require them).
  - Full keyboard accessibility (`:focus-visible` outlines on tabs, buttons, selects, inputs, textareas, range scrubbers, and SVG cells; `aria-label` / `role="status"` / `role="alert"` regions; `@media (prefers-reduced-motion: reduce)` disabling transitions).

## Local Development with `forge tunnel`

1. Build the Custom UI bundle:
   ```sh
   npm run build --workspace=@close-call/map-ui
   ```
2. For an existing development installation, start the Forge tunnel from `apps/main` with an authenticated CLI (preserving both registered app IDs):
   ```sh
   cd apps/main && forge tunnel
   ```
3. Run `npm run check` at the repo root to verify TypeScript, ESLint, the hard-coded colour/token guard (`scripts/check-ui-tokens.mjs`), Forge manifest validation, and all unit/fixture/UI flow tests.
