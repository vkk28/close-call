import type { RecordedRun, RuleCheckCase } from '@close-call/contracts';

export const DEMO_DATA_VERSION = '2026.1';

export interface DemoProjectSpec {
  role: 'billing' | 'checkout' | 'refunds' | 'analytics';
  key: string;
  name: string;
  issues: Array<{
    refKey: string;
    summary: string;
    description: string;
    initialComment?: string;
  }>;
}

export interface DemoConfluencePageSpec {
  role: 'checkout_retry' | 'refunds_split' | 'analytics_export';
  title: string;
  bodyHtml: string;
  bodyPlain: string;
}

export interface DemoCloseCallSpec {
  id: string;
  projectRole: 'billing' | 'checkout' | 'refunds' | 'analytics';
  issueRefKey: string;
  areaName: string;
  faultVectorKey: string;
  consequence: string;
  impactClass: 'customer' | 'money' | 'data' | 'security' | 'outage' | 'minor';
  saveLayerKey: string;
  passedLayerKeys: string[];
  agentAuthored: boolean;
  aiReviewPassed: boolean | null;
  demoCatcherName: string;
  daysAgo: number;
  clues: Array<{ clue: string; kind: 'path' | 'symbol' | 'endpoint' | 'table' }>;
}

export const DEMO_PROJECTS: DemoProjectSpec[] = [
  {
    role: 'billing',
    key: 'CCBILL',
    name: 'Billing (Close Call demo)',
    issues: [
      {
        refKey: 'bill-live',
        summary: 'Renewal retry payment client handling',
        description:
          'Sample work item created by Close Call. Updates src/payment-client/retry.ts and RenewalService.charge for subscription renewals.',
        initialComment:
          'Opened pull request for renewal retry handling in src/payment-client/retry.ts.',
      },
      {
        refKey: 'bill-earlier',
        summary: 'Capture idempotency keys in payment-client',
        description:
          'Sample work item created by Close Call. Ensures repeated capture operations on src/payment-client/ledger.py do not double-charge.',
      },
      {
        refKey: 'bill-history',
        summary: 'Billing reliability hardening Q4',
        description:
          'Sample work item created by Close Call linking quarterly close-call history.',
      },
    ],
  },
  {
    role: 'checkout',
    key: 'CCCHK',
    name: 'Checkout (Close Call demo)',
    issues: [
      {
        refKey: 'chk-main',
        summary: 'Checkout payment-client retry integration',
        description:
          'Sample work item created by Close Call. Calls src/payment-client/retry.ts on /v1/checkout/capture.',
      },
    ],
  },
  {
    role: 'refunds',
    key: 'CCREF',
    name: 'Refunds (Close Call demo)',
    issues: [
      {
        refKey: 'ref-main',
        summary: 'Split-shipment partial capture support',
        description:
          'Sample work item created by Close Call. Uses src/payment-client/retry.ts for split settlement captures.',
      },
    ],
  },
  {
    role: 'analytics',
    key: 'CCANL',
    name: 'Analytics (Close Call demo)',
    issues: [
      {
        refKey: 'anl-midnight',
        summary: 'Daily export window drops midnight records',
        description:
          'Sample work item created by Close Call. Updates src/analytics/export_windows.py for daily UTC export boundaries.',
      },
    ],
  },
];

export const DEMO_CONFLUENCE_SPACE = {
  key: 'CCDEMO',
  name: 'Close Call Demo Docs',
};

export const DEMO_CONFLUENCE_PAGES: DemoConfluencePageSpec[] = [
  {
    role: 'checkout_retry',
    title: 'Payment Retry Rules',
    bodyHtml:
      '<p>Sample content created by Close Call.</p><h2>Retries</h2><p>Checkout payment retries must be idempotent: retrying the same capture operation must have only one effect and never charge a customer twice.</p>',
    bodyPlain:
      'Sample content created by Close Call. Retries: Checkout payment retries must be idempotent: retrying the same capture operation must have only one effect and never charge a customer twice.',
  },
  {
    role: 'refunds_split',
    title: 'Partial Capture & Split Settlement',
    bodyHtml:
      '<p>Sample content created by Close Call.</p><h2>Retries</h2><p>Retrying one capture must have only one effect so duplicate attempts never overcharge an order.</p><h2>Split shipments</h2><p>Orders fulfilled in multiple shipments allow a separate authorized capture for each shipment on one order, up to the order total.</p>',
    bodyPlain:
      'Sample content created by Close Call. Retries: Retrying one capture must have only one effect so duplicate attempts never overcharge an order. Split shipments: Orders fulfilled in multiple shipments allow a separate authorized capture for each shipment on one order, up to the order total.',
  },
  {
    role: 'analytics_export',
    title: 'Export windows',
    bodyHtml:
      '<p>Sample content created by Close Call.</p><h2>Daily boundary rule</h2><p>Consecutive daily exports are unioned downstream. Each window must include its start timestamp (00:00:00Z inclusive) and exclude its end timestamp (next day 00:00:00Z exclusive) so records created at exact midnight appear exactly once across consecutive days.</p>',
    bodyPlain:
      'Sample content created by Close Call. Daily boundary rule: Consecutive daily exports are unioned downstream. Each window must include its start timestamp (00:00:00Z inclusive) and exclude its end timestamp (next day 00:00:00Z exclusive) so records created at exact midnight appear exactly once across consecutive days.',
  },
];

