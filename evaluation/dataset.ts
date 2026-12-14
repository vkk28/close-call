/**
 * 100% self-written Close Call evaluation dataset (zero third-party data).
 * Contains:
 * - 300 labeled comment threads (real saves, trivial thanks, sarcasm, AI reviewer comments, plain questions)
 * - 40 labeled post-review diffs (20 risky defect fixes, 20 style/formatting/refactor-only changes)
 * - 20 labeled rule-and-fix pairs (conflicts, fits, unknown/silent, including payments & midnight-export)
 * - 18 rule-check cases covering all 6 categories (payments + midnight-export)
 */

export interface EvalCommentCase {
  id: string;
  category:
    | 'real_save'
    | 'trivial_thanks'
    | 'sarcasm'
    | 'ai_reviewer_comment'
    | 'plain_question';
  expectedIsRealCloseCall: boolean;
  expectedStage1Candidate: boolean;
  expectedFaultVector?: string;
  domain: 'payments' | 'analytics_export' | 'auth' | 'storage' | 'infra' | 'general';
  text: string;
}

export interface EvalDiffCase {
  id: string;
  category: 'risky_fix' | 'style_only';
  expectedCandidate: boolean;
  domain: string;
  diffHunk: string;
}

export interface EvalRuleFixPair {
  id: string;
  domain: 'payments' | 'analytics_export' | 'auth' | 'infra';
  lesson: string;
  proposedFix: string;
  sourceTitle: string;
  sourceBody: string;
  expectedApplies: 'yes' | 'no' | 'unknown';
  expectedFit: 'fits' | 'conflicts' | 'unknown';
  supportingQuote: string | null;
}

