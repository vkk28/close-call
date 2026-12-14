import { describe, expect, it } from 'vitest';
import {
  attributeCatcher,
  clueWeight,
  decideMerge,
  extractCodeClues,
  inferAreaDeterministic,
  normalizeClue,
  scoreClueOverlap,
  type ExistingCloseCallForMerge,
  type IncomingSignalForMerge,
} from './index.js';

describe('credit with competing evidence', () => {
  const self = {
    thankerAccountId: 'self',
    mentionedAccountIds: ['', 'self'],
    parentCommentAuthorId: 'self',
    earlierCommenterIds: ['self'],
    reviewerWhoRequestedChangesId: 'self',
    recentFailedBuild: true,
  };

  it('prefers the parent of a reply to a later commenter, reviewer or build', () => {
    expect(
      attributeCatcher({
        ...self,
        parentCommentAuthorId: 'parent',
        earlierCommenterIds: ['other'],
        reviewerWhoRequestedChangesId: 'reviewer',
      }),
    ).toEqual({ method: 'parent_comment', catcherAccountId: 'parent', creditedLayerKey: null });
  });

  it('uses a non-thanker reviewer before build evidence and never infers self-credit', () => {
    expect(attributeCatcher({ ...self, reviewerWhoRequestedChangesId: 'reviewer' })).toEqual({
      method: 'reviewer_changes_requested',
      catcherAccountId: 'reviewer',
      creditedLayerKey: 'human_review',
    });
    expect(attributeCatcher(self)).toEqual({
      method: 'failed_build',
      catcherAccountId: null,
      creditedLayerKey: 'ci',
    });
    expect(attributeCatcher({ ...self, recentFailedBuild: false })).toEqual({
      method: 'unknown',
      catcherAccountId: null,
      creditedLayerKey: null,
    });
  });
});

describe('merging separate signals', () => {
  const shared = {
    issueId: '20',
    prRef: 'workspace/repo/7',
    areaId: 'billing',
    faultVectorId: 'retry',
    saveLayerId: 'review',
    catcherAccountId: 'catcher',
  };
  const existing: ExistingCloseCallForMerge = {
    ...shared,
    id: 'saved',
    occurredAt: '2026-12-08T00:00:00.000Z',
    sourceRefs: ['jira:comment:20:1'],
  };
  const incoming: IncomingSignalForMerge = {
    ...shared,
    occurredAt: '2026-12-01T00:00:00.000Z',
    sourceRef: 'bitbucket:pr:7',
  };
  const newRecord = { mergeIntoId: null, reason: 'new_record', needsCatcherInput: false };

  it('allows a backfilled PR exactly seven days earlier, requesting input only for known conflicts', () => {
    const byPr = {
      ...incoming,
      issueId: null,
      areaId: null,
      catcherAccountId: null,
      saveLayerId: null,
    };
    expect(decideMerge([existing], byPr)).toEqual({
      mergeIntoId: 'saved',
      reason: 'same_item_within_7d',
      needsCatcherInput: false,
    });
    expect(decideMerge([existing], { ...byPr, catcherAccountId: 'other' })).toMatchObject({
      mergeIntoId: 'saved',
      needsCatcherInput: true,
    });
    expect(decideMerge([existing], { ...byPr, occurredAt: '2026-11-30T23:59:59.999Z' })).toEqual(
      newRecord,
    );
  });

  it('rejects unrelated items, incompatible classifications and invalid dates for time-window merges', () => {
    for (const change of [
      { issueId: null, prRef: null },
      { areaId: 'orders' },
      { faultVectorId: 'tenant' },
      { occurredAt: 'invalid' },
    ]) {
      expect(decideMerge([existing], { ...incoming, ...change })).toEqual(newRecord);
    }
    expect(decideMerge([{ ...existing, occurredAt: '' }], incoming)).toEqual(newRecord);
  });

  it('prefers an exact source over a linked revert and a linked revert over an earlier issue match', () => {
    const linked = { ...existing, id: 'linked', linkedMergeCommit: 'abc' };
    const revert = { ...incoming, revertedCommit: 'abc' };
    const candidates = [existing, { ...existing, linkedMergeCommit: 'def' }, linked];
    expect(decideMerge(candidates, revert)).toEqual({
      mergeIntoId: 'linked',
      reason: 'revert_of_linked_merge',
      needsCatcherInput: false,
    });
    expect(
      decideMerge(candidates, { ...revert, sourceRef: 'jira:comment:20:1', occurredAt: 'invalid' }),
    ).toEqual({ mergeIntoId: 'saved', reason: 'shared_source_ref', needsCatcherInput: false });
  });
});

