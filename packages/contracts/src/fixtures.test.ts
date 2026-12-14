import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ActionPreflightAuditDiffInputSchema,
  ActionStartFireDrillInputSchema,
  BridgeEnvelopeSchema,
  CallbackInboxResponseSchema,
  ConfirmCloseCallInputSchema,
  GadgetSummarySchema,
  GetIssueCloseCallsResponseSchema,
  HoleDetailSchema,
  MacroMapResponseSchema,
  MapModelSchema,
  PageCloseCallsResponseSchema,
  ReportCloseCallInputSchema,
  SampleExerciseInputSchema,
  SampleExerciseResultSchema,
} from './index.js';

const FIXTURES_DIR = path.resolve(import.meta.dirname, '../fixtures/ui');

function loadFixture(name: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8'));
}

describe('Contract fixtures & negative schema checks', () => {
  it('validates every UI JSON fixture across populated and edge states', () => {
    expect(
      GetIssueCloseCallsResponseSchema.safeParse(loadFixture('issue-panel.populated.json')).success,
    ).toBe(true);
    expect(
      GetIssueCloseCallsResponseSchema.safeParse(loadFixture('issue-panel.empty-and-restricted.json')).success,
    ).toBe(true);
    expect(
      MapModelSchema.safeParse(loadFixture('defense-map.populated.json')).success,
    ).toBe(true);
    expect(
      MapModelSchema.safeParse(loadFixture('defense-map.not-enough-data.json')).success,
    ).toBe(true);
    expect(
      CallbackInboxResponseSchema.safeParse(loadFixture('callback-inbox.populated.json')).success,
    ).toBe(true);
    expect(
      CallbackInboxResponseSchema.safeParse(loadFixture('callback-inbox.disputed-and-recheck.json')).success,
    ).toBe(true);
    expect(
      HoleDetailSchema.safeParse(loadFixture('hole-detail.populated.json')).success,
    ).toBe(true);
    expect(
      SampleExerciseResultSchema.safeParse(loadFixture('sample-exercise.aab.json')).success,
    ).toBe(true);
    expect(
      SampleExerciseResultSchema.safeParse(loadFixture('sample-exercise.aaa.json')).success,
    ).toBe(true);
    expect(
      GadgetSummarySchema.safeParse(loadFixture('gadget-summary.populated.json')).success,
    ).toBe(true);
    expect(
      MacroMapResponseSchema.safeParse(loadFixture('macro-checklist.populated.json')).success,
    ).toBe(true);
    expect(
      PageCloseCallsResponseSchema.safeParse(loadFixture('confluence-byline.populated.json')).success,
    ).toBe(true);
  });

  it('rejects malformed payloads across every contract group', () => {
    expect(MapModelSchema.safeParse({ projectId: 123 }).success).toBe(false);
    expect(SampleExerciseResultSchema.safeParse({ label: 'Wrong label', sequence: ['foo'] }).success).toBe(false);
    expect(SampleExerciseInputSchema.safeParse({ sequence: ['def hack(): pass'] }).success).toBe(false);
    expect(BridgeEnvelopeSchema.safeParse({ type: 'unknown.type', payload: {} }).success).toBe(false);
    expect(CallbackInboxResponseSchema.safeParse({ projectId: 'REF', callbacks: 'bad' }).success).toBe(false);
    expect(ConfirmCloseCallInputSchema.safeParse({ closeCallId: '' }).success).toBe(false);
    expect(ReportCloseCallInputSchema.safeParse({ projectId: '', consequence: '' }).success).toBe(false);
    expect(ActionStartFireDrillInputSchema.safeParse({ repo: '', baseRevision: '' }).success).toBe(false);
    expect(ActionPreflightAuditDiffInputSchema.safeParse({ files: '[]', diffExcerpt: 'x'.repeat(25000) }).success).toBe(false);
    expect(HoleDetailSchema.safeParse({ id: 'h1', safeguards: 'not-an-array' }).success).toBe(false);
    expect(MacroMapResponseSchema.safeParse({ mode: 'invalid' }).success).toBe(false);
    expect(PageCloseCallsResponseSchema.safeParse({ pageId: 42 }).success).toBe(false);
  });
});
