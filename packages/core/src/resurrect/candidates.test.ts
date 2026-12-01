/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { LOREM, linkOf, pageOf, probeOf } from '../autopsy/fixtures.test-util.js';
import { NecroConfig } from '../config/schema.js';
import type { PageContent } from '../model/types.js';
import type { HttpClient, Search, SearchHit, SearchOptions } from '../providers/types.js';
import { findCandidates } from './candidates.js';

const config = NecroConfig.parse({});
const link = linkOf({
  docUrl: 'https://docs.a.example/old/x',
  rawUrl: 'https://docs.a.example/old/x',
  linkText: 'The X',
});
const archived = pageOf('Old X | Docs', ['X'], LOREM);
const PAGE = pageOf('New X | Docs', ['X'], LOREM + ' It also has a new section about plugins.');
const hit = (url: string): SearchHit => ({ url, title: 'T', score: 0.9 });

function fakes(
  opts: {
    byScope?: SearchHit[][];
    pages?: Record<string, PageContent>;
    probePages?: Record<string, PageContent>;
  } = {},
) {
  const searches: { q: string; o: SearchOptions }[] = [];
  const extracts: string[][] = [];
  const probed: string[] = [];
  let scope = 0;
  const search: Search = {
    async search(q, o) {
      searches.push({ q, o });
      return opts.byScope?.[scope++] ?? [];
    },
    async extract(urls) {
      extracts.push(urls);
      return Object.fromEntries(
        urls.filter((u) => opts.pages?.[u]).map((u) => [u, opts.pages![u]!]),
      );
    },
  };
  const http: HttpClient = {
    async get(url) {
      probed.push(url);
      const page = opts.probePages?.[url];
      return {
        docUrl: url,
        ok: page !== undefined,
        redirectChain: [],
        bodyTruncated: false,
        ...(page ? { page } : {}),
        elapsedMs: 1,
        fromCache: false,
      };
    },
  };
  return { search, http, searches, extracts, probed };
}