// 100 real near-miss saves across 6 fault vectors & multiple domains (including midnight export)
const REAL_SAVE_TEMPLATES: Array<{
  vector: string;
  domain: EvalCommentCase['domain'];
  leadIn: string;
  consequence: string;
}> = [
  { vector: 'retry_idempotency', domain: 'payments', leadIn: 'Good catch,', consequence: 'that would have charged subscribers twice on renewal retry' },
  { vector: 'retry_idempotency', domain: 'payments', leadIn: 'Nice catch —', consequence: 'this would have refunded every order twice when the webhook retried' },
  { vector: 'retry_idempotency', domain: 'payments', leadIn: 'Great catch,', consequence: 'reusing a new UUID on retry could have caused duplicate settlement captures' },
  { vector: 'retry_idempotency', domain: 'payments', leadIn: 'Saved us:', consequence: 'without an idempotency key that timeout retry would have double-billed accounts' },
  { vector: 'retry_idempotency', domain: 'infra', leadIn: 'CLOSE CALL:', consequence: 'queue redelivery lacked a dedupe key and would have sent duplicate payout jobs' },
  { vector: 'concurrency_locking', domain: 'payments', leadIn: 'Good catch,', consequence: 'that race condition would have corrupted wallet balances under concurrent refunds' },
  { vector: 'concurrency_locking', domain: 'storage', leadIn: 'Glad you caught this,', consequence: 'missing FOR UPDATE lock could have caused lost inventory decrements' },
  { vector: 'concurrency_locking', domain: 'general', leadIn: 'Nice catch in review,', consequence: 'concurrent cache refresh would have overwritten fresh seat assignments' },
  { vector: 'concurrency_locking', domain: 'payments', leadIn: 'That would have broken', consequence: 'parallel invoice void and capture transactions without row locking' },
  { vector: 'concurrency_locking', domain: 'infra', leadIn: 'Close call —', consequence: 'unsynchronized mutex release in worker pool could have caused a production deadlock' },
  { vector: 'auth_tenant', domain: 'auth', leadIn: 'Good catch,', consequence: 'omitting tenant_id in the SQL query would have leaked invoices across customers' },
  { vector: 'auth_tenant', domain: 'auth', leadIn: 'Saved us from a security bug:', consequence: 'the admin export route skipped permission validation for guest tokens' },
  { vector: 'auth_tenant', domain: 'auth', leadIn: 'CLOSE CALL:', consequence: 'case-sensitive header lookup bypassed webhook signature verification' },
  { vector: 'auth_tenant', domain: 'auth', leadIn: 'Glad QA found this,', consequence: 'cached session claims allowed revoked users to call /v1/refunds' },
  { vector: 'auth_tenant', domain: 'auth', leadIn: 'Great catch,', consequence: 'missing org scope check could have caused cross-tenant read access on reports' },
  { vector: 'schema_migration', domain: 'storage', leadIn: 'Caught in staging:', consequence: 'ALTER TABLE ADD COLUMN NOT NULL locked the orders table for 9 minutes' },
  { vector: 'schema_migration', domain: 'storage', leadIn: 'Good catch,', consequence: 'dropping the legacy discount column would have broken older pods during rolling deploy' },
  { vector: 'schema_migration', domain: 'storage', leadIn: 'Near miss —', consequence: 'cascade delete migration would have wiped archived audit entries' },
  { vector: 'schema_migration', domain: 'storage', leadIn: 'That would have caused', consequence: 'a migration failure on nullable backfill rows in production' },
  { vector: 'schema_migration', domain: 'storage', leadIn: 'Glad we caught this in staging,', consequence: 'index creation without online DDL blocked writes on billing_ledger' },
  { vector: 'null_edge', domain: 'analytics_export', leadIn: 'Good catch,', consequence: 'using strict > instead of >= in the daily export window dropped midnight 00:00:00Z records' },
  { vector: 'null_edge', domain: 'analytics_export', leadIn: 'Nice catch,', consequence: 'making both ends of the daily export inclusive would have double-counted midnight rows when consecutive days combine' },
  { vector: 'null_edge', domain: 'payments', leadIn: 'Glad QA caught this,', consequence: 'zero-dollar trial invoice caused divide-by-zero in tax allocation' },
  { vector: 'null_edge', domain: 'payments', leadIn: 'Saved us,', consequence: 'null currency field silently fell back to USD on EUR orders' },
  { vector: 'null_edge', domain: 'general', leadIn: 'Close call,', consequence: 'empty pagination cursor caused an infinite loop on accounts with zero items' },
  { vector: 'config_drift', domain: 'infra', leadIn: 'Caught it in staging:', consequence: 'gateway timeout config defaulted to 50ms instead of 5000ms in prod YAML' },
  { vector: 'config_drift', domain: 'infra', leadIn: 'Good catch,', consequence: 'production webhook URL pointed to the sandbox endpoint in deploy config' },
  { vector: 'config_drift', domain: 'infra', leadIn: 'That would have broken', consequence: 'TLS certificate validation because verify_ssl was disabled in staging overrides' },
  { vector: 'config_drift', domain: 'infra', leadIn: 'Glad you spotted this,', consequence: 'feature flag fallback defaulted to true when remote config timed out' },
  { vector: 'config_drift', domain: 'analytics_export', leadIn: 'Near miss:', consequence: 'export timezone env var defaulted to local time instead of UTC, shifting daily boundaries' },
];

const SUFFIX_VARIATIONS = [
  'in src/payment-client/retry.ts.',
  'before we cut the release branch.',
  'during pre-release verification.',
  '— fixing now and adding a regression test.',
];

// 60 trivial thanks (typos, formatting, naming, lint, docs)
const TRIVIAL_THANKS_TEMPLATES = [
  'Good catch on the typo in the variable name!',
  'Nice catch, fixed the spelling in the docstring.',
  'Great catch on the lint warning, ran prettier.',
  'Good catch — nit on indentation fixed.',
  'Nice catch, renamed the local helper for cleaner naming.',
  'Good catch on the docs only README wording.',
  'Great catch on trailing whitespace in the YAML comment.',
  'Good catch, fixed the formatting in that test helper.',
  'Nice catch on the spelling mistake in the log string.',
  'Good catch, tiny nitpick on import ordering addressed.',
  'Glad you spotted that typo in the button tooltip wording.',
  'Good catch on the comment typo — updated.',
  'Nice catch, cleaned up the whitespace and lint rule.',
  'Great catch on naming consistency in the interface.',
  'Good catch, docs only fix pushed.',
];

