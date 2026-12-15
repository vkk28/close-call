import {
  CounterexampleSearchInputSchema,
  type CounterexampleAssertionCheck,
  type CounterexampleSearchResult,
  type PlaygroundDomain,
  type PlaygroundVariant,
} from '@close-call/contracts';

export interface PlaygroundAssertionDef {
  id: string;
  label: string;
  defaultSelected: boolean;
}

export interface PlaygroundDomainSpec {
  id: PlaygroundDomain;
  title: string;
  subtitle: string;
  prompt: string;
  tokens: readonly string[];
  tokenLegend: Record<string, string>;
  defaultSequence: readonly string[];
  realRepoPath: string;
  crossTeamException: string;
  assertions: readonly PlaygroundAssertionDef[];
  variants: Record<PlaygroundVariant, string>;
  unseenValidationSequences: ReadonlyArray<readonly string[]>;
}

interface DomainSimulation {
  expectedLedger: string[];
  actualLedger: string[];
  expectedSummary: string;
  actualSummary: string;
  specViolated: boolean;
  assertionResults: Record<string, { passed: boolean; detail: string }>;
  violationReason: string;
}

// ── 1. Payments domain ($60 order, two $30 shipments, max 2 effects cap) ──
function simulatePayments(sequence: readonly string[], variant: PlaygroundVariant): DomainSimulation {
  const run = (mode: PlaygroundVariant): string[] => {
    const out: string[] = [];
    for (const op of sequence) {
      if (out.length === 2) break;
      if (mode === 'overcorrection' && out.length > 0) continue;
      if (mode === 'corrected' && out.includes(op)) continue;
      out.push(op);
    }
    return out;
  };
  const expected = run('corrected');
  const actual = run(variant);
  const expectedTotal = expected.length * 30;
  const actualTotal = actual.length * 30;
  const hasDuplicates = new Set(actual).size !== actual.length;
  const allDistinctPresent = expected.every((op) => actual.includes(op));
  const exactMatch =
    actual.length === expected.length && actual.every((op, i) => op === expected[i]);

  return {
    expectedLedger: expected,
    actualLedger: actual,
    expectedSummary: `${expected.join(', ')} ($${expectedTotal})`,
    actualSummary: `${actual.join(', ')} ($${actualTotal})`,
    specViolated: !exactMatch,
    assertionResults: {
      total_amount: {
        passed: actualTotal === expectedTotal,
        detail: `Actual $${actualTotal} vs expected $${expectedTotal}`,
      },
      capture_count: {
        passed: actual.length === expected.length,
        detail: `${actual.length} capture(s) vs expected ${expected.length}`,
      },
      no_duplicate_operation: {
        passed: !hasDuplicates,
        detail: hasDuplicates
          ? `Duplicate operation applied in [${actual.join(', ')}]`
          : 'No duplicate operation applied',
      },
      each_shipment_captured_once: {
        passed: !hasDuplicates && allDistinctPresent && exactMatch,
        detail:
          !hasDuplicates && allDistinctPresent && exactMatch
            ? `Every expected shipment (${expected.join(', ')}) captured once`
            : `Expected [${expected.join(', ')}], got [${actual.join(', ')}]`,
      },
    },
    violationReason:
      variant === 'original'
        ? `Retrying ${actual[0]} consumed a capture slot and dropped a legitimate shipment while keeping the $${actualTotal} total.`
        : variant === 'overcorrection'
          ? `One-capture-per-order limit blocked legitimate shipment ${expected.find((op) => !actual.includes(op)) ?? 'B'}.`
          : 'Matches specification.',
  };
}

