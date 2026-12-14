import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchedSourceDoc } from '@close-call/core';
import { fetchExposureSourceAsUser } from '../platform/exposureSource';
import { readQuestion, sourceRecord, storeQuestion } from './exposureRecords';

const requests = vi.hoisted(() => ({ requestJira: vi.fn(), requestConfluence: vi.fn() }));
vi.mock('@forge/api', () => ({
  default: { asUser: () => requests },
  route: (strings: TemplateStringsArray, ...values: string[]) => String.raw(strings, ...values),
}));

const page: FetchedSourceDoc = {
  sourceRef: 'confluence:page:44',
  title: 'Private policy',
  bodyText: 'Policy: <b>Split</b>   shipments require one capture each.',
  version: 2,
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const issue: FetchedSourceDoc = {
  sourceRef: 'jira:issue:19',
  title: 'PAY-4: Record details',
  bodyText: 'Record details\nA single retry is safe.',
  version: null,
  updatedAt: null,
};
const sources = new Map([page, issue].map((doc) => [doc.sourceRef, doc]));
const visible = { [page.sourceRef]: true, [issue.sourceRef]: true };
const answer = {
  verdict: 'yes',
  explanation: 'Model narrative',
  openQuestion: 'Model question',
  citations: [
    { sourceRef: issue.sourceRef, title: issue.title, quote: 'A single retry is safe.' },
    { sourceRef: page.sourceRef, title: page.title, quote: 'Split shipments' },
  ],
};

describe('Exposure citation storage and reconstruction', () => {
  it('persists metadata and locators only, restoring exact and normalized excerpts from current records', () => {
    const stored = storeQuestion(answer, sources);
    expect(sourceRecord(page)).toEqual({
      sourceRef: page.sourceRef,
      version: page.version,
      updatedAt: page.updatedAt,
    });
    expect(stored).toEqual({
      verdict: 'yes',
      citations: [
        {
          sourceRef: issue.sourceRef,
          version: null,
          hash: expect.stringMatching(/^[a-f0-9]{64}$/),
          start: 15,
          length: 23,
          normalized: false,
        },
        {
          sourceRef: page.sourceRef,
          version: 2,
          hash: expect.stringMatching(/^[a-f0-9]{64}$/),
          start: 8,
          length: 15,
          normalized: true,
        },
      ],
    });
    const restored = readQuestion(stored, 'applies', sources, visible);
    expect(restored).toMatchObject({
      verdict: 'yes',
      openQuestion: null,
      citations: [
        { quote: 'A single retry is safe.', title: issue.title },
        { quote: 'split shipments', title: page.title },
      ],
    });
    expect(restored?.explanation).not.toBe(answer.explanation);
  });

  it('withholds the whole verdict when even the final source is hidden or unavailable', () => {
    const stored = storeQuestion(answer, sources);
    const missing = new Map(sources);
    missing.delete(page.sourceRef);
    for (const result of [
      readQuestion(stored, 'applies', sources, { ...visible, [page.sourceRef]: false }),
      readQuestion(stored, 'applies', missing, visible),
    ]) {
      expect(result).toMatchObject({
        verdict: 'unknown',
        citations: [],
        hiddenDueToPermissions: true,
        openQuestion: null,
      });
      expect(JSON.stringify(result)).not.toMatch(/Policy|Model|retry|shipments|44|19/i);
    }
  });

  it.each([
    { ...page, version: 3 },
    { ...page, bodyText: page.bodyText + ' Another rule.' },
    { ...page, sourceRef: 'confluence:page:99' },
  ])('requires reassessment when source identity, version or content changes ($sourceRef, $version)', (doc) => {
    const changed = new Map(sources).set(page.sourceRef, doc);
    expect(readQuestion(storeQuestion(answer, sources), 'applies', changed, visible)).toMatchObject({
      verdict: 'unknown',
      citations: [],
      hiddenDueToPermissions: false,
    });
  });

  it('rejects legacy excerpts even when the source is readable and the quoted text still matches', () => {
    const legacy = JSON.parse(JSON.stringify(answer));
    const result = readQuestion(legacy, 'applies', sources, visible);
    expect(result).toMatchObject({ verdict: 'unknown', citations: [], hiddenDueToPermissions: false });
    expect(JSON.stringify(result)).not.toMatch(/Model|retry|shipments/i);
  });

  it('rejects absent or fabricated sources before storing a verdict', () => {
    expect(() => storeQuestion(answer, new Map())).toThrow('Citation source missing.');
    const fabricated = { sourceRef: issue.sourceRef, quote: 'Unrelated private text' };
    expect(() => storeQuestion({ ...answer, citations: [fabricated] }, sources)).toThrow(
      'Citation no longer matches.',
    );
  });

  it('never promotes an uncited verdict, but preserves the absence of a proposed fix', () => {
    expect(readQuestion({ verdict: 'fits', citations: [] }, 'fit', sources, visible)).toMatchObject({
      verdict: 'unknown',
      openQuestion: expect.stringContaining('legitimate cases'),
    });
    expect(readQuestion({ verdict: 'no_fix_proposed', citations: [] }, 'fit', sources, visible)).toMatchObject({
      verdict: 'no_fix_proposed',
      openQuestion: null,
    });
  });
});

describe('Viewer-time exposure source reads', () => {
  beforeEach(() => vi.resetAllMocks());

  it('uses viewer access, extracts ADF and storage text, and observes the original snapshot limits', async () => {
    requests.requestJira.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '19',
        key: 'PAY-4',
        fields: {
          summary: 'Record details',
          description: { type: 'doc', content: [{ type: 'text', text: 'A single retry is safe.' }] },
        },
      }),
    });
    requests.requestConfluence.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '44',
        title: page.title,
        version: { number: page.version, createdAt: page.updatedAt },
        body: { storage: { value: '<p>Terms &amp; conditions</p>' + 'a'.repeat(6000) } },
      }),
    });
    expect(await fetchExposureSourceAsUser(issue.sourceRef)).toEqual(issue);
    expect(requests.requestJira).toHaveBeenCalledWith('/rest/api/3/issue/19?fields=summary,description');
    const fetched = await fetchExposureSourceAsUser(page.sourceRef);
    expect(fetched).toMatchObject({ ...sourceRecord(page), title: page.title });
    expect(fetched?.bodyText).toMatch(/^Terms & conditions a/);
    expect(fetched?.bodyText).toHaveLength(6000);
    expect(requests.requestConfluence).toHaveBeenCalledWith('/wiki/api/v2/pages/44?body-format=storage');
  });

  it('fails closed on unsupported references, denied access, wrong record IDs and network failures', async () => {
    expect(await fetchExposureSourceAsUser('jira:issue:19?fields=*all')).toBeNull();
    expect(await fetchExposureSourceAsUser('confluence:page:44/version')).toBeNull();
    expect(requests.requestJira).not.toHaveBeenCalled();
    expect(requests.requestConfluence).not.toHaveBeenCalled();
    requests.requestJira.mockResolvedValueOnce({ ok: false, status: 403 });
    requests.requestJira.mockRejectedValueOnce(new Error('transient failure'));
    requests.requestConfluence.mockResolvedValueOnce({ ok: true, json: async () => ({ id: '11' }) });
    expect(await fetchExposureSourceAsUser(issue.sourceRef)).toBeNull();
    expect(await fetchExposureSourceAsUser(issue.sourceRef)).toBeNull();
    expect(await fetchExposureSourceAsUser(page.sourceRef)).toBeNull();
  });
});