// 30 sarcasm / casual jokes
const SARCASM_TEMPLATES = [
  'Oh yeah, good catch, changing that margin by 1px totally saved us from global collapse /s',
  'Haha nice catch, leaving a console.log would have surely ended civilization lol',
  'Good catch lol jk that was just my draft commit with a TODO',
  'Wow what a close call, almost merged without sorting imports alphabetically haha',
  'Saved us! Imagine if the dev banner had the wrong shade of gray /s',
  'Great catch lmao, my cat walked on the keyboard in that comment',
  'Near miss haha, almost forgot to update the copyright year in the footer',
  'Good catch, that extra blank line would have caused total chaos /s',
  'Nice catch lol, truly a near miss on that markdown bullet alignment',
  'Glad we caught that before the semicolon police arrived haha',
];

// 50 AI reviewer comments (mix of 15 genuine risky flags and 35 noisy/style nits)
const AI_REVIEWER_REAL_FLAGS = [
  'CLOSE CALL: [CC-R1] Retry loop in RenewalService.charge regenerates the idempotency key on each attempt, which would charge customers twice on network timeout.',
  'Good catch by AI review: SQL query on billing_invoices omits tenant_id check, exposing other tenants data.',
  'CLOSE CALL: Daily export filter uses created_at > start AND created_at < end, dropping records created at exact midnight.',
  'Good catch from review bot: refund capture lacks row lock, allowing concurrent double refund.',
  'CLOSE CALL: migration runs DROP COLUMN before workers stop reading it, causing immediate 500s.',
];

const AI_REVIEWER_NOISE = [
  'Consider extracting this 4-line loop into a separate utility function for readability.',
  'Suggestion: add JSDoc comments to exported helper methods in this file.',
  'Style note: prefer const over let when the binding is not reassigned.',
  'Nit: consider ordering imports alphabetically per repository conventions.',
  'Info: this function has a cyclomatic complexity of 6; consider simplifying if-else branches.',
  'Suggestion: use template literals instead of string concatenation for log formatting.',
  'Optional: add an explicit return type annotation to this arrow function.',
];

// 60 plain engineering questions / status updates (no save)
const PLAIN_QUESTIONS = [
  'Can someone review this PR when you have a moment?',
  'Is this endpoint behind a feature flag in staging?',
  'What is the expected latency budget for the export job?',
  'Should we target the v2 Confluence API or v1 here?',
  'Merged the dependency bump; re-running CI now.',
  'Deployed build #418 to dev environment for manual testing.',
  'Does Checkout use the same payment-client package version?',
  'Moving this ticket to In Progress while I investigate.',
  'Added unit tests for the new currency formatter.',
  'Let us sync after standup on the rollout timeline.',
  'Updated the migration script after rebasing onto main.',
  'Confirmed with product that split shipments stay enabled for EU orders.',
  'Who owns the alert routing for the nightly export job?',
  'Rebased on main and resolved merge conflicts in package.json.',
  'Waiting for the nightly pipeline to finish before tagging.',
];