// ── 2. Inventory domain (10 units stock, 3 units per reservation, max 2 reservations = 6 units) ──
function simulateInventory(
  sequence: readonly string[],
  variant: PlaygroundVariant,
): DomainSimulation {
  const UNIT_QTY = 3;
  const MAX_RES = 2;
  const run = (mode: PlaygroundVariant): string[] => {
    const reserved: string[] = [];
    for (const req of sequence) {
      if (reserved.length === MAX_RES) break;
      if (mode === 'overcorrection' && reserved.length > 0) continue;
      if (mode === 'corrected' && reserved.includes(req)) continue;
      reserved.push(req);
    }
    return reserved;
  };
  const expected = run('corrected');
  const actual = run(variant);
  const expectedUnits = expected.length * UNIT_QTY;
  const actualUnits = actual.length * UNIT_QTY;
  const remainingStock = 10 - actualUnits;
  const hasDuplicates = new Set(actual).size !== actual.length;
  const allDistinctPresent = expected.every((r) => actual.includes(r));
  const exactMatch =
    actual.length === expected.length && actual.every((r, i) => r === expected[i]);

  return {
    expectedLedger: expected,
    actualLedger: actual,
    expectedSummary: `[${expected.join(', ')}] (${expectedUnits} units reserved, ${10 - expectedUnits} left)`,
    actualSummary: `[${actual.join(', ')}] (${actualUnits} units reserved, ${remainingStock} left)`,
    specViolated: !exactMatch,
    assertionResults: {
      stock_non_negative: {
        passed: remainingStock >= 0,
        detail: `Remaining stock is ${remainingStock} units`,
      },
      reserved_units_match: {
        passed: actualUnits === expectedUnits,
        detail: `Reserved ${actualUnits} units vs expected ${expectedUnits} units`,
      },
      no_duplicate_reservation: {
        passed: !hasDuplicates,
        detail: hasDuplicates
          ? `Repeated stock deduction for duplicate request in [${actual.join(', ')}]`
          : 'No reservation ID applied twice',
      },
      second_reservation_preserved: {
        passed: !hasDuplicates && allDistinctPresent && exactMatch,
        detail:
          !hasDuplicates && allDistinctPresent && exactMatch
            ? `All distinct reservations [${expected.join(', ')}] succeeded`
            : `Expected [${expected.join(', ')}], got [${actual.join(', ')}]`,
      },
    },
    violationReason:
      variant === 'original'
        ? `Retrying ${actual[0]} reserved stock twice (${actualUnits} units total) and starved a distinct reservation.`
        : variant === 'overcorrection'
          ? `Single-reservation-per-order guard blocked legitimate second reservation ${expected.find((r) => !actual.includes(r)) ?? 'R2'}.`
          : 'Matches specification.',
  };
}

// ── 3. Scheduling domain (Recurring 09:00 local appointment across DST transitions) ──
function simulateScheduling(
  sequence: readonly string[],
  variant: PlaygroundVariant,
): DomainSimulation {
  // Tokens: 'D1' (standard day), 'SP' (spring-forward DST day), 'FL' (fall-back DST day)
  // Repeated adjacent token models a webhook/scheduler retry for the same occurrence date.
  const run = (mode: PlaygroundVariant): string[] => {
    const out: string[] = [];
    let springShifted = false;
    let fallShifted = false;
    for (let i = 0; i < sequence.length; i += 1) {
      const tok = sequence[i]!;
      const isRetry = i > 0 && sequence[i - 1] === tok;
      if (tok === 'SP') springShifted = true;
      if (tok === 'FL') fallShifted = true;

      if (mode === 'corrected') {
        if (isRetry) continue;
        out.push(`${tok}@09:00`);
      } else if (mode === 'original') {
        // Fixed UTC offset (+24h): drifts local wall-clock after DST transition!
        if (isRetry) continue;
        const localTime = springShifted && !fallShifted ? '10:00' : fallShifted && !springShifted ? '08:00' : '09:00';
        out.push(`${tok}@${localTime}`);
      } else {
        // Overcorrection: pins wall-clock 09:00 but drops idempotent retry dedup on DST fold/retry
        if (isRetry && tok === 'D1') continue;
        out.push(`${tok}@09:00`);
      }
    }
    return out;
  };

  const expected = run('corrected');
  const actual = run(variant);
  const allAtNine = actual.every((slot) => slot.endsWith('@09:00'));
  const noDuplicateSlots = new Set(actual).size === actual.length;
  const exactMatch =
    actual.length === expected.length && actual.every((s, i) => s === expected[i]);

  return {
    expectedLedger: expected,
    actualLedger: actual,
    expectedSummary: expected.join(' → '),
    actualSummary: actual.join(' → '),
    specViolated: !exactMatch,
    assertionResults: {
      occurrence_count_matches: {
        passed: actual.length === expected.length,
        detail: `${actual.length} occurrence(s) vs expected ${expected.length}`,
      },
      non_empty_schedule: {
        passed: actual.length > 0,
        detail: `Schedule produced ${actual.length} occurrence(s)`,
      },
      local_wall_clock_preserved: {
        passed: allAtNine,
        detail: allAtNine
          ? 'Every occurrence stays at 09:00 local time'
          : `Local appointment drifted off 09:00 in [${actual.join(', ')}]`,
      },
      no_duplicate_on_dst_retry: {
        passed: noDuplicateSlots && exactMatch,
        detail:
          noDuplicateSlots && exactMatch
            ? 'No duplicate occurrence created on DST transition retry'
            : `Expected [${expected.join(', ')}], got [${actual.join(', ')}]`,
      },
    },
    violationReason:
      variant === 'original'
        ? `Fixed-UTC spacing kept the occurrence count valid (${actual.length}) but shifted the local appointment time across a daylight-saving transition.`
        : variant === 'overcorrection'
          ? 'Wall-clock pinning kept 09:00 local time but duplicated an occurrence when a DST transition day was retried.'
          : 'Matches specification.',
  };
}