describe('findCandidates', () => {
  it('searches host, then registrable domain, then everywhere, stopping at the first scope with usable hits', async () => {
    const f = fakes({
      byScope: [[], [hit('https://a.example/new/x')]],
      pages: { 'https://a.example/new/x': PAGE },
    });
    const r = await findCandidates(f, link, probeOf({ ok: false, status: 404 }), archived, config);
    expect(f.searches.map((s) => s.o.includeDomains)).toEqual([['docs.a.example'], ['a.example']]);
    expect(f.searches[0]).toMatchObject({ q: 'Old X | Docs', o: { maxResults: 5 } });
    expect(r.candidates).toEqual([
      { url: 'https://a.example/new/x', source: 'search', searchRank: 1, page: PAGE },
    ]);
    expect(r.weakQuery).toBe(false);
    expect(r.searched).toBe(true);
  });

  it('excludes the original URL, duplicates and archive.org hits, and caps the set', async () => {
    const urls = Array.from({ length: 8 }, (_, i) => `https://a.example/p${i}`);
    const f = fakes({
      byScope: [
        [
          hit(link.docUrl),
          hit('https://web.archive.org/web/2020/x'),
          hit(urls[0]!),
          hit(urls[0]!),
          ...urls.slice(1).map(hit),
        ],
      ],
      pages: Object.fromEntries(urls.map((u) => [u, PAGE])),
    });
    const r = await findCandidates(f, link, undefined, archived, config);
    expect(r.candidates.map((c) => c.url)).toEqual(urls.slice(0, 5));
    expect(r.candidates.map((c) => c.searchRank)).toEqual([3, 5, 6, 7, 8]);
    expect(f.extracts[0]).toEqual(urls.slice(0, 5));
  });

  it('normalizes hit URLs, stripping tracking parameters and fragments', async () => {
    const f = fakes({
      byScope: [[hit('https://A.example/p?utm_source=x#frag')]],
      pages: { 'https://a.example/p': PAGE },
    });
    expect((await findCandidates(f, link, undefined, archived, config)).candidates[0]!.url).toBe(
      'https://a.example/p',
    );
  });

  it('uses the redirect target as a candidate, with the page the probe already read', async () => {
    const probe = probeOf({
      docUrl: link.docUrl,
      finalUrl: 'https://docs.a.example/new/x',
      redirectChain: [link.docUrl, 'https://docs.a.example/new/x'],
      page: PAGE,
    });
    const r = await findCandidates({ http: fakes().http }, link, probe, archived, config);
    expect(r.candidates).toEqual([
      { url: 'https://docs.a.example/new/x', source: 'redirect', page: PAGE },
    ]);
  });

  it.each([
    ['site root', 'https://docs.a.example/'],
    ['the original', link.docUrl],
  ])('does not use a redirect to %s', async (_n, finalUrl) => {
    const r = await findCandidates(
      { http: fakes().http },
      link,
      probeOf({ docUrl: link.docUrl, finalUrl, page: PAGE }),
      archived,
      config,
    );
    expect(r.candidates).toEqual([]);
  });

  it('drops a redirect target that looks parked', async () => {
    const parked = pageOf('x - This domain is for sale', [], 'Buy this domain. ' + LOREM);
    const probe = probeOf({
      docUrl: link.docUrl,
      finalUrl: 'https://docs.a.example/lander',
      page: parked,
    });
    expect(
      (await findCandidates({ http: fakes().http }, link, probe, archived, config)).candidates,
    ).toEqual([]);
  });

  it('drops search candidates that look like error pages', async () => {
    const err = pageOf('Page Not Found', [], 'Sorry, the page does not exist.');
    const f = fakes({
      byScope: [[hit('https://a.example/e')]],
      pages: { 'https://a.example/e': err },
    });
    expect((await findCandidates(f, link, undefined, archived, config)).candidates).toEqual([]);
  });

  it('falls back to a direct probe when extract has nothing (requirement 6.4)', async () => {
    const f = fakes({
      byScope: [[hit('https://a.example/n')]],
      probePages: { 'https://a.example/n': PAGE },
    });
    const r = await findCandidates(f, link, undefined, archived, config);
    expect(f.probed).toEqual(['https://a.example/n']);
    expect(r.candidates[0]!.page).toEqual(PAGE);
  });

  it('drops a candidate nothing can read', async () => {
    const f = fakes({ byScope: [[hit('https://a.example/n')]] });
    expect((await findCandidates(f, link, undefined, archived, config)).candidates).toEqual([]);
  });

  it('probes for headings when the link has a fragment and extract gave none', async () => {
    const flat = { ...PAGE, headings: [] };
    const f = fakes({
      byScope: [[hit('https://a.example/n')]],
      pages: { 'https://a.example/n': flat },
      probePages: { 'https://a.example/n': PAGE },
    });
    const r = await findCandidates(f, { ...link, fragment: 'sec' }, undefined, archived, config);
    expect(r.candidates[0]!.page!.headings).toEqual(PAGE.headings);
    expect(r.candidates[0]!.page!.mainText).toBe(PAGE.mainText);
  });

  it('builds a weak query from the link text when there is no archived page', async () => {
    const f = fakes({ byScope: [[]] });
    const r = await findCandidates(f, link, undefined, undefined, config);
    expect(f.searches[0]!.q).toBe('The X');
    expect(r.weakQuery).toBe(true);
  });

  it('does not search when nothing can form a query', async () => {
    const f = fakes();
    const r = await findCandidates(f, linkOf(), undefined, undefined, config);
    expect(f.searches).toHaveLength(0);
    expect(r.searched).toBe(false);
  });

  it('runs degraded without a search provider: redirect only, nothing thrown', async () => {
    const probe = probeOf({
      docUrl: link.docUrl,
      finalUrl: 'https://docs.a.example/new/x',
      page: PAGE,
    });
    const r = await findCandidates({ http: fakes().http }, link, probe, archived, config);
    expect(r.searched).toBe(false);
    expect(r.candidates).toHaveLength(1);
  });

  it('records a provider failure instead of throwing', async () => {
    const search: Search = {
      search: () => Promise.reject(new Error('boom')),
      extract: () => Promise.resolve({}),
    };
    const r = await findCandidates(
      { http: fakes().http, search },
      link,
      undefined,
      archived,
      config,
    );
    expect(r.candidates).toEqual([]);
    expect(r.errors).toEqual(['search: boom']);
  });
});
