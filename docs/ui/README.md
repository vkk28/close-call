# Close Call UI Specification (`docs/ui/README.md`)

All Close Call UI surfaces follow Atlassian Design System standards: native UI Kit (`@forge/react`) for panels, forms, inboxes, settings, gadgets, and macros; Custom UI (React + Vite + `@atlaskit/tokens` + `d3-scale` only) for the project page hosting the SVG Defense Map, Hole/Challenge detail, Counterexample playground, Cross-team Verification Matrix, and Callbacks tab.

## Surface Inventory

| Surface | Forge Module | Module Key | Technology | Resource Path | Resolvers Used |
|---|---|---|---|---|---|
| Close-call card & panel | `jira:issuePanel` | `cc-issue-panel` | UI Kit (`@forge/react`) | `apps/main/src/frontend/issue-panel.tsx` | `getIssueCloseCalls`, `confirmCloseCall`, `dismissSuggestion`, `reportCloseCall`, `inferArea`, `createJiraComponentForArea`, `getSettings` |
| Work item context glance | `jira:issueContext` | `cc-issue-context` | UI Kit (`@forge/react`) | `apps/main/src/frontend/issue-context.tsx` | `getIssueCloseCalls` |
| Defense map, Holes, Sample exercise, Callbacks | `jira:projectPage` | `cc-project-page` | Custom UI (React + `@atlaskit/tokens` + `d3-scale`) | `apps/main/static/map-ui/build` | `getDefenseMap`, `getCell`, `getExcludePersonView`, `getHole`, `recordOwnerConfirmation`, `confirmDrill`, `runSampleExercise`, `getRecordedRuns`, `getCallbackInbox`, `getCallbackDrafts`, `getPendingContrastPairs`, `approveCallback`, `withdrawCallback`, `startExposureCheck`, `getExposureCheck`, `confirmExposureCheck`, `reassessFix`, `respondToCallback`, `proposeContrastPair`, `approveContrastPair`, `acceptContrastPair`, `disputeContrastPair` |
| Settings, Admin, Demo workspace, Guardrails, Rule checks, Try box | `jira:globalPage` | `cc-global-page` | UI Kit (`@forge/react`) | `apps/main/src/frontend/global-page.tsx` | `getAdminAccess`, `getSettings`, `updateSettings`, `getGuardrails`, `editGuardrail`, `approveGuardrail`, `retireGuardrail`, `saveRuleCheckCases`, `startRuleCheck`, `getRuleCheck`, `startBackfill`, `getJob`, `previewClassification`, `getBridgeConfig`, `rotateBridgeSecret`, `getCrossTeamView`, `getLlmUsage`, `getGraphHealth`, `loadDemo`, `getDemoStatus`, `resetDemo`, `removeDemo`, `devInvoke` (dev only) |
| Dashboard summary | `jira:dashboardGadget` | `cc-dashboard-gadget` | UI Kit (`@forge/react`) | `apps/main/src/frontend/dashboard-gadget.tsx` | `getGadgetSummary` |
| Confluence macro (map summary & design checklist) | `macro` | `cc-confluence-macro` | UI Kit (`@forge/react`) | `apps/main/src/frontend/confluence-macro.tsx` | `getMacroMap` |
| Confluence content byline | `confluence:contentBylineItem` | `cc-confluence-byline` | UI Kit (`@forge/react`) | `apps/main/src/frontend/confluence-byline.tsx` | `getPageCloseCalls` |
| Bitbucket PR card (M8) | `bitbucket:repoPullRequestCard` | `cc-bb-pr-card` | UI Kit (`@forge/react`) | `apps/bitbucket/src/frontend/pr-card.tsx` | `getPrCardData` |
| Bitbucket bridge settings (M8) | `bitbucket:workspaceSettingsMenuPage` | `cc-bb-settings` | UI Kit (`@forge/react`) | `apps/bitbucket/src/frontend/settings.tsx` | `getBridgeSettings`, `saveBridgeSettings` |

## Local Development with `forge tunnel`

1. Build the Custom UI bundle:
   ```bash
   npm run build --workspace=@close-call/map-ui
   ```
2. For an existing development installation, start the Forge tunnel from `apps/main` with an authenticated CLI. Preserve both registered app IDs.
   ```bash
   cd apps/main && forge tunnel
   ```
3. Run `npm run check` at the repo root to verify TypeScript, ESLint, the hard-coded colour/token guard (`scripts/check-ui-tokens.mjs`), Forge manifest validation, and all unit/fixture tests.