export const PLAYGROUND_DOMAINS: Record<PlaygroundDomain, PlaygroundDomainSpec> = {
  payments: {
    id: 'payments',
    title: 'Payments — Duplicate capture & split shipment',
    subtitle: 'A customer ordered two $30 shipments ($60 total). One payment request was retried.',
    prompt: 'Choose what the test should verify, then try to fool the passing test.',
    tokens: ['A', 'B', 'C'] as const,
    tokenLegend: {
      A: 'Shipment A ($30 capture)',
      B: 'Shipment B ($30 capture)',
      C: 'Shipment C ($30 capture)',
    },
    defaultSequence: ['A', 'A', 'B'],
    realRepoPath: 'demo-repo/ledger.py',
    crossTeamException:
      'Refunds split-settlement rule: one order may require two distinct authorized captures.',
    assertions: [
      { id: 'total_amount', label: 'Total captured equals expected ($60)', defaultSelected: true },
      { id: 'capture_count', label: 'Exactly two captures exist', defaultSelected: true },
      {
        id: 'each_shipment_captured_once',
        label: 'Each authorized shipment was captured exactly once',
        defaultSelected: false,
      },
      {
        id: 'no_duplicate_operation',
        label: 'No duplicate operation was applied',
        defaultSelected: false,
      },
    ],
    variants: {
      original: 'Original bug: apply every attempt',
      overcorrection: 'Overcorrection: one capture per order',
      corrected: 'Corrected: one capture per distinct operation',
    },
    unseenValidationSequences: [
      ['B', 'B', 'A'],
      ['A', 'B', 'A'],
      ['A', 'A', 'A'],
      ['C', 'A', 'C', 'B'],
    ],
  },
  inventory: {
    id: 'inventory',
    title: 'Inventory — Repeated stock reservation',
    subtitle:
      'Warehouse holds 10 units. Each split fulfillment reserves 3 units (cap 2 reservations).',
    prompt: 'Select test assertions and search for a retry or split-order failure.',
    tokens: ['R1', 'R2', 'R3'] as const,
    tokenLegend: {
      R1: 'Reservation R1 (3 units)',
      R2: 'Reservation R2 (3 units)',
      R3: 'Reservation R3 (3 units)',
    },
    defaultSequence: ['R1', 'R1', 'R2'],
    realRepoPath: 'demo-repo/domains/inventory/inventory.py',
    crossTeamException:
      'Fulfillment split-warehouse rule: a backordered item can require a second distinct reservation on the same order.',
    assertions: [
      { id: 'stock_non_negative', label: 'Remaining stock is non-negative', defaultSelected: true },
      {
        id: 'reserved_units_match',
        label: 'Total reserved units matches expected total',
        defaultSelected: true,
      },
      {
        id: 'no_duplicate_reservation',
        label: 'No reservation ID deducted stock twice',
        defaultSelected: false,
      },
      {
        id: 'second_reservation_preserved',
        label: 'Legitimate second reservation is preserved',
        defaultSelected: false,
      },
    ],
    variants: {
      original: 'Original bug: deduct stock on every retry',
      overcorrection: 'Overcorrection: allow only one reservation per order',
      corrected: 'Corrected: idempotent per distinct reservation ID',
    },
    unseenValidationSequences: [
      ['R2', 'R2', 'R1'],
      ['R1', 'R2', 'R1'],
      ['R3', 'R3', 'R3'],
      ['R1', 'R3', 'R2'],
    ],
  },
  scheduling: {
    id: 'scheduling',
    title: 'Scheduling — Recurring appointment across DST',
    subtitle: 'A recurring 09:00 local appointment runs across a daylight-saving transition.',
    prompt: 'Select test assertions to see whether count-only checks catch local-time drift.',
    tokens: ['D1', 'SP', 'FL'] as const,
    tokenLegend: {
      D1: 'Standard day (09:00 local)',
      SP: 'Spring-forward DST transition day',
      FL: 'Fall-back DST transition day',
    },
    defaultSequence: ['D1', 'SP'],
    realRepoPath: 'demo-repo/domains/scheduling/scheduling.py',
    crossTeamException:
      'Calendar sync rule: retries on DST transition days must remain idempotent without shifting local wall-clock time.',
    assertions: [
      {
        id: 'occurrence_count_matches',
        label: 'Number of scheduled occurrences matches expected',
        defaultSelected: true,
      },
      {
        id: 'non_empty_schedule',
        label: 'Schedule produces at least one occurrence',
        defaultSelected: true,
      },
      {
        id: 'local_wall_clock_preserved',
        label: 'Every occurrence preserves 09:00 local wall-clock time',
        defaultSelected: false,
      },
      {
        id: 'no_duplicate_on_dst_retry',
        label: 'No duplicate occurrence on DST transition retry',
        defaultSelected: false,
      },
    ],
    variants: {
      original: 'Original bug: fixed +24h UTC interval',
      overcorrection: 'Overcorrection: wall-clock string without DST retry dedup',
      corrected: 'Corrected: IANA zone wall-clock with idempotent occurrence key',
    },
    unseenValidationSequences: [
      ['D1', 'FL'],
      ['SP', 'SP'],
      ['FL', 'FL'],
      ['D1', 'SP', 'D1', 'FL'],
    ],
  },
};