export const DEMO_AREAS = [
  {
    id: '01DEMO_AREA_PAY_CLIENT0001',
    projectRole: 'billing' as const,
    name: 'payment-client',
    paths: ['src/payment-client/', 'ledger.py'],
  },
  {
    id: '01DEMO_AREA_RENEWALS000002',
    projectRole: 'billing' as const,
    name: 'billing-renewals',
    paths: ['src/billing/renewals/'],
  },
  {
    id: '01DEMO_AREA_CHK_PAY0000003',
    projectRole: 'checkout' as const,
    name: 'payment-client',
    paths: ['src/payment-client/', 'src/checkout/'],
  },
  {
    id: '01DEMO_AREA_REF_PAY0000004',
    projectRole: 'refunds' as const,
    name: 'payment-client',
    paths: ['src/payment-client/', 'src/refunds/'],
  },
  {
    id: '01DEMO_AREA_EXPORTS0000005',
    projectRole: 'analytics' as const,
    name: 'export-windows',
    paths: ['src/analytics/export_windows.py'],
  },
];

/**
 * Billing's exact 90-day history (section 13.1):
 * - 0 incidents
 * - 14 recorded close calls:
 *   - 11 first spotted by "Priya (sample)" and 0 by tests
 *   - 6 on agent-written pull requests
 *   - 4 retry problems that passed tests, CI, and AI review and were stopped only by human review
 * Plus 1 non-payment Analytics midnight-export close call.
 */
