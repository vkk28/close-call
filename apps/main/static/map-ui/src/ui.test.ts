import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scaleBand, scaleLinear } from 'd3-scale';
import { aggregateDefenseMap } from '@close-call/core';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');

function readAllUiSources(): string {
  const dirs = [
    path.join(REPO_ROOT, 'apps/main/static/map-ui/src'),
    path.join(REPO_ROOT, 'apps/main/src/frontend'),
    path.join(REPO_ROOT, 'apps/bitbucket/src/frontend'),
    path.join(REPO_ROOT, 'packages/contracts/src'),
    path.join(REPO_ROOT, 'packages/core/src'),
  ];
  const chunks: string[] = [];
  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'dist' || entry.name === 'build' || entry.name === 'node_modules') continue;
        walk(full);
      } else if (/\.(ts|tsx|css)$/.test(entry.name) && !entry.name.includes('.test.')) {
        chunks.push(fs.readFileSync(full, 'utf8'));
      }
    }
  }
  for (const d of dirs) walk(d);
  return chunks.join('\n');
}

describe('M7 UI standards, exact copy, accessibility, and 60-case performance', () => {
  it('builds defense map model and D3 SVG scales for 60 close calls well under 1 second', () => {
    const layers = [
      { id: 'l-tests', projectId: 'PERF', keyName: 'tests', name: 'Automated tests', ordinal: 1, kind: 'automated' as const, active: true },
      { id: 'l-ci', projectId: 'PERF', keyName: 'ci', name: 'CI', ordinal: 2, kind: 'automated' as const, active: true },
      { id: 'l-ai', projectId: 'PERF', keyName: 'ai_review', name: 'AI review', ordinal: 3, kind: 'ai' as const, active: true },
      { id: 'l-human', projectId: 'PERF', keyName: 'human_review', name: 'Human review', ordinal: 4, kind: 'human' as const, active: true },
      { id: 'l-staging', projectId: 'PERF', keyName: 'staging', name: 'Staging', ordinal: 5, kind: 'operational' as const, active: true },
    ];
    const faultVectors = [
      { id: 'fv-retry', projectId: 'PERF', keyName: 'retry', name: 'Retry & idempotency', ordinal: 1, active: true },
      { id: 'fv-auth', projectId: 'PERF', keyName: 'auth', name: 'Auth & tenant boundaries', ordinal: 2, active: true },
      { id: 'fv-state', projectId: 'PERF', keyName: 'state', name: 'State & ordering', ordinal: 3, active: true },
      { id: 'fv-schema', projectId: 'PERF', keyName: 'schema', name: 'Schema & migrations', ordinal: 4, active: true },
      { id: 'fv-bounds', projectId: 'PERF', keyName: 'bounds', name: 'Date, time & bounds', ordinal: 5, active: true },
    ];

    const closeCalls = Array.from({ length: 60 }, (_, idx) => {
      const fv = faultVectors[idx % faultVectors.length]!;
      const saveLayer = layers[(idx % 3) + 2]!;
      return {
        id: `cc-${idx}`,
        areaId: 'area-1',
        faultVectorId: fv.id,
        impactClass: 'customer',
        saveLayerId: saveLayer.id,
        path: [
          ...layers
            .filter((l) => l.ordinal < saveLayer.ordinal)
            .map((l) => ({ layerId: l.id, outcome: 'passed' as const })),
          { layerId: saveLayer.id, outcome: 'stopped' as const },
        ],
        agentAuthored: idx % 3 === 0,
        aiReviewPassed: true,
        catcherKey: idx % 2 === 0 ? 'acct-1' : `acct-${(idx % 5) + 2}`,
        catcherName: idx % 2 === 0 ? 'Reviewer A' : `Reviewer ${(idx % 5) + 2}`,
        catcherHidden: false,
        confidential: false,
        isDemo: false,
        demoCatcherName: null,
      };
    });

    const t0 = performance.now();
    const model = aggregateDefenseMap({
      projectId: 'PERF',
      areaId: null,
      areaName: null,
      windowDays: 90,
      minCellCount: 3,
      minMapCount: 5,
      concentrationThreshold: 0.6,
      layers,
      faultVectors,
      closeCalls,
      escapes: [
        { id: 'esc-1', areaId: 'area-1', faultVectorId: 'fv-retry', hasForeshadowing: true, isDemo: false },
      ],
      holes: [],
      protectionLostCards: [],
      restrictedCount: 0,
      viewerInTeam: true,
      graphUnavailable: false,
    });

    // Compute exact SVG geometry scales used by DefenseMapSvg
    const xScale = scaleBand<string>()
      .domain(model.slices.map((s) => s.layerId))
      .range([178, 800]);
    const yScale = scaleBand<string>()
      .domain(model.lanes.map((l) => l.faultVectorId))
      .range([52, 420]);
    const beamScale = scaleLinear()
      .domain([1, Math.max(1, ...model.beams.map((b) => b.count))])
      .range([2.5, 16]);

    for (const c of model.cells) {
      expect(xScale(c.layerId)).toBeTypeOf('number');
      expect(yScale(c.faultVectorId)).toBeTypeOf('number');
    }
    for (const b of model.beams) {
      expect(beamScale(b.count)).toBeGreaterThanOrEqual(2.5);
    }

    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(1000);
    expect(model.totals.recordedCloseCalls).toBe(60);
    expect(model.totals.escapes).toBe(1);
    expect(JSON.stringify(model).length).toBeLessThan(100 * 1024);
  });

  it('includes every exact required product copy string from docs/ui/copy.md', () => {
    const corpus = readAllUiSources();
    const required = [
      'From cited docs and records',
      'No matching safeguard found in the records checked.',
      'No fix proposed',
      'Draft assessment',
      'too few to size',
      'Not enough data yet',
      '1 close call from a restricted source',
      'Recorded close calls',
      'First spotted by',
      'No challenge recorded yet',
      'Attested',
      'CI-confirmed',
      'Demo data',
      'Recorded run',
      'Sample exercise: built-in model, not your code',
      'Compare runs',
      'Open repair',
      'View recorded repair',
      'How to rerun in Bitbucket',
      'Visible only to you until confirmed',
      'Counts recorded close calls only. Silent catches by tests and CI are undercounted.',
    ];
    for (const phrase of required) {
      expect(corpus, `Missing exact copy string: ${phrase}`).toContain(phrase);
    }
    expect(
      corpus.includes("Couldn't check the Teamwork Graph; used Jira data.") ||
        corpus.includes('Couldn&apos;t check the Teamwork Graph; used Jira data.'),
    ).toBe(true);
  });

  it('respects WCAG focus outlines, reduced motion, and transition timing <= 150ms in styles.css', () => {
    const css = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/main/static/map-ui/src/styles.css'),
      'utf8',
    );
    expect(css).toContain(':focus-visible');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    const msMatches = [...css.matchAll(/(\d+)ms\b/g)].map((m) => Number(m[1]));
    for (const ms of msMatches) {
      expect(ms).toBeLessThanOrEqual(150);
    }
  });
});
