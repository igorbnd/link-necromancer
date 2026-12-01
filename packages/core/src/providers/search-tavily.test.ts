/* eslint-disable @typescript-eslint/require-await -- fake fetch is async by contract */
import { describe, expect, it } from 'vitest';
import { createTavilySearch, pageFromText, SearchUnavailableError } from './search-tavily.js';

function fake(respond: (path: string, body: Record<string, unknown>) => Response) {
  const calls: { path: string; body: Record<string, unknown>; auth: string | null }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    calls.push({ path, body, auth: new Headers(init.headers).get('authorization') });
    return respond(path, body);
  };
  return { calls, search: createTavilySearch({ apiKey: 'tvly-secret', fetch }) };
}

describe('search', () => {
  it('sends the query, cap, domain restriction and bearer key', async () => {
    const f = fake(() =>
      Response.json({
        results: [{ url: 'https://a.example/x', title: 'T', content: 'c', score: 0.9 }],
      }),
    );
    const hits = await f.search.search('my query', {
      includeDomains: ['a.example'],
      maxResults: 5,
    });
    expect(hits).toEqual([{ url: 'https://a.example/x', title: 'T', snippet: 'c', score: 0.9 }]);
    expect(f.calls[0]).toMatchObject({
      path: '/search',
      auth: 'Bearer tvly-secret',
      body: { query: 'my query', max_results: 5, include_domains: ['a.example'] },
    });
  });
  it('omits include_domains when unrestricted', async () => {
    const f = fake(() => Response.json({ results: [] }));
    await f.search.search('q', { maxResults: 3 });
    expect(f.calls[0]!.body).not.toHaveProperty('include_domains');
  });
  it('skips results without a URL and tolerates a missing results field', async () => {
    const f = fake(() => Response.json({ results: [{ title: 'no url' }] }));
    expect(await f.search.search('q', { maxResults: 3 })).toEqual([]);
    expect(await fake(() => Response.json({})).search.search('q', { maxResults: 3 })).toEqual([]);
  });
  it('throws on an HTTP error without echoing the key', async () => {
    const f = fake(() => new Response('', { status: 401 }));
    const err = (await f.search.search('q', { maxResults: 3 }).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(SearchUnavailableError);
    expect(err.message).not.toContain('tvly-secret');
  });
  it('throws on a network failure', async () => {
    const s = createTavilySearch({
      apiKey: 'k',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    await expect(s.search('q', { maxResults: 1 })).rejects.toBeInstanceOf(SearchUnavailableError);
  });
});

describe('extract', () => {
  it('returns pages keyed by URL, reusing the search hit title', async () => {
    const f = fake((path) =>
      path === '/search'
        ? Response.json({ results: [{ url: 'https://a.example/x', title: 'Hit title' }] })
        : Response.json({
            results: [
              { url: 'https://a.example/x', raw_content: 'Body text of the page.' },
              { url: 'https://a.example/y', raw_content: '' },
            ],
          }),
    );
    await f.search.search('q', { maxResults: 3 });
    const out = await f.search.extract(['https://a.example/x', 'https://a.example/y']);
    expect(Object.keys(out)).toEqual(['https://a.example/x']);
    expect(out['https://a.example/x']).toMatchObject({
      title: 'Hit title',
      mainText: 'Body text of the page.',
      textLength: 22,
    });
    expect(f.calls.at(-1)!.body).toEqual({ urls: ['https://a.example/x', 'https://a.example/y'] });
  });
  it('does not call the API for an empty list', async () => {
    const f = fake(() => Response.json({}));
    expect(await f.search.extract([])).toEqual({});
    expect(f.calls).toHaveLength(0);
  });
});

describe('pageFromText', () => {
  it('reads markdown headings, strips syntax and caps the text', () => {
    const p = pageFromText(
      '# Title\n\nSome [linked](https://x.example) *text*.\n\n## Part two\n\nMore `code` here.',
      undefined,
      40,
    );
    expect(p.title).toBe('Title');
    expect(p.headings).toEqual(['Title', 'Part two']);
    expect(p.mainText).toBe('Title Some linked text. Part two More co');
    expect(p.textLength).toBe(40);
  });
  it('prefers a given title', () => expect(pageFromText('x', 'Given', 100).title).toBe('Given'));
});