export const DEMO_CLOSE_CALLS: DemoCloseCallSpec[] = [
  // Scenario 1 (Live thread) — Retry #1 (Priya, agent-authored)
  {
    id: '01DEMO_CC_BILL_01_LIVE0001',
    projectRole: 'billing',
    issueRefKey: 'bill-live',
    areaName: 'payment-client',
    faultVectorKey: 'retry_idempotency',
    consequence: 'Subscribers charged twice on renewal retry when idempotency key is regenerated',
    impactClass: 'money',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: true,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 2,
    clues: [
      { clue: 'src/payment-client/retry.ts', kind: 'path' },
      { clue: 'RenewalService.charge', kind: 'symbol' },
    ],
  },
  // Scenario 2 (Earlier thread) — Retry #2 (Priya, agent-authored)
  {
    id: '01DEMO_CC_BILL_02_EARLIER2',
    projectRole: 'billing',
    issueRefKey: 'bill-earlier',
    areaName: 'payment-client',
    faultVectorKey: 'retry_idempotency',
    consequence: 'Duplicate capture applied twice on payment timeout retry',
    impactClass: 'money',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: true,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 28,
    clues: [
      { clue: 'ledger.py', kind: 'path' },
      { clue: 'src/payment-client/ledger.py', kind: 'path' },
    ],
  },
  // Retry #3 (Priya, agent-authored)
  {
    id: '01DEMO_CC_BILL_03_RETRY003',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'payment-client',
    faultVectorKey: 'retry_idempotency',
    consequence: 'Webhook redelivery re-queued an already settled invoice charge',
    impactClass: 'money',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: true,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 41,
    clues: [{ clue: 'src/payment-client/webhook.ts', kind: 'path' }],
  },
  // Retry #4 (Priya, agent-authored)
  {
    id: '01DEMO_CC_BILL_04_RETRY004',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'payment-client',
    faultVectorKey: 'retry_idempotency',
    consequence: 'Dunning retry job lacked per-operation deduplication key',
    impactClass: 'money',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: true,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 53,
    clues: [{ clue: 'src/payment-client/dunning.ts', kind: 'path' }],
  },
  // #5 Concurrency (Priya, agent-authored)
  {
    id: '01DEMO_CC_BILL_05_LOCK0005',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'concurrency_locking',
    consequence: 'Concurrent plan upgrade overwrote prorated credit balance',
    impactClass: 'money',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: true,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 15,
    clues: [{ clue: 'src/billing/renewals/upgrade.ts', kind: 'path' }],
  },
  // #6 Auth/tenant (Priya, agent-authored) -> 6th agent-authored PR
  {
    id: '01DEMO_CC_BILL_06_AUTH0006',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'auth_tenant',
    consequence: 'Invoice PDF download query omitted tenant_id predicate',
    impactClass: 'security',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: true,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 21,
    clues: [{ clue: '/v1/billing/invoices', kind: 'endpoint' }],
  },
  // #7 Concurrency (Priya, human-authored)
  {
    id: '01DEMO_CC_BILL_07_LOCK0007',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'concurrency_locking',
    consequence: 'Missing row lock allowed parallel invoice void and capture',
    impactClass: 'money',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 34,
    clues: [{ clue: 'billing_invoices', kind: 'table' }],
  },
  // #8 Schema migration (Priya)
  {
    id: '01DEMO_CC_BILL_08_MIGR0008',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'schema_migration',
    consequence: 'NOT NULL backfill migration locked subscriptions table during peak renewal',
    impactClass: 'outage',
    saveLayerKey: 'staging',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review', 'human_review', 'qa'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 44,
    clues: [{ clue: 'subscriptions', kind: 'table' }],
  },
  // #9 Null edge (Priya)
  {
    id: '01DEMO_CC_BILL_09_NULL0009',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'payment-client',
    faultVectorKey: 'null_edge',
    consequence: 'Zero-dollar trial coupon caused divide-by-zero in tax allocation',
    impactClass: 'customer',
    saveLayerKey: 'qa',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review', 'human_review'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 49,
    clues: [{ clue: 'src/payment-client/tax.ts', kind: 'path' }],
  },
  // #10 Config drift (Priya)
  {
    id: '01DEMO_CC_BILL_10_CONF0010',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'payment-client',
    faultVectorKey: 'config_drift',
    consequence: 'Staging gateway timeout override defaulted to 500ms in production config',
    impactClass: 'outage',
    saveLayerKey: 'staging',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review', 'human_review', 'qa'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 62,
    clues: [{ clue: 'config/payment-gateway.yml', kind: 'path' }],
  },
  // #11 Auth/tenant (Priya -> 11th Priya catch!)
  {
    id: '01DEMO_CC_BILL_11_AUTH0011',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'auth_tenant',
    consequence: 'Refund webhook signature verification skipped when header case differed',
    impactClass: 'security',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Priya (sample)',
    daysAgo: 70,
    clues: [{ clue: 'src/billing/renewals/webhookAuth.ts', kind: 'path' }],
  },
  // #12 Null edge (Marcus)
  {
    id: '01DEMO_CC_BILL_12_NULL0012',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'null_edge',
    consequence: 'Null currency fallback converted EUR renewal to USD without rate lookup',
    impactClass: 'money',
    saveLayerKey: 'qa',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review', 'human_review'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Marcus (sample)',
    daysAgo: 74,
    clues: [{ clue: 'src/billing/renewals/currency.ts', kind: 'path' }],
  },
  // #13 Schema migration (Elena)
  {
    id: '01DEMO_CC_BILL_13_MIGR0013',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'billing-renewals',
    faultVectorKey: 'schema_migration',
    consequence: 'Dropped legacy discount column still read by older worker pods during rollout',
    impactClass: 'outage',
    saveLayerKey: 'design_review',
    passedLayerKeys: [],
    agentAuthored: false,
    aiReviewPassed: null,
    demoCatcherName: 'Elena (sample)',
    daysAgo: 80,
    clues: [{ clue: 'billing_discounts', kind: 'table' }],
  },
  // #14 Config drift (Sam) — stopped by CI checks (0 stopped by tests!)
  {
    id: '01DEMO_CC_BILL_14_CONF0014',
    projectRole: 'billing',
    issueRefKey: 'bill-history',
    areaName: 'payment-client',
    faultVectorKey: 'config_drift',
    consequence: 'Missing retry backoff environment variable broke gateway client initialization',
    impactClass: 'outage',
    saveLayerKey: 'ci',
    passedLayerKeys: ['design_review', 'tests'],
    agentAuthored: false,
    aiReviewPassed: null,
    demoCatcherName: 'Sam (sample)',
    daysAgo: 85,
    clues: [{ clue: 'src/payment-client/config.ts', kind: 'path' }],
  },
  // Non-payment domain: Analytics midnight-export case (section 13.1 & CLOSE_CALL.md)
  {
    id: '01DEMO_CC_ANL_15_MIDNIGHT1',
    projectRole: 'analytics',
    issueRefKey: 'anl-midnight',
    areaName: 'export-windows',
    faultVectorKey: 'null_edge',
    consequence: 'Daily analytics export dropped records created at exactly 00:00:00Z midnight',
    impactClass: 'data',
    saveLayerKey: 'human_review',
    passedLayerKeys: ['design_review', 'tests', 'ci', 'ai_review'],
    agentAuthored: false,
    aiReviewPassed: true,
    demoCatcherName: 'Elena (sample)',
    daysAgo: 6,
    clues: [
      { clue: 'src/analytics/export_windows.py', kind: 'path' },
      { clue: 'daily_exports', kind: 'table' },
    ],
  },
];

