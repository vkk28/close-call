# Case study: Applying Close Call's verification principle to Close Call itself

> **Provenance & honesty label:** This is a **real development defect discovered during live integration verification** on `one-atlas-inhy.atlassian.net` (`Forge SQL` / TiDB) while verifying `v2.11.0` on 14 December 2026. Close Call did **not** originally detect this defect, did **not** prevent a customer incident, and does **not** earn `Observed` credit from this reconstruction. Reproducing it here proves that a local test suite can pass green while hiding a production-engine failure — and shows how strengthening the test harness turns that near miss into a permanent, verified safeguard.

## 1. What failed and where it was caught

In commit `5abae50` (parent of `62f4724`), migration `v045_create_decision_drift_events` added the `decision_drift_events` table, and `deleteTrackedSqlRows(batchId)` in [`apps/main/src/services/demoService.ts`](../apps/main/src/services/demoService.ts) gained a cleanup statement:

```sql
DELETE FROM decision_drift_events
WHERE challenge_id IN (${challenges}) OR hole_id IN (${holes})
```

Each helper subquery (`${calls}`, `${holes}`, `${challenges}`) embedded **two** `?` positional placeholders for `batch_id`:

1. `SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'sql_row' ...`
2. `SELECT record_ref FROM demo_records WHERE batch_id = ? AND kind = 'jira_issue'`

Combining `${challenges}` and `${holes}` with `OR` produced a single `DELETE` statement containing **four** `?` placeholders, while the execution loop still passed only **two** bind parameters (`[batchId, batchId]`):

```ts
for (const query of removed) await db.execute(query, [batchId, batchId]);
```

**Where it was caught:** Live integration testing on `one-atlas-inhy.atlassian.net` (`Reset demo` against Forge SQL / TiDB). TiDB enforces strict prepared-statement parameter counts and rejected the 4-placeholder query with 2 bound values, failing `resetDemo` and leaving the batch in `failed` status.

## 2. Why the earlier local tests missed it

Before commit `62f4724`, all local Vitest integration tests (including `apps/main/src/services/demoService.test.ts`) ran against an in-memory `node:sqlite` (`DatabaseSync`) test adapter in [`apps/main/src/test-utils/sqliteTestDb.ts`](../apps/main/src/test-utils/sqliteTestDb.ts).

Unlike TiDB/MySQL, SQLite **does not throw** when fewer parameters are supplied than `?` placeholders — it silently binds missing positional parameters to `NULL`. As a result:

- `demoService.test.ts` executed the defective 4-placeholder query with 2 arguments and **passed green**.
- Worse, the second branch (`OR hole_id IN (${holes})`) silently evaluated with `batch_id = NULL`, leaving any hole-only `decision_drift_events` rows undeleted without raising an error.

## 3. How the fix and stronger safeguard work (commit `62f4724`)

1. **Application fix ([`demoService.ts`](../apps/main/src/services/demoService.ts)):**
   - Split the `OR` delete into two 2-placeholder statements (`WHERE challenge_id IN (${challenges})` and `WHERE hole_id IN (${holes})`).
   - Computed the exact placeholder count per query (`(query.match(/\?/g) ?? []).length`) so bound arguments always match the statement.
   - Permitted `resetDemo` to recover batches already marked `failed`.
2. **Test-harness safeguard ([`sqliteTestDb.ts`](../apps/main/src/test-utils/sqliteTestDb.ts)):**
   - Added `assertPlaceholderCount(query, params)` on every `queryRows` and `execute` call.
   - Strips single-quoted SQL string literals (`'(?:''|[^'])*'`) before counting `?` tokens so literal question marks inside string values are never falsely flagged.
   - Throws `SQL placeholder mismatch (TiDB would reject): expected <N> params, received <M>` immediately whenever counts diverge.

## 4. Independent reproduction (disposable in-memory fixture only)

No Atlassian account or live database is needed. Run the dedicated regression suite from the `close-call/` repository root:

```sh
npx vitest run apps/main/src/services/selfCaseStudy.test.ts
```

To inspect the historical commit diff directly on local Git history (available on the `master` branch ref `62f4724`):

```sh
git show 62f4724 -- apps/main/src/services/demoService.ts apps/main/src/test-utils/sqliteTestDb.ts
```

### Observed four-part verification in [`selfCaseStudy.test.ts`](../apps/main/src/services/selfCaseStudy.test.ts)

| Step | What runs | Expected & observed result |
| --- | --- | --- |
| 1. Earlier test behavior | Runs the exact pre-`62f4724` 4-placeholder `DELETE` with `[batchId, batchId]` directly on raw `node:sqlite` | **Allows the defect silently** (no exception; leaks `01DRIFT_HOLE_ONLY000000002`) |
| 2. Strengthened safeguard | Runs the same 4-placeholder `DELETE` with `[batchId, batchId]` through `createTestDb()` (`assertPlaceholderCount`) | **Rejects for the intended reason:** `SQL placeholder mismatch (TiDB would reject): expected 4 params, received 2` |
| 3. Corrected operation | Runs the fixed split cleanup queries and `demoService.removeDemo` through `createTestDb()` | **Passes** and deletes both challenge-linked and hole-only drift rows (`status: 'removed'`) |
| 4. Valid control | Runs queries containing literal `?` inside single-quoted SQL strings (`'Duplicate capture on retry?'`, `'Can''t retry safely?'`) | **Passes** — rules out indiscriminate `?` matching / overcorrection |

## 5. Limitations

- `assertPlaceholderCount` enforces MySQL/TiDB positional parameter parity in local SQLite tests, but SQLite still differs from TiDB in other areas (e.g., DDL index timeouts, transaction isolation, lock contention, and strict SQL modes). Live `development` verification against Forge SQL remains necessary for schema migrations and concurrent queue behavior.
- The literal-stripping regex (`/'(?:''|[^'])*'/g`) handles standard SQL single-quoted strings and doubled `''` escapes; it does not parse backslash-escaped string literals or SQL comments containing `?`. Close Call's prepared statements do not embed SQL comments or backslash-escaped string literals.
- This case study reconstructs a known development defect after the fact (`Demonstrated` safeguard, **not** `Observed` production catch).
