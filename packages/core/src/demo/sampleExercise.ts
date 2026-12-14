import {
  SampleExerciseInputSchema,
  type SampleExerciseResult,
  type SampleExerciseVersionOutput,
} from '@close-call/contracts';

const UNIT_DOLLARS = 30 as const;
const ORDER_DOLLARS = 60 as const;
const MAX_EFFECTS_CAP = 2 as const;

function simulateLedger(
  sequence: string[],
  mode: 'attempt' | 'order' | 'operation',
): string[] {
  const entries: string[] = [];
  for (const op of sequence) {
    if (entries.length === MAX_EFFECTS_CAP) {
      break;
    }
    if (mode === 'order' && entries.length > 0) {
      continue;
    }
    if (mode === 'operation' && entries.includes(op)) {
      continue;
    }
    entries.push(op);
  }
  return entries;
}

/**
 * Built-in sample exercise model (section 13.4).
 * Accepts ONLY operation tokens (single uppercase letters A-Z), NEVER program text.
 * Models a $60 order with two $30 shipments (max 2 effects cap).
 */
export function runBuiltInSampleExercise(rawInput: unknown): SampleExerciseResult {
  const { sequence } = SampleExerciseInputSchema.parse(rawInput);

  // Expected behavior from challenge rules: one effect per distinct operation (up to cap 2)
  const expectedEffects = simulateLedger(sequence, 'operation');

  const specs: Array<{ key: 'attempt' | 'order' | 'operation'; label: string }> = [
    { key: 'attempt', label: 'Original bug: apply every attempt' },
    { key: 'order', label: 'Overcorrection: one capture per order' },
    { key: 'operation', label: 'Corrected: one effect per distinct operation' },
  ];

  const versions: SampleExerciseVersionOutput[] = specs.map((spec) => {
    const effects = simulateLedger(sequence, spec.key);
    const totalDollars = effects.length * UNIT_DOLLARS;
    const pass =
      effects.length === expectedEffects.length &&
      effects.every((op, idx) => op === expectedEffects[idx]);

    let note = 'Matches expected operation effects.';
    if (!pass) {
      if (spec.key === 'attempt') {
        const duplicateOp = effects.find((op, idx) => effects.indexOf(op) !== idx);
        const droppedOp = expectedEffects.find((op) => !effects.includes(op));
        note =
          duplicateOp && droppedOp
            ? `Retry applied ${duplicateOp} twice and exhausted the cap; ${droppedOp} was lost.`
            : 'Duplicate retry produced an extra effect.';
      } else if (spec.key === 'order') {
        const rejected = expectedEffects.filter((op) => !effects.includes(op));
        note = `Order-level cap rejected legitimate operation ${rejected.join(', ')}.`;
      }
    }

    return {
      key: spec.key,
      label: spec.label,
      effects,
      totalDollars,
      expectedEffects,
      pass,
      note,
    };
  });

  const attemptOut = versions[0]!;
  const opOut = versions[2]!;
  const sameTotalDifferentLedger =
    attemptOut.totalDollars === opOut.totalDollars && !attemptOut.pass;

  return {
    label: 'Sample exercise: built-in model, not your code',
    sequence,
    orderDollars: ORDER_DOLLARS,
    unitDollars: UNIT_DOLLARS,
    maxEffectsCap: MAX_EFFECTS_CAP,
    expectedEffects,
    versions,
    sameTotalDifferentLedger,
  };
}

export * from './counterexample.js';
export * from './blindChallenge.js';
export { investigateProtectionLoss } from '../replays/investigate.js';
export { buildProtectionEffectiveness } from '../map/effectiveness.js';
