/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import type { ProbeResult } from '../model/types.js';
import type { FetchLike } from '../probe/client.js';
import {
  ArchiveUnavailableError,
  createWaybackArchive,
  pickNearest,
  snapshotFor,
  waybackTimestamp,
} from './archive-wayback.js';
import type { HttpClient } from './types.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const cdx = (...rows: [string, string][]) => [
  ['timestamp', 'statuscode', 'mimetype'],
  ...rows.map(([t, s]) => [t, s, 'text/html']),
];

function setup(handler: (url: URL) => Response | Promise<Response>, page?: ProbeResult) {
  const urls: URL[] = [];
  const fetch: FetchLike = async (u) => {
    const url = new URL(u);
    urls.push(url);
    return handler(url);
  };
  const fetched: string[] = [];
  const http: HttpClient = {
    get: async (u) => {
      fetched.push(u);
      return (
        page ?? {
          docUrl: u,
          ok: false,
          redirectChain: [],
          bodyTruncated: false,
          elapsedMs: 1,
          fromCache: false,
        }
      );
    },
  };
  return { archive: createWaybackArchive({ fetch, http, userAgent: 'ua/1' }), urls, fetched };
}

describe('waybackTimestamp', () => {
  it('formats UTC as 14 digits', () => {
    expect(waybackTimestamp(new Date('2019-03-12T10:00:05+02:00'))).toBe('20190312080005');
  });
});

describe('pickNearest', () => {
  const rows = [
    { timestamp: '20190101000000', status: 200 },
    { timestamp: '20190320000000', status: 200 },
    { timestamp: '20190321000000', status: 404 },
    { timestamp: '20200101000000', status: 200 },
  ];
  it('picks the closest 200 capture', () => {
    expect(pickNearest(rows, '20190321000000')?.timestamp).toBe('20190320000000');
  });
  it('picks the first when there is no target', () => {
    expect(pickNearest(rows)?.timestamp).toBe('20190101000000');
  });
  it('is undefined when nothing is 200', () => {
    expect(pickNearest([{ timestamp: '20190101000000', status: 404 }])).toBeUndefined();
  });
});

describe('snapshotFor', () => {
  it('keeps the plain URL for people and the id_ URL for comparison', () => {
    expect(snapshotFor('https://a.example/x', '20190320000000')).toEqual({
      url: 'https://web.archive.org/web/20190320000000/https://a.example/x',
      rawUrl: 'https://web.archive.org/web/20190320000000id_/https://a.example/x',
      timestamp: '20190320000000',
      status: 200,
    });
  });
});

describe('nearest', () => {
  it('queries CDX for 200 HTML captures closest to the date', async () => {
    const s = setup(() => json(cdx(['20190320083000', '200'])));
    const snap = await s.archive.nearest(
      'http://wiki.example.invalid/x',
      new Date('2019-03-12T10:00:00Z'),
    );
    expect(snap?.timestamp).toBe('20190320083000');
    const q = s.urls[0]!;
    expect(q.origin + q.pathname).toBe('https://web.archive.org/cdx/search/cdx');
    expect(q.searchParams.get('url')).toBe('http://wiki.example.invalid/x');
    expect(q.searchParams.get('sort')).toBe('closest');
    expect(q.searchParams.get('closest')).toBe('20190312100000');
    expect(q.searchParams.getAll('filter')).toEqual(['statuscode:200', 'mimetype:text/html']);
  });

  it('asks for the oldest capture when the added date is unknown', async () => {
    const s = setup(() => json(cdx(['20150101000000', '200'])));
    await s.archive.nearest('https://a.example/');
    expect(s.urls[0]!.searchParams.has('closest')).toBe(false);
    expect(s.urls[0]!.searchParams.has('sort')).toBe(false);
  });

  it('falls back to the availability API when CDX has nothing', async () => {
    const s = setup((u) =>
      u.pathname.includes('cdx')
        ? json([])
        : json({
            archived_snapshots: {
              closest: { available: true, timestamp: '20190401000000', status: '200' },
            },
          }),
    );
    const snap = await s.archive.nearest('https://a.example/', new Date('2019-04-01T00:00:00Z'));
    expect(snap?.timestamp).toBe('20190401000000');
    expect(s.urls.map((u) => u.hostname)).toEqual(['web.archive.org', 'archive.org']);
    expect(s.urls[1]!.searchParams.get('timestamp')).toBe('20190401000000');
  });

  it('treats an empty CDX body as no captures', async () => {
    const s = setup((u) =>
      u.pathname.includes('cdx') ? new Response('') : json({ archived_snapshots: {} }),
    );
    expect(await s.archive.nearest('https://a.example/')).toBeNull();
  });

  it('returns null when neither source has a capture', async () => {
    const s = setup(() => json({ archived_snapshots: {} }));
    expect(await s.archive.nearest('https://a.example/')).toBeNull();
  });

  it('rejects a non-200 availability result', async () => {
    const s = setup((u) =>
      u.pathname.includes('cdx')
        ? json([])
        : json({
            archived_snapshots: {
              closest: { available: true, timestamp: '20190401000000', status: '404' },
            },
          }),
    );
    expect(await s.archive.nearest('https://a.example/')).toBeNull();
  });

  it('throws on a transient failure so the cache does not store "no snapshot"', async () => {
    const s = setup(() => new Response('', { status: 503 }));
    await expect(s.archive.nearest('https://a.example/')).rejects.toBeInstanceOf(
      ArchiveUnavailableError,
    );
  });

  it('throws on a network error', async () => {
    const archive = createWaybackArchive({
      fetch: () => Promise.reject(new TypeError('fetch failed')),
      http: { get: () => Promise.reject(new Error('unused')) },
      userAgent: 'ua',
    });
    await expect(archive.nearest('https://a.example/')).rejects.toBeInstanceOf(
      ArchiveUnavailableError,
    );
  });

  it('recovers via availability when CDX is down', async () => {
    const s = setup((u) =>
      u.pathname.includes('cdx')
        ? new Response('', { status: 502 })
        : json({
            archived_snapshots: {
              closest: { available: true, timestamp: '20190401000000', status: '200' },
            },
          }),
    );
    expect((await s.archive.nearest('https://a.example/'))?.timestamp).toBe('20190401000000');
  });
});

describe('fetchSnapshot', () => {
  const okResult = (page: ProbeResult['page']): ProbeResult => ({
    docUrl: 'x',
    ok: true,
    status: 200,
    redirectChain: [],
    bodyTruncated: false,
    ...(page ? { page } : {}),
    elapsedMs: 1,
    fromCache: false,
  });

  it('reads the id_ URL, never the plain one', async () => {
    const page = { title: 'T', headings: [], mainText: 'body', textLength: 4 };
    const s = setup(() => json([]), okResult(page));
    const snap = snapshotFor('https://a.example/x', '20190320000000');
    expect(await s.archive.fetchSnapshot(snap)).toEqual(page);
    expect(s.fetched).toEqual([snap.rawUrl]);
    expect(s.fetched[0]).toMatch(/\/\d{14}id_\//);
  });

  it('returns null when the snapshot cannot be read', async () => {
    const s = setup(() => json([]));
    expect(
      await s.archive.fetchSnapshot(snapshotFor('https://a.example/x', '20190320000000')),
    ).toBeNull();
  });
});