export function getPlaygroundDomainCatalog(): PlaygroundDomainSpec[] {
  return [PLAYGROUND_DOMAINS.payments, PLAYGROUND_DOMAINS.inventory, PLAYGROUND_DOMAINS.scheduling];
}

function runDomainSimulation(
  domain: PlaygroundDomain,
  sequence: readonly string[],
  variant: PlaygroundVariant,
): DomainSimulation {
  if (domain === 'inventory') return simulateInventory(sequence, variant);
  if (domain === 'scheduling') return simulateScheduling(sequence, variant);
  return simulatePayments(sequence, variant);
}

export function evaluatePlaygroundSequence(params: {
  domain: PlaygroundDomain;
  variant: PlaygroundVariant;
  sequence: readonly string[];
  selectedAssertions: readonly string[];
}): {
  expectedLedger: string[];
  actualLedger: string[];
  expectedSummary: string;
  actualSummary: string;
  specViolated: boolean;
  allSelectedPassed: boolean;
  assertionChecks: CounterexampleAssertionCheck[];
  violationReason: string;
} {
  const spec = PLAYGROUND_DOMAINS[params.domain];
  const sim = runDomainSimulation(params.domain, params.sequence, params.variant);
  const selectedSet = new Set(params.selectedAssertions);
  const assertionChecks: CounterexampleAssertionCheck[] = spec.assertions.map((a) => {
    const res = sim.assertionResults[a.id]!;
    return {
      id: a.id,
      label: a.label,
      selected: selectedSet.has(a.id),
      passed: res.passed,
      detail: res.detail,
    };
  });
  const selectedChecks = assertionChecks.filter((a) => a.selected);
  const allSelectedPassed = selectedChecks.every((a) => a.passed);

  return {
    expectedLedger: sim.expectedLedger,
    actualLedger: sim.actualLedger,
    expectedSummary: sim.expectedSummary,
    actualSummary: sim.actualSummary,
    specViolated: sim.specViolated,
    allSelectedPassed,
    assertionChecks,
    violationReason: sim.violationReason,
  };
}

/**
 * Deterministic bounded BFS search over approved domain input tokens.
 * Never executes arbitrary user code.
 *
 * Priority 1 (fooled passing test): Find the shortest sequence where ALL selected assertions PASS
 *   yet the true specification is VIOLATED ("Can you fool a passing test?").
 * Priority 2 (caught failure): If no sequence fools the selected assertions, find the shortest
 *   sequence where the implementation violates the specification (proving the selected assertions
 *   caught the defect!).
 * Priority 3 (no counterexample): Report explicit search bounds and unseen validation pass count.
 */
