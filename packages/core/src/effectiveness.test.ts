import { describe, expect, it } from 'vitest';
import {
  buildProtectionEffectiveness,
  type EffectivenessCloseCallInput,
  type EffectivenessEvidenceInput,
  type EffectivenessHoleInput,
  type EffectivenessSafeguardInput,
} from './map/effectiveness.js';

describe('Package 9 — Protection effectiveness aggregation engine', () => {
  const NOW = '2026-12-14T12:00:00.000Z';

  it('handles empty data cleanly with explicit units and non-exclusive note', () => {
    const res = buildProtectionEffectiveness({
      projectId: 'EMPTY',
      windowDays: 90,
      nowIso: NOW,
      closeCalls: [],
      holes: [],
      safeguards: [],
      evidence: [],
    });
    expect(res.rows).toHaveLength(0);
    expect(res.recurringHumanDependentPatterns).toHaveLength(0);
    expect(res.measures.every((m) => m.count === 0)).toBe(true);
    expect(res.nonExclusiveNote).toContain('not an exclusive funnel');
  });

  it('deduplicates shared records and replay retries, supports overlapping Observed + Lost, and refuses Observed credit from replays', () => {
    const cc1: EffectivenessCloseCallInput = {
      id: 'cc1',
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      consequence: 'Duplicate payment capture on retry',
      impactClass: 'money',
      saveLayerKind: 'human',
      occurredAt: '2026-11-01T00:00:00Z',
      isDemo: false,
    };
    const cc2: EffectivenessCloseCallInput = {
      id: 'cc2',
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      consequence: 'Second retry catch in review',
      impactClass: 'money',
      saveLayerKind: 'human',
      occurredAt: '2026-11-05T00:00:00Z',
      isDemo: false,
    };
    const cc3: EffectivenessCloseCallInput = {
      id: 'cc3',
      areaName: 'inventory',
      faultVectorName: 'Stock reservation',
      consequence: 'Double stock deduction',
      impactClass: 'money',
      saveLayerKind: 'automated',
      occurredAt: '2026-11-10T00:00:00Z',
      isDemo: false,
    };
    const ccDemo: EffectivenessCloseCallInput = {
      id: 'cc_demo',
      areaName: 'demo-area',
      faultVectorName: 'Demo',
      consequence: 'Demo row',
      impactClass: 'money',
      saveLayerKind: 'human',
      occurredAt: '2026-11-12T00:00:00Z',
      isDemo: true,
    };
    const ccMinor: EffectivenessCloseCallInput = {
      id: 'cc_minor',
      areaName: 'ui',
      faultVectorName: 'Minor',
      consequence: 'Typo',
      impactClass: 'minor',
      saveLayerKind: 'human',
      occurredAt: '2026-11-12T00:00:00Z',
      isDemo: false,
    };

    const h1: EffectivenessHoleInput = {
      id: 'h1',
      closeCallId: 'cc1',
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      artifactRef: 'BILL-204',
      patchedAt: '2026-11-02T00:00:00Z',
      demonstratedAt: '2026-11-03T00:00:00Z',
      observedAt: '2026-11-10T00:00:00Z',
      createdAt: '2026-11-01T12:00:00Z',
      isDemo: false,
    };
    const h2: EffectivenessHoleInput = {
      id: 'h2',
      closeCallId: 'cc2',
      areaName: 'payment-client',
      faultVectorName: 'Retry idempotency',
      artifactRef: null,
      patchedAt: null,
      demonstratedAt: null,
      observedAt: null,
      createdAt: '2026-12-04T12:00:00Z',
      isDemo: false,
    };
    const h3: EffectivenessHoleInput = {
      id: 'h3',
      closeCallId: 'cc3',
      areaName: 'inventory',
      faultVectorName: 'Stock reservation',
      artifactRef: 'INV-12',
      patchedAt: '2026-11-11T00:00:00Z',
      demonstratedAt: null,
      observedAt: null,
      createdAt: '2026-11-11T00:00:00Z',
      isDemo: false,
    };

    const sg1: EffectivenessSafeguardInput = {
      id: 'sg1',
      holeId: 'h1',
      identifier: 'tests.test_operations::test_retry',
      status: 'protection_lost', // Historically Demonstrated AND Observed, NOW currently Lost!
      firstMissAt: '2026-12-09T12:00:00Z',
      lastCheckedAt: '2026-12-13T12:00:00Z',
    };
    const sg3: EffectivenessSafeguardInput = {
      id: 'sg3',
      holeId: 'h3',
      identifier: 'tests.test_inventory::test_res',
      status: 'needs_recheck', // Awaiting revalidation after challenge revision
      firstMissAt: null,
      lastCheckedAt: '2026-12-12T12:00:00Z',
    };

    const evidence: EffectivenessEvidenceInput[] = [
      // Repeated replay demonstrations must deduplicate to 1 demonstrated safeguard
      {
        id: 'ev1',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'demonstrated',
        provenance: 'ci_confirmed',
        ref: 'replay:1',
        recordedAt: '2026-11-03T00:00:00Z',
      },
      {
        id: 'ev2',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'demonstrated',
        provenance: 'ci_confirmed',
        ref: 'replay:2',
        recordedAt: '2026-11-04T00:00:00Z',
      },
      // Duplicate Observed deliveries on same PR ref must deduplicate to 1 catch
      {
        id: 'ev3',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'observed',
        provenance: 'test_failure',
        ref: 'bitbucket:pr:ws/repo/42:test_retry',
        recordedAt: '2026-11-10T00:00:00Z',
      },
      {
        id: 'ev3_dup',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'observed',
        provenance: 'test_failure',
        ref: 'bitbucket:pr:ws/repo/42:test_retry',
        recordedAt: '2026-11-10T00:01:00Z',
      },
      // Invalid Observed entry with replay/recorded provenance or null safeguardId MUST NOT count
      {
        id: 'ev_bad_obs1',
        holeId: 'h1',
        safeguardId: 'sg1',
        label: 'observed',
        provenance: 'ci_confirmed',
        ref: 'replay:fake',
        recordedAt: '2026-11-12T00:00:00Z',
      },
      {
        id: 'ev_bad_obs2',
        holeId: 'h1',
        safeguardId: null,
        label: 'observed',
        provenance: 'test_failure',
        ref: 'unlinked',
        recordedAt: '2026-11-12T00:00:00Z',
      },
      // Patched hole-level evidence
      {
        id: 'ev_patch_h3',
        holeId: 'h3',
        safeguardId: null,
        label: 'patched',
        provenance: 'owner_confirmed',
        ref: 'INV-12',
        recordedAt: '2026-11-11T00:00:00Z',
      },
      // Invalid demonstrated provenance (owner_confirmed cannot demonstrate)
      {
        id: 'ev_bad_demo',
        holeId: 'h3',
        safeguardId: 'sg3',
        label: 'demonstrated',
        provenance: 'owner_confirmed',
        ref: 'bad',
        recordedAt: '2026-11-12T00:00:00Z',
      },
    ];

    const res = buildProtectionEffectiveness({
      projectId: 'BILL',
      windowDays: 90,
      nowIso: NOW,
      excludeDemo: true, // Demo isolated!
      viewerInTeam: true,
      closeCalls: [cc1, cc1, cc2, cc3, ccDemo, ccMinor], // Duplicate cc1 + demo + minor
      holes: [h1, h1, h2, h3], // Duplicate h1
      safeguards: [sg1, sg1, sg3], // Duplicate sg1
      evidence: [...evidence, evidence[0]!], // Duplicate evidence id
    });

    const m = Object.fromEntries(res.measures.map((x) => [x.key, x]));
    expect(res.hasDemoData).toBe(false);
    expect(m['confirmed_close_calls']?.count).toBe(3);
    expect(m['safeguards_introduced']?.count).toBe(2);
    expect(m['independently_demonstrated']?.count).toBe(1);
    expect(m['subsequent_observed_catches']?.count).toBe(1);
    expect(m['current_losses']?.count).toBe(1);
    expect(m['awaiting_revalidation']?.count).toBe(1);
    expect(m['unverified_lessons']?.count).toBe(2); // cc2 (no safeguard) + cc3 (needs_recheck, not demonstrated)

    // Overlapping historical milestones + current loss on row 0 (prioritized first)
    expect(res.rows[0]).toMatchObject({
      safeguardId: 'sg1',
      currentStatus: 'protection_lost',
      recommendedAction: 'repair',
      unresolvedGapAgeDays: 5,
      historicalMilestones: {
        patched: true,
        demonstrated: true,
        observed: true,
        observedCatchCount: 1,
      },
    });
    // Row 1: needs_recheck -> revalidate
    expect(res.rows[1]).toMatchObject({
      safeguardId: 'sg3',
      currentStatus: 'needs_recheck',
      recommendedAction: 'revalidate',
      unresolvedGapAgeDays: 2,
    });
    // Row 2: unverified hole without safeguard -> verify
    expect(res.rows[2]).toMatchObject({
      holeId: 'h2',
      safeguardId: null,
      currentStatus: 'unverified',
      recommendedAction: 'verify',
      unresolvedGapAgeDays: 10,
    });

    // Recurring human-dependent pattern detected for payment-client / Retry idempotency (2/2 human stops)
    expect(res.recurringHumanDependentPatterns).toEqual([
      {
        areaName: 'payment-client',
        faultVectorName: 'Retry idempotency',
        closeCallCount: 2,
        humanStopCount: 2,
        automatedStopCount: 0,
        suppressed: false,
        suppressionNotice: null,
      },
    ]);

    // External viewer (viewerInTeam: false) triggers small-group suppression for n < 5
    const external = buildProtectionEffectiveness({
      projectId: 'BILL',
      windowDays: 90,
      nowIso: NOW,
      excludeDemo: true,
      viewerInTeam: false,
      minGroupSize: 5,
      closeCalls: [cc1, cc2],
      holes: [],
      safeguards: [],
      evidence: [],
    });
    expect(external.recurringHumanDependentPatterns[0]).toMatchObject({
      suppressed: true,
      closeCallCount: 0,
      humanStopCount: 0,
    });

    // Restoration after loss clears current_losses while keeping demonstrated and never inflating observed
    const restored = buildProtectionEffectiveness({
      projectId: 'BILL',
      windowDays: 90,
      nowIso: NOW,
      excludeDemo: true,
      closeCalls: [cc1],
      holes: [h1],
      safeguards: [{ ...sg1, status: 'protected', firstMissAt: null }],
      evidence: [evidence[0]!, evidence[1]!], // Replay demonstrations only, zero observed
    });
    const rm = Object.fromEntries(restored.measures.map((x) => [x.key, x]));
    expect(rm['current_losses']?.count).toBe(0);
    expect(rm['independently_demonstrated']?.count).toBe(1);
    expect(rm['subsequent_observed_catches']?.count).toBe(0);
    expect(restored.rows[0]?.recommendedAction).toBe('inspect');
    expect(restored.rows[0]?.unresolvedGapAgeDays).toBeNull();
  });

  it('aggregates 500 close calls and 200 holes well under 200ms', () => {
    const closeCalls: EffectivenessCloseCallInput[] = Array.from({ length: 500 }, (_, i) => ({
      id: `CC_${i}`,
      areaName: `area-${i % 5}`,
      faultVectorName: `fv-${i % 4}`,
      consequence: `Case ${i}`,
      impactClass: 'money',
      saveLayerKind: i % 3 === 0 ? 'automated' : 'human',
      occurredAt: '2026-11-15T00:00:00Z',
      isDemo: false,
    }));
    const holes: EffectivenessHoleInput[] = Array.from({ length: 200 }, (_, i) => ({
      id: `H_${i}`,
      closeCallId: `CC_${i}`,
      areaName: `area-${i % 5}`,
      faultVectorName: `fv-${i % 4}`,
      artifactRef: `BILL-${i}`,
      patchedAt: '2026-11-16T00:00:00Z',
      demonstratedAt: i % 2 === 0 ? '2026-11-17T00:00:00Z' : null,
      observedAt: null,
      createdAt: '2026-11-15T12:00:00Z',
      isDemo: false,
    }));
    const safeguards: EffectivenessSafeguardInput[] = holes.map((h, i) => ({
      id: `SG_${i}`,
      holeId: h.id,
      identifier: `test_${i}`,
      status: i % 5 === 0 ? 'protection_lost' : i % 7 === 0 ? 'needs_recheck' : 'protected',
      firstMissAt: i % 5 === 0 ? '2026-12-01T00:00:00Z' : null,
      lastCheckedAt: '2026-12-10T00:00:00Z',
    }));

    const t0 = performance.now();
    const res = buildProtectionEffectiveness({
      projectId: 'SCALE',
      windowDays: 90,
      nowIso: NOW,
      closeCalls,
      holes,
      safeguards,
      evidence: [],
    });
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(200);
    expect(res.rows).toHaveLength(200);
    expect(res.measures.find((m) => m.key === 'confirmed_close_calls')?.count).toBe(500);
    expect(res.measures.find((m) => m.key === 'current_losses')?.count).toBe(40);
  });

  it('handles hole-level evidence propagation, orphan records, demo inclusion, invalid dates, and pattern sorting', () => {
    const res = buildProtectionEffectiveness({
      projectId: 'EDGE',
      windowDays: 30,
      closeCalls: [
        {
          id: 'ccA',
          areaName: null,
          faultVectorName: null,
          consequence: 'Retry issue A',
          impactClass: 'money',
          saveLayerKind: 'operational',
          occurredAt: 'not-a-date',
          isDemo: true,
        },
        {
          id: 'ccB',
          areaName: null,
          faultVectorName: null,
          consequence: 'Retry issue B',
          impactClass: 'money',
          saveLayerKind: 'human',
          occurredAt: '2026-12-01T00:00:00Z',
          isDemo: false,
        },
        {
          id: 'ccC',
          areaName: 'alpha',
          faultVectorName: 'Timeout',
          consequence: 'Alpha timeout 1',
          impactClass: 'money',
          saveLayerKind: 'human',
          occurredAt: '2026-12-02T00:00:00Z',
          isDemo: false,
        },
        {
          id: 'ccD',
          areaName: 'alpha',
          faultVectorName: 'Timeout',
          consequence: 'Alpha timeout 2',
          impactClass: 'money',
          saveLayerKind: 'human',
          occurredAt: '2026-12-03T00:00:00Z',
          isDemo: false,
        },
        {
          id: 'ccE',
          areaName: 'ai-checked',
          faultVectorName: 'Null',
          consequence: 'Caught by AI',
          impactClass: 'money',
          saveLayerKind: 'ai',
          occurredAt: '2026-12-04T00:00:00Z',
          isDemo: false,
        },
      ],
      holes: [
        {
          id: 'hA',
          closeCallId: 'ccA',
          areaName: null,
          faultVectorName: null,
          artifactRef: null,
          patchedAt: null,
          demonstratedAt: null,
          observedAt: null,
          createdAt: 'not-a-date',
          isDemo: true,
        },
        {
          id: 'hB',
          closeCallId: 'ccB',
          areaName: null,
          faultVectorName: null,
          artifactRef: null,
          patchedAt: null,
          demonstratedAt: null,
          observedAt: null,
          createdAt: '',
          isDemo: false,
        },
        {
          id: 'h_orphan',
          closeCallId: 'cc_missing',
          areaName: 'orphan',
          faultVectorName: 'orphan',
          artifactRef: null,
          patchedAt: null,
          demonstratedAt: null,
          observedAt: null,
          createdAt: '2026-12-01T00:00:00Z',
          isDemo: false,
        },
      ],
      safeguards: [
        {
          id: 'sgA',
          holeId: 'hA',
          identifier: 'test_a',
          status: 'inconclusive',
          firstMissAt: null,
          lastCheckedAt: null,
        },
        {
          id: 'sg_orphan',
          holeId: 'h_missing',
          identifier: 'orphan',
          status: 'unverified',
          firstMissAt: null,
          lastCheckedAt: null,
        },
      ],
      evidence: [
        {
          id: 'ev_orphan',
          holeId: 'h_missing',
          safeguardId: 'sg_orphan',
          label: 'patched',
          provenance: 'owner_confirmed',
          ref: null,
          recordedAt: '2026-12-02T00:00:00Z',
        },
        {
          id: 'ev_demo_hole_level',
          holeId: 'hA',
          safeguardId: null,
          label: 'demonstrated',
          provenance: 'attested',
          ref: 'drill:1',
          recordedAt: '2026-12-02T00:00:00Z',
        },
        {
          id: 'ev_patch_sg',
          holeId: 'hA',
          safeguardId: 'sgA',
          label: 'patched',
          provenance: 'owner_confirmed',
          ref: 'EDGE-1',
          recordedAt: '2026-12-02T00:00:00Z',
        },
      ],
    });

    expect(res.hasDemoData).toBe(true);
    expect(res.rows.map((r) => r.rowId)).toEqual(['sg:sgA', 'hole:hB']);
    expect(res.rows[0]?.recommendedAction).toBe('revalidate');
    expect(res.rows[0]?.historicalMilestones).toMatchObject({ patched: true, demonstrated: true });
    expect(res.rows[0]?.unresolvedGapAgeDays).toBeNull();
    expect(res.rows[1]?.areaName).toBe('Unassigned area');
    expect(res.rows[1]?.faultVectorName).toBe('Defense gap');
    expect(res.recurringHumanDependentPatterns.map((p) => p.areaName)).toEqual([
      'alpha',
      'Unassigned area',
    ]);
  });
});