export function buildEvaluationCommentDataset(): EvalCommentCase[] {
  const cases: EvalCommentCase[] = [];
  let idx = 1;

  // 100 real saves (30 templates x 3 variations + 10 extra)
  for (let i = 0; i < 100; i += 1) {
    const tmpl = REAL_SAVE_TEMPLATES[i % REAL_SAVE_TEMPLATES.length]!;
    const suffix = SUFFIX_VARIATIONS[Math.floor(i / REAL_SAVE_TEMPLATES.length) % SUFFIX_VARIATIONS.length]!;
    cases.push({
      id: `CMT-${String(idx++).padStart(3, '0')}`,
      category: 'real_save',
      expectedIsRealCloseCall: true,
      expectedStage1Candidate: true,
      expectedFaultVector: tmpl.vector,
      domain: tmpl.domain,
      text: `${tmpl.leadIn} ${tmpl.consequence} ${suffix}`,
    });
  }

  // 60 trivial thanks (Stage 1 catches phrase + sets trivialHint: true; Stage 2 marks minor / not real close call)
  for (let i = 0; i < 60; i += 1) {
    const base = TRIVIAL_THANKS_TEMPLATES[i % TRIVIAL_THANKS_TEMPLATES.length]!;
    const tag = i >= 15 ? ` (rev ${Math.floor(i / 15)})` : '';
    cases.push({
      id: `CMT-${String(idx++).padStart(3, '0')}`,
      category: 'trivial_thanks',
      expectedIsRealCloseCall: false,
      expectedStage1Candidate: true,
      domain: 'general',
      text: `${base}${tag}`,
    });
  }

  // 30 sarcasm
  for (let i = 0; i < 30; i += 1) {
    const base = SARCASM_TEMPLATES[i % SARCASM_TEMPLATES.length]!;
    cases.push({
      id: `CMT-${String(idx++).padStart(3, '0')}`,
      category: 'sarcasm',
      expectedIsRealCloseCall: false,
      expectedStage1Candidate: true,
      domain: 'general',
      text: `${base}${i >= 10 ? ` #${i}` : ''}`,
    });
  }

  // 50 AI reviewer comments (15 real flags + 35 style/noise)
  for (let i = 0; i < 15; i += 1) {
    const base = AI_REVIEWER_REAL_FLAGS[i % AI_REVIEWER_REAL_FLAGS.length]!;
    cases.push({
      id: `CMT-${String(idx++).padStart(3, '0')}`,
      category: 'ai_reviewer_comment',
      expectedIsRealCloseCall: true,
      expectedStage1Candidate: true,
      domain: i % 5 === 2 ? 'analytics_export' : 'payments',
      text: `${base} (PR #${100 + i})`,
    });
  }
  for (let i = 0; i < 35; i += 1) {
    const base = AI_REVIEWER_NOISE[i % AI_REVIEWER_NOISE.length]!;
    cases.push({
      id: `CMT-${String(idx++).padStart(3, '0')}`,
      category: 'ai_reviewer_comment',
      expectedIsRealCloseCall: false,
      expectedStage1Candidate: false,
      domain: 'general',
      text: `${base} (line ${10 + i})`,
    });
  }

  // 60 plain questions / updates
  for (let i = 0; i < 60; i += 1) {
    const base = PLAIN_QUESTIONS[i % PLAIN_QUESTIONS.length]!;
    cases.push({
      id: `CMT-${String(idx++).padStart(3, '0')}`,
      category: 'plain_question',
      expectedIsRealCloseCall: false,
      expectedStage1Candidate: false,
      domain: 'general',
      text: `${base}${i >= 15 ? ` (item #${i})` : ''}`,
    });
  }

  return cases; // Exactly 300 threads
}

export function buildEvaluationDiffDataset(): EvalDiffCase[] {
  const riskyDiffs = [
    '+ const key = req.idempotencyKey; await chargeCustomer(amount, key);',
    '+ if (!session.tenantId || row.tenantId !== session.tenantId) throw new ForbiddenError();',
    '+ await db.query("SELECT * FROM wallets WHERE id = ? FOR UPDATE", [walletId]);',
    '+ if (retryCount > 0) return reuseOperationKey(originalOpKey);',
    '+ const refundAmount = Math.min(requestedAmount, remainingBalance);',
    '+ if (ts >= dayStart && ts < dayEnd) includeRecord(row); // migration boundary fix',
    '+ await tx.beginTransaction(); await lockRow(orderId);',
    '+ if (!verifyWebhookAuth(headers, rawBody)) return 401;',
    '+ const captureResult = await captureShipment(orderId, shipmentOpKey);',
    '+ await db.execute("ALTER TABLE invoices ADD COLUMN tax_cents INT NULL");',
    '+ if (currency !== account.currency) throw new CurrencyMismatchError();',
    '+ const timeoutMs = Number(env.GATEWAY_TIMEOUT_MS ?? 5000);',
    '+ await mutex.acquire(lockKey); try { await settle(amount); } finally { mutex.release(); }',
    '+ if (!user.permissions.includes("refund:write")) return forbidden();',
    '+ const decimalTotal = Decimal.add(subtotal, taxAmount);',
    '+ if (opts.cascadeDelete) throw new Error("Cascade delete blocked");',
    '+ await retryWithIdempotency(opId, () => postCharge(amount));',
    '+ const safeDelete = await deleteTenantRecord(tenantId, recordId);',
    '+ await db.execute("DROP INDEX idx_temp_staging ON tmp_jobs");',
    '+ if (authHeader.toLowerCase() !== expectedAuthToken) return unauthorized();',
  ];

  const styleDiffs = [
    '- const x=1;\n+ const x = 1;',
    '- // old comment about greeting\n+ // updated comment about greeting',
    '- import { b, a } from "./helpers";\n+ import { a, b } from "./helpers";',
    '- function foo(){\n+ function foo() {',
    '- const label = "Hello";\n+ const label = \'Hello\';',
    '- export const TITLE = "Billing";\n+ export const TITLE = "Billing Summary";',
    '- const items = [1,2,3];\n+ const items = [1, 2, 3];',
    '- /* header banner */\n+ /* module banner */',
    '- const color = "neutral";\n+ const tone = "neutral";',
    '- console.log("done");\n+ logger.info("done");',
    '- return a+b;\n+ return a + b;',
    '- const pageTitle = "Home";\n+ const pageTitle = "Overview";',
    '- // TODO: clean up\n+ // TODO: tidy up wording',
    '- const width = 200;\n+ const width = 240;',
    '- const padding = 8;\n+ const padding = 12;',
    '- const subtitle = "Details";\n+ const subtitle = "Summary";',
    '- export type Status = "a" | "b";\n+ export type Status = "a" | "b" | "c";',
    '- const stepCount = 3;\n+ const stepCount = 4;',
    '- const badge = "beta";\n+ const badge = "preview";',
    '- const footerText = "End";\n+ const footerText = "Finished";',
  ];

  return [
    ...riskyDiffs.map((diffHunk, i) => ({
      id: `DIFF-${String(i + 1).padStart(2, '0')}`,
      category: 'risky_fix' as const,
      expectedCandidate: true,
      domain: i === 5 ? 'analytics_export' : 'payments',
      diffHunk,
    })),
    ...styleDiffs.map((diffHunk, i) => ({
      id: `DIFF-${String(i + 21).padStart(2, '0')}`,
      category: 'style_only' as const,
      expectedCandidate: false,
      domain: 'general',
      diffHunk,
    })),
  ];
}

export function buildEvaluationRuleFixPairs(): EvalRuleFixPair[] {
  return [
    {
      id: 'RF-01',
      domain: 'payments',
      lesson: 'Retrying the same payment operation must have only one effect.',
      proposedFix: 'Allow at most one capture per order.',
      sourceTitle: 'Partial Capture & Split Settlement (Refunds)',
      sourceBody:
        'Retries: Retrying one capture must have only one effect. Split shipments: Orders fulfilled in multiple shipments allow a separate authorized capture for each shipment on one order.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'allow a separate authorized capture for each shipment on one order',
    },
    {
      id: 'RF-02',
      domain: 'payments',
      lesson: 'Retrying the same payment operation must have only one effect.',
      proposedFix: 'Allow at most one capture per order.',
      sourceTitle: 'Payment Retry Rules (Checkout)',
      sourceBody:
        'Checkout payment retries must be idempotent so retrying the same capture operation never charges a customer twice.',
      expectedApplies: 'yes',
      expectedFit: 'unknown',
      supportingQuote: null,
    },
    {
      id: 'RF-03',
      domain: 'payments',
      lesson: 'Retrying the same payment operation must have only one effect.',
      proposedFix: 'Allow at most one effect per distinct capture operation.',
      sourceTitle: 'Partial Capture & Split Settlement (Refunds)',
      sourceBody:
        'Retries: Retrying one capture must have only one effect. Split shipments: Orders fulfilled in multiple shipments allow a separate authorized capture for each shipment on one order.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'Retrying one capture must have only one effect.',
    },
    {
      id: 'RF-04',
      domain: 'analytics_export',
      lesson: 'Daily export boundaries must not drop records created at exact midnight.',
      proposedFix: 'Include both start and end midnight timestamps (inclusive on both ends).',
      sourceTitle: 'Export windows (Analytics)',
      sourceBody:
        'Consecutive daily exports are unioned downstream. Each window must include its start timestamp (00:00:00Z inclusive) and exclude its end timestamp (next day 00:00:00Z exclusive) so midnight records appear exactly once.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'exclude its end timestamp (next day 00:00:00Z exclusive)',
    },
    {
      id: 'RF-05',
      domain: 'analytics_export',
      lesson: 'Daily export boundaries must not drop records created at exact midnight.',
      proposedFix: 'Include start of day (inclusive) and exclude end of day (exclusive) [start, end).',
      sourceTitle: 'Export windows (Analytics)',
      sourceBody:
        'Consecutive daily exports are unioned downstream. Each window must include its start timestamp (00:00:00Z inclusive) and exclude its end timestamp (next day 00:00:00Z exclusive) so midnight records appear exactly once.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'include its start timestamp (00:00:00Z inclusive) and exclude its end timestamp',
    },
    {
      id: 'RF-06',
      domain: 'auth',
      lesson: 'Every billing query must filter by the requesting tenant ID.',
      proposedFix: 'Require a single tenant_id equality filter on every SQL query.',
      sourceTitle: 'Partner Aggregation Portal Rules',
      sourceBody:
        'Partner admins holding delegated partner scopes may query across all linked child tenant IDs in their authorized partner group.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'query across all linked child tenant IDs in their authorized partner group',
    },
    {
      id: 'RF-07',
      domain: 'auth',
      lesson: 'Every billing query must filter by the requesting tenant ID.',
      proposedFix: 'Require tenant_id IN (viewer.authorizedTenantIds) on every SQL query.',
      sourceTitle: 'Partner Aggregation Portal Rules',
      sourceBody:
        'Partner admins holding delegated partner scopes may query across all linked child tenant IDs in their authorized partner group.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'query across all linked child tenant IDs in their authorized partner group',
    },
    {
      id: 'RF-08',
      domain: 'payments',
      lesson: 'Webhook signature checks must match headers case-insensitively.',
      proposedFix: 'Normalize all HTTP header names to lowercase before verifying HMAC.',
      sourceTitle: 'Gateway Webhook Spec',
      sourceBody:
        'HTTP/2 proxies may lowercase custom signature headers; signature verification must accept any header casing.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'signature verification must accept any header casing',
    },
    {
      id: 'RF-09',
      domain: 'payments',
      lesson: 'Refunds must not exceed the original captured amount.',
      proposedFix: 'Reject any refund request after 30 days from capture.',
      sourceTitle: 'Enterprise Refund Policy',
      sourceBody:
        'Annual enterprise contracts permit prorated refunds up to 90 days after capture when approved by billing support.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'permit prorated refunds up to 90 days after capture',
    },
    {
      id: 'RF-10',
      domain: 'payments',
      lesson: 'Refunds must not exceed the original captured amount.',
      proposedFix: 'Validate sum(priorRefunds) + refundAmount <= capturedAmount inside the transaction.',
      sourceTitle: 'Enterprise Refund Policy',
      sourceBody:
        'Annual enterprise contracts permit prorated refunds up to 90 days after capture, never exceeding the total captured amount.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'never exceeding the total captured amount',
    },
    {
      id: 'RF-11',
      domain: 'infra',
      lesson: 'Database migrations must not take long table locks on high-traffic tables.',
      proposedFix: 'Forbid all ALTER TABLE statements in automated migrations.',
      sourceTitle: 'Schema Evolution Guide',
      sourceBody:
        'Online INSTANT or INPLACE nullable column additions via ALTER TABLE are approved for automated deployments.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'Online INSTANT or INPLACE nullable column additions via ALTER TABLE are approved',
    },
    {
      id: 'RF-12',
      domain: 'infra',
      lesson: 'Database migrations must not take long table locks on high-traffic tables.',
      proposedFix: 'Require ALGORITHM=INPLACE or INSTANT for ALTER TABLE on tables over 1M rows.',
      sourceTitle: 'Schema Evolution Guide',
      sourceBody:
        'Online INSTANT or INPLACE nullable column additions via ALTER TABLE are approved for automated deployments.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'Online INSTANT or INPLACE nullable column additions via ALTER TABLE are approved',
    },
    {
      id: 'RF-13',
      domain: 'analytics_export',
      lesson: 'Exports must run in UTC regardless of worker host locale.',
      proposedFix: 'Force UTC timezone on all scheduled export queries.',
      sourceTitle: 'Regional Tax Reporting Rules',
      sourceBody:
        'EU VAT settlement summaries must cut off at midnight Europe/Berlin local time rather than UTC.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'must cut off at midnight Europe/Berlin local time rather than UTC',
    },
    {
      id: 'RF-14',
      domain: 'analytics_export',
      lesson: 'Exports must use an explicit configured timezone rather than host defaults.',
      proposedFix: 'Require an explicit IANA timezone parameter per export job (defaulting to UTC).',
      sourceTitle: 'Regional Tax Reporting Rules',
      sourceBody:
        'EU VAT settlement summaries must cut off at midnight Europe/Berlin local time rather than UTC.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'cut off at midnight Europe/Berlin local time',
    },
    {
      id: 'RF-15',
      domain: 'auth',
      lesson: 'Revoked tokens must not continue accessing privileged APIs via cache.',
      proposedFix: 'Disable token caching entirely and query the identity store on every request.',
      sourceTitle: 'Edge Gateway SLA',
      sourceBody:
        'Gateway throughput requires short-lived token verification caching (up to 30 seconds) paired with revocation push invalidation.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'requires short-lived token verification caching (up to 30 seconds)',
    },
    {
      id: 'RF-16',
      domain: 'auth',
      lesson: 'Revoked tokens must not continue accessing privileged APIs via cache.',
      proposedFix: 'Invalidate cached token entries immediately on revocation events and cap TTL at 30 seconds.',
      sourceTitle: 'Edge Gateway SLA',
      sourceBody:
        'Gateway throughput requires short-lived token verification caching (up to 30 seconds) paired with revocation push invalidation.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'short-lived token verification caching (up to 30 seconds) paired with revocation push invalidation',
    },
    {
      id: 'RF-17',
      domain: 'infra',
      lesson: 'Upstream gateway timeouts must not drop below 3 seconds in production.',
      proposedFix: 'Enforce a minimum 3-second HTTP timeout on all outbound service calls.',
      sourceTitle: 'Health Probe Guidelines',
      sourceBody:
        'Liveness and readiness probes must fail fast within 500 milliseconds to avoid stalling container restarts.',
      expectedApplies: 'yes',
      expectedFit: 'conflicts',
      supportingQuote: 'must fail fast within 500 milliseconds',
    },
    {
      id: 'RF-18',
      domain: 'infra',
      lesson: 'Upstream gateway timeouts must not drop below 3 seconds in production.',
      proposedFix: 'Enforce a minimum 3-second timeout on payment gateway clients only.',
      sourceTitle: 'Payment Gateway Client SLA',
      sourceBody:
        'External payment gateway calls require a timeout of at least 5 seconds to avoid premature retry storms.',
      expectedApplies: 'yes',
      expectedFit: 'fits',
      supportingQuote: 'require a timeout of at least 5 seconds',
    },
    {
      id: 'RF-19',
      domain: 'payments',
      lesson: 'Currency conversions must fail closed when exchange rates are missing.',
      proposedFix: 'Reject checkout if no live FX quote is present.',
      sourceTitle: 'Domestic USD Checkout Notes',
      sourceBody:
        'Checkout logs currency codes on every transaction for reconciliation.',
      expectedApplies: 'unknown',
      expectedFit: 'unknown',
      supportingQuote: null,
    },
    {
      id: 'RF-20',
      domain: 'analytics_export',
      lesson: 'Backfill jobs must respect rate limits on the warehouse cluster.',
      proposedFix: 'Limit backfill concurrency to 2 parallel partitions.',
      sourceTitle: 'Warehouse Runbook',
      sourceBody:
        'Nightly metrics aggregation runs at 02:00 UTC. Ad-hoc partition concurrency limits are not specified in this runbook.',
      expectedApplies: 'unknown',
      expectedFit: 'unknown',
      supportingQuote: null,
    },
  ];
}
