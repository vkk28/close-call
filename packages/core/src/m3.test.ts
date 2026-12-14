import { describe, expect, it } from 'vitest';
import {
  assembleExposureAnswers,
  NO_FIX_PROPOSED_TEXT,
  NO_SAFEGUARD_TEXT,
  NO_SETTLEMENT_TEXT,
  normalizeForCitationMatch,
  validateContrastPair,
  verifyCitations,
  type FetchedSourceDoc,
} from './index.js';

describe('M3 exposure checks, citation verification, and contrast pairs', () => {
  const checkoutPage: FetchedSourceDoc = {
    sourceRef: 'confluence:page:101',
    title: 'Payment Retry Rules',
    version: 3,
    updatedAt: '2026-12-01T00:00:00.000Z',
    bodyText:
      'Sample content created by Close Call. Payment retries must be idempotent so retrying the same capture operation never charges a customer twice.',
  };

  const refundsPage: FetchedSourceDoc = {
    sourceRef: 'confluence:page:202',
    title: 'Partial Capture & Split Settlement',
    version: 5,
    updatedAt: '2026-12-05T00:00:00.000Z',
    bodyText:
      'Retries: Retrying one capture must have only one effect. Split shipments: An order with multiple shipments allows a separate authorized capture for each shipment on one order.',
  };

  it('drops fabricated quotes and forces verdict to unknown (no settlement)', () => {
    expect(normalizeForCitationMatch('  “Hello”   <b>World</b> ')).toBe('"hello" world');

    const sourcesMap = new Map([[checkoutPage.sourceRef, checkoutPage]]);
    const { verified, droppedCount } = verifyCitations(
      [
        {
          sourceRef: checkoutPage.sourceRef,
          quote: 'retrying the same capture operation never charges a customer twice',
        },
        {
          sourceRef: checkoutPage.sourceRef,
          quote: 'orders may only have a single capture total', // Fabricated!
        },
      ],
      sourcesMap,
    );
    expect(verified).toHaveLength(1);
    expect(droppedCount).toBe(1);

    // Silence isn't support: Checkout's page only covers retries -> fit MUST become unknown
    const checkoutAssembled = assembleExposureAnswers({
      lesson: 'Retrying the same payment operation must have only one effect',
      proposedFix: 'Allow at most one capture per order',
      sources: [checkoutPage],
      safeguards: [],
      llmResult: {
        applies: {
          verdict: 'yes',
          explanation: 'Checkout requires safe idempotent retries.',
          citations: [
            {
              sourceRef: checkoutPage.sourceRef,
              quote: 'retrying the same capture operation never charges a customer twice',
            },
          ],
          openQuestion: null,
        },
        fit: {
          verdict: 'fits', // LLM overclaimed with fabricated quote!
          explanation: 'Orders only have one capture.',
          citations: [
            {
              sourceRef: checkoutPage.sourceRef,
              quote: 'orders only have one capture',
            },
          ],
          openQuestion: 'Can an order have more than one capture?',
        },
      },
    });
    expect(checkoutAssembled.applies.verdict).toBe('yes');
    expect(checkoutAssembled.fit.verdict).toBe('unknown');
    expect(checkoutAssembled.fit.explanation).toBe(NO_SETTLEMENT_TEXT);
    expect(checkoutAssembled.fit.openQuestion).toContain('more than one capture');
    expect(checkoutAssembled.protection.summary).toBe(NO_SAFEGUARD_TEXT);
  });

  it('handles Refunds split-shipment conflict and no_fix_proposed cleanly', () => {
    const refundsAssembled = assembleExposureAnswers({
      lesson: 'Retrying the same payment operation must have only one effect',
      proposedFix: 'Allow at most one capture per order',
      sources: [refundsPage],
      safeguards: [],
      llmResult: {
        applies: {
          verdict: 'yes',
          explanation: 'Refunds requires single effect per retried capture.',
          citations: [
            {
              sourceRef: refundsPage.sourceRef,
              quote: 'Retrying one capture must have only one effect.',
            },
          ],
          openQuestion: null,
        },
        fit: {
          verdict: 'conflicts',
          explanation: 'Conflicts with split-shipment rules allowing a separate capture per shipment.',
          citations: [
            {
              sourceRef: refundsPage.sourceRef,
              quote: 'allows a separate authorized capture for each shipment on one order',
            },
          ],
          openQuestion: null,
        },
      },
    });
    expect(refundsAssembled.applies.verdict).toBe('yes');
    expect(refundsAssembled.fit.verdict).toBe('conflicts');
    expect(refundsAssembled.fit.citations).toHaveLength(1);

    const noFix = assembleExposureAnswers({
      lesson: 'Retrying the same payment operation must have only one effect',
      proposedFix: null,
      sources: [refundsPage],
      safeguards: [],
      llmResult: {
        applies: {
          verdict: 'yes',
          explanation: 'Applies.',
          citations: [
            { sourceRef: refundsPage.sourceRef, quote: 'Retrying one capture must have only one effect.' },
          ],
          openQuestion: null,
        },
        fit: { verdict: 'no_fix_proposed', explanation: NO_FIX_PROPOSED_TEXT, citations: [], openQuestion: null },
      },
    });
    expect(noFix.fit.verdict).toBe('no_fix_proposed');
    expect(noFix.fit.explanation).toBe(NO_FIX_PROPOSED_TEXT);
  });

  it('validates minimal contrast pairs and rejects non-minimal pairs', () => {
    const valid = validateContrastPair({
      examples: [
        {
          label: 'Retry of A leaves one A',
          sequence: ['A', 'A'],
          expected: ['A'],
          sourceRule: 'source_lesson',
        },
        {
          label: 'Second shipment B succeeds alongside A',
          sequence: ['A', 'B'],
          expected: ['A', 'B'],
          sourceRule: 'receiver_rule',
        },
      ],
      sharedAttributes: { order: 'same', amount: '$30', firstOp: 'A' },
      varyingAttribute: 'secondOp',
      rationaleShared: 'Distinct authorized shipments on one order require separate captures.',
    });
    expect(valid.valid).toBe(true);
    expect(valid.examples).toHaveLength(2);

    const invalid = validateContrastPair({
      examples: [
        { label: 'Case 1', sequence: ['A', 'A'], expected: ['A'], sourceRule: 'source_lesson' },
        { label: 'Case 2', sequence: ['B', 'C'], expected: ['B', 'C'], sourceRule: 'receiver_rule' },
      ],
      sharedAttributes: {},
      varyingAttribute: 'all',
      rationaleShared: 'Different first operation',
    });
    expect(invalid.valid).toBe(false);
  });
});