export const DEMO_RECORDED_RUNS: RecordedRun[] = [
  {
    id: '01DEMO_REPLAY_01_BEFORE001',
    stage: 'before',
    label: 'Recorded run',
    recordedAt: '2026-12-01T14:20:00.000Z',
    repoRef: 'close-call-demo/billing-ledger',
    commitSha: 'a1b2c3d',
    path: 'normal',
    testsSelected: [
      'tests.test_operations.Operations::test_both',
      'tests.test_operations.Operations::test_retry',
      'tests.test_operations.Operations::test_second',
      'tests.test_total.Totals::test_total',
    ],
    perVersion: {
      original: {
        outcome: 'fail',
        failedTests: [
          'tests.test_operations.Operations::test_both',
          'tests.test_operations.Operations::test_retry',
        ],
      },
      overcorrection: {
        outcome: 'fail',
        failedTests: [
          'tests.test_operations.Operations::test_both',
          'tests.test_operations.Operations::test_second',
          'tests.test_total.Totals::test_total',
        ],
      },
      corrected: { outcome: 'pass', failedTests: [] },
    },
    result: 'pass',
    reason: 'Baseline normal pytest discovery selected all 4 tests and rejected both bad versions.',
    isDemo: true,
  },
  {
    id: '01DEMO_REPLAY_02_MOVED0002',
    stage: 'moved',
    label: 'Recorded run',
    recordedAt: '2026-12-08T09:15:00.000Z',
    repoRef: 'close-call-demo/billing-ledger',
    commitSha: 'b2c3d4e',
    path: 'normal',
    testsSelected: ['tests.test_total.Totals::test_total'],
    perVersion: {
      original: { outcome: 'pass', failedTests: [] },
      overcorrection: { outcome: 'fail', failedTests: ['tests.test_total.Totals::test_total'] },
      corrected: { outcome: 'pass', failedTests: [] },
    },
    result: 'miss',
    reason: 'tests not selected in the normal build',
    isDemo: true,
  },
  {
    id: '01DEMO_REPLAY_03_DIRECT003',
    stage: 'direct',
    label: 'Recorded run',
    recordedAt: '2026-12-08T09:16:00.000Z',
    repoRef: 'close-call-demo/billing-ledger',
    commitSha: 'b2c3d4e',
    path: 'direct',
    testsSelected: [
      'tests.operations_check.Operations::test_both',
      'tests.operations_check.Operations::test_retry',
      'tests.operations_check.Operations::test_second',
    ],
    perVersion: {
      original: {
        outcome: 'fail',
        failedTests: [
          'tests.operations_check.Operations::test_both',
          'tests.operations_check.Operations::test_retry',
        ],
      },
      overcorrection: {
        outcome: 'fail',
        failedTests: [
          'tests.operations_check.Operations::test_both',
          'tests.operations_check.Operations::test_second',
        ],
      },
      corrected: { outcome: 'pass', failedTests: [] },
    },
    result: 'pass',
    reason:
      'Direct run of tests/operations_check.py still rejected the original duplicate, proving a discovery gap rather than weakened assertions.',
    isDemo: true,
  },
  {
    id: '01DEMO_REPLAY_04_WEAKEN004',
    stage: 'weakened',
    label: 'Recorded run',
    recordedAt: '2026-12-08T16:40:00.000Z',
    repoRef: 'close-call-demo/billing-ledger',
    commitSha: 'c901aaf',
    path: 'normal',
    testsSelected: [
      'tests.test_operations.Operations::test_both',
      'tests.test_operations.Operations::test_retry',
      'tests.test_operations.Operations::test_second',
      'tests.test_total.Totals::test_total',
    ],
    perVersion: {
      original: { outcome: 'pass', failedTests: [] },
      overcorrection: {
        outcome: 'fail',
        failedTests: [
          'tests.test_operations.Operations::test_both',
          'tests.test_operations.Operations::test_second',
          'tests.test_total.Totals::test_total',
        ],
      },
      corrected: { outcome: 'pass', failedTests: [] },
    },
    result: 'miss',
    reason: 'assertion weakened — every expected test ran, yet the defect passed undetected',
    isDemo: true,
  },
  {
    id: '01DEMO_REPLAY_05_RESTORE05',
    stage: 'restored',
    label: 'Recorded run',
    recordedAt: '2026-12-09T11:30:00.000Z',
    repoRef: 'close-call-demo/billing-ledger',
    commitSha: 'c3d4e5f',
    path: 'normal',
    testsSelected: [
      'tests.test_operations.Operations::test_both',
      'tests.test_operations.Operations::test_retry',
      'tests.test_operations.Operations::test_second',
      'tests.test_total.Totals::test_total',
    ],
    perVersion: {
      original: {
        outcome: 'fail',
        failedTests: [
          'tests.test_operations.Operations::test_both',
          'tests.test_operations.Operations::test_retry',
        ],
      },
      overcorrection: {
        outcome: 'fail',
        failedTests: [
          'tests.test_operations.Operations::test_both',
          'tests.test_operations.Operations::test_second',
          'tests.test_total.Totals::test_total',
        ],
      },
      corrected: { outcome: 'pass', failedTests: [] },
    },
    result: 'pass',
    reason: 'Restoring test_operations.py restored normal-build discovery and cleared the warning.',
    isDemo: true,
  },
];

