# Close Call Product Copy (`docs/ui/copy.md`)

All UI copy follows sentence case, short plain wording, zero exclamation marks, zero emoji, and zero "AI-powered" language. Every string below must appear verbatim where applicable.

## Exact Required Strings

| Key | Exact String |
|---|---|
| `EXPOSURE_CARD_TITLE` | `From cited docs and records` |
| `NO_SAFEGUARD_FOUND` | `No matching safeguard found in the records checked.` |
| `NO_FIX_PROPOSED` | `No fix proposed` |
| `DRAFT_ASSESSMENT` | `Draft assessment` |
| `GRAPH_FALLBACK` | `Couldn't check the Teamwork Graph; used Jira data.` |
| `TOO_FEW_TO_SIZE` | `too few to size` |
| `NOT_ENOUGH_DATA` | `Not enough data yet` |
| `RESTRICTED_STUB` | `1 close call from a restricted source` |
| `RECORDED_CLOSE_CALLS` | `Recorded close calls` |
| `FIRST_SPOTTED_ONE_REVIEWER` | `First spotted by one reviewer` |
| `NO_CHALLENGE_YET` | `No challenge recorded yet` |
| `ATTESTED` | `Attested` |
| `CI_CONFIRMED` | `CI-confirmed` |
| `DEMO_DATA` | `Demo data` |
| `RECORDED_RUN` | `Recorded run` |
| `SAMPLE_EXERCISE_LABEL` | `Sample exercise: built-in model, not your code` |
| `ACTION_COMPARE_RUNS` | `Compare runs` |
| `ACTION_OPEN_REPAIR` | `Open repair` |
| `ACTION_REPLAY_AFTER_REPAIR` | `Replay after repair` |
| `SUGGESTION_PRIVATE_LABEL` | `Visible only to you until confirmed` |
| `RECORDED_ONLY_LEGEND` | `Counts recorded close calls only. Silent catches by tests and CI are undercounted.` |

## Protection-Lost Card Pattern

`<Area> · <fault vector> protection lost in the normal build`

Example:
`payment-client · Retry & idempotency protection lost in the normal build`

## Evidence Label Definitions (shown in legends & hole detail)

- **Patched:** A specific safeguard is in place (a test present and passing in the normal build's test report, an approved guardrail served to agents or present in repository review instructions, or an owner-confirmed check).
- **Demonstrated:** A three-way fire drill or CI replay showed the safeguard rejects both bad versions for the intended reasons and passes the corrected version.
- **Observed:** A later, distinct problem was stopped in ordinary work and traced to this safeguard (same test ID failed on a PR build, reviewer cited the `[CC-R<n>]` tag, or owner confirmation).
