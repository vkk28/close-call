import { expect, it } from 'vitest';
import { createTestDb } from '../test-utils/sqliteTestDb';
import { createDrillService } from './drillService';

it('keeps free-form excerpts out of SQL and accepts only one concurrent completion', async () => {
  const handle = await createTestDb();
  try {
    const drills = createDrillService(handle.db);
    const challenge = await drills.proposeChallenge('actor', {
      holeId: 'test-hole',
      scope: { repoRef: 'ws/repo', paths: [] },
      versions: [
        { key: 'original', expect: 'fail', intendedTests: ['a'] },
        { key: 'overcorrection', expect: 'fail', intendedTests: ['b'] },
        { key: 'corrected', expect: 'pass', intendedTests: [] },
      ],
      examples: [],
    });
    const { token } = await drills.startFireDrill('actor', {
      repo: 'ws/repo', baseRevision: 'abc123', challengeId: challenge.id,
    });
    const test = { testsSelected: ['a', 'b'], excerpt: 'sensitive example assertion output' };
    const resultsJson = JSON.stringify({
      original: { ...test, outcome: 'fail', failedTests: ['a'] },
      overcorrection: { ...test, outcome: 'fail', failedTests: ['b'] },
      corrected: { ...test, outcome: 'pass', failedTests: [] },
    });
    const complete = () => drills.completeFireDrill('actor', { token, path: 'local', commit: 'abc123', resultsJson });
    const receipts = await Promise.all([complete(), complete()]);
    expect(receipts.filter((result) => result.idempotentReplay)).toHaveLength(1);
    expect(receipts.every((result) => result.outcome === 'demonstrated')).toBe(true);
    expect(await handle.db.queryRows("SELECT * FROM replays WHERE provenance = 'attested'")).toHaveLength(1);
    expect(handle.dumpAllRowsText()).not.toContain(test.excerpt);
    expect(handle.dumpAllRowsText()).not.toContain(token);
  } finally {
    handle.close();
  }
});
