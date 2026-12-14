# Close Call UI Specification (`docs/ui/README.md`)

All Close Call UI surfaces follow Atlassian Design System standards: native UI Kit (`@forge/react`) for panels, forms, inboxes, settings, gadgets, and macros; Custom UI (React + Vite + `@atlaskit/tokens` + `d3-scale` only) for the Jira project page.

## Surface Inventory

| Surface | Forge Module | Module Key | Technology | Resource Path | Resolvers Used |
|---|---|---|---|---|---|
| Close-call card & panel | `jira:issuePanel` | `cc-issue-panel` | UI Kit (`@forge/react`) | `apps/main/src/frontend/issue-panel.tsx` | `getIssueCloseCalls`, `confirmCloseCall`, `dismissSuggestion`, `reportCloseCall`, `inferArea`, `createJiraComponentForArea`, `getSettings`, `getPrivacyInspection` |
| Work item context glance | `jira:issueContext` | `cc-issue-context` | UI Kit (`@forge/react`) | `apps/main/src/frontend/issue-context.tsx` | `getIssueCloseCalls` |
| Project page: Read-Only Example Workspace, Defense Map, Protection Effectiveness, Pattern Timeline, Holes, Counterexample & Blind Challenge Playground, Callbacks, Dependencies & Drift, Privacy & Readiness | `jira:projectPage` | `cc-project-page` | Custom UI (React + `@atlaskit/tokens` + `d3-scale`) | `apps/main/static/map-ui/build` | `getDefenseMap`, `getProtectionEffectiveness`, `getCell`, `getExcludePersonView`, `getPatternTimeline`, `getHole`, `investigateProtectionLoss`, `createRepairWorkItem`, `recordOwnerConfirmation`, `confirmDrill`, `runSampleExercise`, `runCounterexampleSearch`, `getRecordedRuns`, `getCallbackInbox`, `getCallbackDrafts`, `getPendingContrastPairs`, `approveCallback`, `withdrawCallback`, `startExposureCheck`, `getExposureCheck`, `confirmExposureCheck`, `reassessFix`, `respondToCallback`, `proposeContrastPair`, `approveContrastPair`, `acceptContrastPair`, `disputeContrastPair`, `getDependencyIntelligence`, `getCrossTeamVerificationMatrix`, `recordTeamVerification`, `getDecisionDriftEvents`, `resolveDecisionDrift`, `getReadinessStatus`, `getPrivacyInspection`, `getProjectRealtimeToken` *(zero resolvers called in Read-Only Example Workspace mode)* |
| Settings, Admin, Demo workspace, Guardrails, Rule checks, Try box | `jira:globalPage` | `cc-global-page` | UI Kit (`@forge/react`) | `apps/main/src/frontend/global-page.tsx` | `getAdminAccess`, `getSettings`, `updateSettings`, `getGuardrails`, `editGuardrail`, `approveGuardrail`, `retireGuardrail`, `saveRuleCheckCases`, `startRuleCheck`, `getRuleCheck`, `startBackfill`, `getJob`, `previewClassification`, `getBridgeConfig`, `rotateBridgeSecret`, `getCrossTeamView`, `getLlmUsage`, `getGraphHealth`, `getReadinessStatus`, `loadDemo`, `getDemoStatus`, `resetDemo`, `removeDemo`, `devInvoke` (dev only) |
| Dashboard summary | `jira:dashboardGadget` | `cc-dashboard-gadget` | UI Kit (`@forge/react`) | `apps/main/src/frontend/dashboard-gadget.tsx` | `getGadgetSummary` |
| Confluence macro (map summary & design checklist) | `macro` | `cc-confluence-macro` | UI Kit (`@forge/react`) | `apps/main/src/frontend/confluence-macro.tsx` | `getMacroMap` |
| Confluence content byline | `confluence:contentBylineItem` | `cc-confluence-byline` | UI Kit (`@forge/react`) | `apps/main/src/frontend/confluence-byline.tsx` | `getPageCloseCalls` |
| Bitbucket PR card (M8) | `bitbucket:repoPullRequestCard` | `cc-bb-pr-card` | UI Kit (`@forge/react`) | `apps/bitbucket/src/frontend/pr-card.tsx` | `getPrCardData` |
| Bitbucket bridge settings (M8) | `bitbucket:workspaceSettingsMenuPage` | `cc-bb-settings` | UI Kit (`@forge/react`) | `apps/bitbucket/src/frontend/settings.tsx` | `getBridgeSettings`, `saveBridgeSettings` |

## Key Custom UI Modes & Accessibility Guarantees

- **3-choice onboarding & Read-Only Example Workspace (`OnboardingAndPrivacyView.tsx`, `sampleWorkspace.ts`, `App.tsx`):** First-time visitors choose **Try a challenge** (~60s), **Explore a complete example** (~2–3m read-only), or **Connect your organization**. Example mode separates sample fixtures strictly at the data boundary (zero `bridge.invoke` or `bridge.realtime` calls), renders a persistent **Read-Only Example Workspace** banner with an **Exit example workspace** button, and replaces unavailable write actions with concise live-prerequisite explanations.
- **Protection Effectiveness inside Defense Map (`ProtectionEffectivenessView.tsx`):** Toolbar view toggle alongside SVG Map and Accessible Table showing non-exclusive measures with explicit units/denominators, recurring human-dependent patterns (with `n < 5` suppression), unresolved gap age, and direct links to inspect/verify/repair/revalidate.
- **Counterexample Discovery & Blind Challenge Mode (`CounterexamplePlayground.tsx`, `BlindChallengePanel.tsx`):** Browser-local bounded BFS across Payments, Inventory, and Scheduling plus a sealed-change Blind Challenge mode whose deterministic classifier reads strictly observable signals (verified by fixture-relabeling invariance tests).
- **Design System, Responsive & Accessibility Rules (`styles.css`, `scripts/check-ui-tokens.mjs`):**
  - Strictly ADS CSS custom properties (`--ds-*`) with `color-scheme: light dark`; zero hard-coded hex colors, gradients, emoji, or external CDNs (enforced in CI by `scripts/check-ui-tokens.mjs`).
  - Responsive layout tested down to narrow panes (`<= 540px` media rules, wrapping tabs, `ScrollTable` containers, single-column claim grids).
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