export function findCounterexample(rawInput: unknown): CounterexampleSearchResult {
  const input = CounterexampleSearchInputSchema.parse(rawInput);
  const spec = PLAYGROUND_DOMAINS[input.domain];
  const tokens = spec.tokens;
  const maxLen = input.maxLength;

  let searched = 0;
  let fooledCandidate: {
    seq: string[];
    evalRes: ReturnType<typeof evaluatePlaygroundSequence>;
  } | null = null;
  let caughtCandidate: {
    seq: string[];
    evalRes: ReturnType<typeof evaluatePlaygroundSequence>;
  } | null = null;

  // Deterministic BFS by sequence length 1..maxLen so shortest counterexample is always found first.
  let frontier: string[][] = tokens.map((t) => [t]);
  for (let len = 1; len <= maxLen; len += 1) {
    for (const seq of frontier) {
      searched += 1;
      const evalRes = evaluatePlaygroundSequence({
        domain: input.domain,
        variant: input.variant,
        sequence: seq,
        selectedAssertions: input.selectedAssertions,
      });
      if (evalRes.specViolated) {
        if (evalRes.allSelectedPassed && !fooledCandidate) {
          fooledCandidate = { seq, evalRes };
        }
        if (!caughtCandidate) {
          caughtCandidate = { seq, evalRes };
        }
      }
    }
    if (len < maxLen) {
      const next: string[][] = [];
      for (const prefix of frontier) {
        for (const tok of tokens) {
          next.push([...prefix, tok]);
        }
      }
      frontier = next;
    }
  }

  // Evaluate unseen validation sequences to verify generalization
  let unseenPassed = 0;
  for (const unseenSeq of spec.unseenValidationSequences) {
    const u = runDomainSimulation(input.domain, unseenSeq, input.variant);
    if (!u.specViolated) unseenPassed += 1;
  }

  const chosen = fooledCandidate ?? caughtCandidate;
  if (chosen) {
    const fooled = Boolean(fooledCandidate);
    const passedSelectedCount = chosen.evalRes.assertionChecks.filter(
      (a) => a.selected && a.passed,
    ).length;
    const totalSelectedCount = chosen.evalRes.assertionChecks.filter((a) => a.selected).length;

    const explanation = fooled
      ? `Counterexample ${chosen.seq.join(' → ')} fooled the test suite: all ${passedSelectedCount}/${totalSelectedCount} selected assertions passed, yet ${chosen.evalRes.violationReason}`
      : `Selected assertions caught the defect on ${chosen.seq.join(' → ')}: ${chosen.evalRes.violationReason}`;

    return {
      domain: input.domain,
      domainTitle: spec.title,
      variant: input.variant,
      variantLabel: spec.variants[input.variant],
      modelLabel: 'Built-in model (not your code)',
      realRepoPath: spec.realRepoPath,
      crossTeamException: spec.crossTeamException,
      found: true,
      fooledSelectedAssertions: fooled,
      counterexampleSequence: chosen.seq,
      expectedSummary: chosen.evalRes.expectedSummary,
      actualSummary: chosen.evalRes.actualSummary,
      expectedLedger: chosen.evalRes.expectedLedger,
      actualLedger: chosen.evalRes.actualLedger,
      assertionChecks: chosen.evalRes.assertionChecks,
      explanation,
      searchedSequences: searched,
      maxSequenceLength: maxLen,
      unseenValidationPassed: unseenPassed,
      unseenValidationTotal: spec.unseenValidationSequences.length,
      boundsStatement: `Exhaustively searched ${searched.toLocaleString('en-US')} sequences up to ${maxLen} operations over tokens [${tokens.join(', ')}].`,
    };
  }

  // No counterexample found (corrected variant)
  const defaultEval = evaluatePlaygroundSequence({
    domain: input.domain,
    variant: input.variant,
    sequence: spec.defaultSequence,
    selectedAssertions: input.selectedAssertions,
  });

  return {
    domain: input.domain,
    domainTitle: spec.title,
    variant: input.variant,
    variantLabel: spec.variants[input.variant],
    modelLabel: 'Built-in model (not your code)',
    realRepoPath: spec.realRepoPath,
    crossTeamException: spec.crossTeamException,
    found: false,
    fooledSelectedAssertions: false,
    counterexampleSequence: null,
    expectedSummary: defaultEval.expectedSummary,
    actualSummary: defaultEval.actualSummary,
    expectedLedger: defaultEval.expectedLedger,
    actualLedger: defaultEval.actualLedger,
    assertionChecks: defaultEval.assertionChecks,
    explanation: `No counterexample found across all ${searched.toLocaleString('en-US')} supported sequences up to ${maxLen} operations.`,
    searchedSequences: searched,
    maxSequenceLength: maxLen,
    unseenValidationPassed: unseenPassed,
    unseenValidationTotal: spec.unseenValidationSequences.length,
    boundsStatement: `No counterexample found across all ${searched.toLocaleString('en-US')} supported sequences up to ${maxLen} operations (${unseenPassed}/${spec.unseenValidationSequences.length} unseen validation cases passed).`,
  };
}