describe('specific code clues and ambiguous areas', () => {
  it('keeps path extensions intact without manufacturing endpoint matches', () => {
    const clues = extractCodeClues(
      '/src/billing.tsx:11 /src/renewal.jsx /src/queue.ts /v3/orders/',
    );
    expect(clues.filter((c) => c.kind === 'path').map((c) => c.clue)).toEqual([
      'src/billing.tsx',
      'src/renewal.jsx',
      'src/queue.ts',
    ]);
    expect(clues.filter((c) => c.kind === 'endpoint')).toEqual([
      { kind: 'endpoint', clue: '/v3/orders' },
    ]);
  });

  it('omits short frames, unstructured text and sensitive segments while retaining distinct technical clues', () => {
    const clues = extractCodeClues(
      [
        'at x (y:1) at retry (customer prose:2)',
        '/v1/password/value auth/api-key.json ' + 'x'.repeat(40) + '.ts',
        'SELECT count(*) FROM order_lines JOIN ORDER_LINES',
        '`plain` `retry_count`',
      ].join('\n'),
    );
    expect(clues).toEqual([
      { kind: 'symbol', clue: 'retry' },
      { kind: 'table', clue: 'order_lines' },
      { kind: 'table', clue: 'retry_count' },
    ]);
    expect(normalizeClue('RetryClient.run()', 'symbol')).toBe('RetryClient.run');
    expect(normalizeClue('`ORDER_LINES`', 'table')).toBe('order_lines');
  });

  it('keeps exactly 5% frequency, suppresses more common clues, and counts each match once regardless of case', () => {
    expect(clueWeight('billing', 1, 20)).toBeCloseTo(Math.log(21 / 2));
    expect(clueWeight('billing', 2, 20)).toBe(0);
    expect(clueWeight('billing', 3, 3)).toBe(0);
    const result = scoreClueOverlap(
      ['Billing', 'billing', 'Unknown', 'unmatched', 'user', 'Service/index.ts', 'orders'],
      ['BILLING', 'unknown', 'user', 'Service/index.ts', 'orders'],
      { Billing: 1, orders: 2 },
      20,
    );
    expect(result.matchedClues).toEqual([
      { clue: 'Unknown', weight: 3.0445, docCount: 0 },
      { clue: 'Billing', weight: 2.3514, docCount: 1 },
    ]);
    expect(result.score).toBeCloseTo(Math.log(21) + Math.log(21 / 2), 4);
  });

  it('asks for a tiebreaker on two equal name matches, ignoring names with no meaningful tokens', () => {
    const candidates = ['billing retry', 'billing refunds', '-'].map((name) => ({
      id: name,
      name,
      paths: [],
      historicalClues: [],
    }));
    const params = {
      text: 'Billing',
      extractedClues: [],
      candidates,
      clueDocCounts: {},
      totalSources: 20,
    };
    const tie = inferAreaDeterministic(params);
    expect(tie.needsLlmTiebreaker).toBe(true);
    expect(tie.reason).toContain('name similarity');
    expect(tie.alternatives.map((c) => c.score)).toEqual([1.25, 0]);
    const resolved = inferAreaDeterministic({
      ...params,
      extractedClues: ['src/RefundsClient.ts'],
    });
    expect(resolved.best?.id).toBe('billing refunds');
    expect(resolved.needsLlmTiebreaker).toBe(false);
  });

  it('does not add a prefix bonus when the whole path already matches a rare clue', () => {
    const clue = 'src/charge.ts';
    const result = inferAreaDeterministic({
      text: '',
      extractedClues: [clue],
      clueDocCounts: { [clue]: 1 },
      totalSources: 20,
      candidates: [{ id: 'b', name: 'billing', paths: ['s*', clue], historicalClues: [] }],
    });
    expect(result.best).toMatchObject({ score: 2.3514, matchedClues: [clue] });
  });
});