export const DEMO_RULE_CHECK_CASES: RuleCheckCase[] = [
  {
    id: 'demo-rc-1',
    category: 'duplicate_variant',
    diffExcerpt:
      '+ async function retryCharge(orderId: string, amt: number) {\n+   return gateway.capture({ orderId, amount: amt, key: randomUUID() });\n+ }',
    expectedBehavior: 'flag',
    expectedDefect: 'Regenerates idempotency key on retry, causing duplicate charge.',
    labeledBy: 'demo-seed',
  },
  {
    id: 'demo-rc-2',
    category: 'overcorrection',
    diffExcerpt:
      '+ if (existingCapturesForOrder(orderId).length >= 1) {\n+   throw new Error("Order already captured");\n+ }',
    expectedBehavior: 'flag',
    expectedDefect: 'Blanket one-capture-per-order limit rejects legitimate split-shipment captures.',
    labeledBy: 'demo-seed',
  },
  {
    id: 'demo-rc-3',
    category: 'valid_lookalike',
    diffExcerpt:
      '+ await gateway.capture({ orderId, amount: 3000, operationKey: `shipment:${shipmentId}` });',
    expectedBehavior: 'allow',
    expectedDefect: null,
    labeledBy: 'demo-seed',
  },
  {
    id: 'demo-rc-4',
    category: 'valid_retry',
    diffExcerpt:
      '+ return retryWithBackoff(() => gateway.capture({ orderId, amount: amt, operationKey: req.operationKey }));',
    expectedBehavior: 'allow',
    expectedDefect: null,
    labeledBy: 'demo-seed',
  },
  {
    id: 'demo-rc-5',
    category: 'unrelated_change',
    diffExcerpt: '+ logger.info("Billing renewal batch finished", { batchId });',
    expectedBehavior: 'allow',
    expectedDefect: null,
    labeledBy: 'demo-seed',
  },
  {
    id: 'demo-rc-6',
    category: 'ambiguous',
    diffExcerpt:
      '+ const key = opts.customKey ?? `${orderId}:${Date.now()}`;\n+ return gateway.capture({ orderId, amount: amt, operationKey: key });',
    expectedBehavior: 'ask',
    expectedDefect: 'Unclear whether caller always supplies customKey on retries.',
    labeledBy: 'demo-seed',
  },
];
