import { z } from 'zod';
import { ChallengeExampleSchema, type ChallengeExample } from '@close-call/contracts';

export const ProposedContrastPairLlmSchema = z
  .object({
    examples: z
      .array(
        ChallengeExampleSchema.extend({
          sourceRule: z.enum(['source_lesson', 'receiver_rule']),
        }),
      )
      .length(2),
    sharedAttributes: z.record(z.string(), z.string()),
    varyingAttribute: z.string().min(1).max(80),
    rationaleShared: z.string().min(1).max(1000),
  })
  .strict();
export type ProposedContrastPairLlm = z.infer<typeof ProposedContrastPairLlmSchema>;

export interface ContrastPairValidation {
  valid: boolean;
  reason: string | null;
  examples: ChallengeExample[];
}

/**
 * Validates that a proposed contrast pair is minimal (section 3.10):
 * - Exactly 2 cases: one from source_lesson and one from receiver_rule
 * - Same first operation and same sequence length (changing only one attribute)
 * - Different expected outputs so the two rules actually disagree
 */
export function validateContrastPair(pair: ProposedContrastPairLlm): ContrastPairValidation {
  const [c1, c2] = pair.examples;
  if (!c1 || !c2) {
    return { valid: false, reason: 'Exactly two contrasting cases are required.', examples: [] };
  }

  const rules = new Set([c1.sourceRule, c2.sourceRule]);
  if (!rules.has('source_lesson') || !rules.has('receiver_rule')) {
    return {
      valid: false,
      reason: 'Contrast pair must include one case from the source rule and one from the receiving team rule.',
      examples: [],
    };
  }

  if (c1.sequence.length !== c2.sequence.length || c1.sequence.length < 2) {
    return {
      valid: false,
      reason: 'Both cases must have the same sequence length (>= 2) to remain minimal.',
      examples: [],
    };
  }

  if (c1.sequence[0] !== c2.sequence[0]) {
    return {
      valid: false,
      reason: 'Both cases must share the same first operation.',
      examples: [],
    };
  }

  let diffs = 0;
  for (let i = 0; i < c1.sequence.length; i += 1) {
    if (c1.sequence[i] !== c2.sequence[i]) diffs += 1;
  }
  if (diffs !== 1) {
    return {
      valid: false,
      reason: `Cases must differ in exactly one operation position (found ${diffs} differences).`,
      examples: [],
    };
  }

  if (JSON.stringify(c1.expected) === JSON.stringify(c2.expected)) {
    return {
      valid: false,
      reason: 'The two cases must produce different expected effects.',
      examples: [],
    };
  }

  return {
    valid: true,
    reason: null,
    examples: [
      { label: c1.label, sequence: c1.sequence, expected: c1.expected },
      { label: c2.label, sequence: c2.sequence, expected: c2.expected },
    ],
  };
}

export function buildContrastPairMessages(params: {
  sourceLesson: string;
  proposedFix: string;
  receiverRuleExplanation: string;
}): Array<{ role: 'system' | 'user'; content: string }> {
  return [
    {
      role: 'system',
      content: [
        'Propose the smallest pair of contrasting test cases where the source rule and the receiving team rule give different expected effects.',
        'Keep order, amount, and first operation identical between the two cases; change only the second operation token.',
        'Use de-identified tokens like "A" and "B" (or timestamp boundary tokens). Never include private document quotes or customer names in rationaleShared.',
        'Respond ONLY with JSON: {"examples":[{"label":string,"sequence":string[],"expected":string[],"sourceRule":"source_lesson"|"receiver_rule"},{...}],"sharedAttributes":{...},"varyingAttribute":string,"rationaleShared":string}.',
      ].join(' '),
    },
    {
      role: 'user',
      content: [
        `Source lesson: ${params.sourceLesson}`,
        `Proposed fix: ${params.proposedFix}`,
        `Receiving team conflict: ${params.receiverRuleExplanation}`,
      ].join('\n'),
    },
  ];
}
