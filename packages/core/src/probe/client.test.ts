import { describe, expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import { MemoryCacheStore } from '../providers/cache-store.js';
import { ProviderCache } from '../providers/cache.js';
import { cachedHttpClient, createHttpClient, type FetchLike } from './client.js';

const cfg = NecroConfig.parse({ probe: { retries: 0, timeoutMs: 200 } }).probe;
const html = (body: string, title = 'T') =>
  `<html><head><title>${title}</title></head><body>${body}</body></html>`;

const reply = (status: number, body = '', headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });
const page = (body: string, status = 200) =>
  reply(status, html(body), { 'content-type': 'text/html; charset=utf-8' });
const redirect = (to: string, status = 301) => reply(status, '', { location: to });

/** A fetch that serves by URL and records every request. */
function fake(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    if (!route)
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
      });
    return route();
  };
  return { fetch, calls };
}
const client = (f: FetchLike, over: Partial<typeof cfg> = {}) =>
  createHttpClient({
    fetch: f,
    config: { ...cfg, ...over },
    sleep: () => Promise.resolve(),
    random: () => 0,
  });

describe('createHttpClient', () => {
  it('returns status, content type and parsed page for a 200', async () => {
    const f = fake({ 'https://a.example/x': () => page('<h1>Hi</h1><p>Body here</p>') });
    const r = await client(f.fetch).get('https://a.example/x');
    expect(r).toMatchObject({
      docUrl: 'https://a.example/x',
      ok: true,
      status: 200,
      finalUrl: 'https://a.example/x',
      redirectChain: [],
      bodyTruncated: false,
      fromCache: false,
      page: { title: 'T', headings: ['Hi'] },
    });
    expect(r.page?.mainText).toBe('Hi Body here');
    expect(r.networkError).toBeUndefined();
  });

  it('sends the descriptive User-Agent, GET, and manual redirects', async () => {
    const f = fake({ 'https://a.example/': () => page('x') });
    await client(f.fetch).get('https://a.example/');
    const init = f.calls[0]!.init;
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    expect((init.headers as Record<string, string>)['User-Agent']).toBe(cfg.userAgent);
    expect(cfg.userAgent).toMatch(/link-necromancer.*https:\/\//);
  });

  it('records the full redirect chain, resolving relative Location values', async () => {
    const f = fake({
      'https://a.example/old': () => redirect('/mid', 302),
      'https://a.example/mid': () => redirect('https://b.example/new', 308),
      'https://b.example/new': () => page('<p>arrived</p>'),
    });
    const r = await client(f.fetch).get('https://a.example/old');
    expect(r.redirectChain).toEqual([
      'https://a.example/old',
      'https://a.example/mid',
      'https://b.example/new',
    ]);
    expect(r.finalUrl).toBe('https://b.example/new');
    expect(r.status).toBe(200);
    expect(r.docUrl).toBe('https://a.example/old');
  });

  it('reports a redirect loop as too-many-redirects', async () => {
    const f = fake({
      'https://a.example/1': () => redirect('/2'),
      'https://a.example/2': () => redirect('/1'),
    });
    const r = await client(f.fetch).get('https://a.example/1');
    expect(r).toMatchObject({ ok: false, networkError: 'too-many-redirects' });
    expect(r.status).toBeUndefined();
  });

  it('stops at maxRedirects', async () => {
    const f = fake({});
    const f2: FetchLike = (url, init) => {
      f.calls.push({ url, init });
      return Promise.resolve(redirect(`/${f.calls.length}`));
    };
    const r = await client(f2, { maxRedirects: 3 }).get('https://a.example/0');
    expect(r.networkError).toBe('too-many-redirects');
    expect(f.calls).toHaveLength(4); // the original plus 3 hops
  });

  it('treats a 3xx without Location as a final response', async () => {
    const f = fake({ 'https://a.example/': () => reply(301) });
    expect(await client(f.fetch).get('https://a.example/')).toMatchObject({
      status: 301,
      ok: false,
    });
  });

  it.each([404, 410, 500])('returns %i as a result with no network error', async (status) => {
    const f = fake({ 'https://a.example/': () => page('gone', status) });
    const r = await client(f.fetch).get('https://a.example/');
    expect(r).toMatchObject({ status, ok: false });
    expect(r.networkError).toBeUndefined();
    expect(r.page).toBeUndefined();
  });

  it('classifies a DNS failure', async () => {
    const r = await client(fake({}).fetch).get('https://nowhere.invalid/');
    expect(r).toMatchObject({ ok: false, networkError: 'dns' });
    expect(r.status).toBeUndefined();
  });

  it('classifies a timeout when the request outlives timeoutMs', async () => {
    const hang: FetchLike = (_u, init) =>
      new Promise((_res, rej) =>
        init.signal?.addEventListener('abort', () =>
          rej(new DOMException('aborted', 'AbortError')),
        ),
      );
    const r = await client(hang, { timeoutMs: 100 }).get('https://slow.example/');
    expect(r.networkError).toBe('timeout');
  });

  it('caps the body, cancels the stream and flags truncation', async () => {
    let cancelled = false;
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1024).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    const f: FetchLike = () =>
      Promise.resolve(
        new Response(stream, { status: 200, headers: { 'content-type': 'text/html' } }),
      );
    const r = await client(f, { maxBodyBytes: 4096 }).get('https://big.example/');
    expect(r.bodyTruncated).toBe(true);
    expect(r.ok).toBe(true);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(20);
    expect(r.page?.mainText.length).toBe(4096);
  });

  it('does not parse non-HTML bodies', async () => {
    const f = fake({
      'https://a.example/f.pdf': () => reply(200, '%PDF', { 'content-type': 'application/pdf' }),
    });
    const r = await client(f.fetch).get('https://a.example/f.pdf');
    expect(r).toMatchObject({ ok: true, contentType: 'application/pdf' });
    expect(r.page).toBeUndefined();
  });

  it('honours the response charset', async () => {
    const bytes = new Uint8Array([
      ...new TextEncoder().encode('<p>caf'),
      0xe9,
      ...new TextEncoder().encode('</p>'),
    ]);
    const f = fake({
      'https://a.example/': () =>
        new Response(bytes, { headers: { 'content-type': 'text/html; charset=iso-8859-1' } }),
    });
    expect((await client(f.fetch).get('https://a.example/')).page?.mainText).toBe('café');
  });

  describe('blocked targets', () => {
    it.each([
      'http://127.0.0.1/x',
      'http://localhost/x',
      'http://169.254.169.254/latest',
      'ftp://a.example/x',
      'not a url',
    ])('never requests %s', async (url) => {
      const f = fake({});
      const r = await client(f.fetch).get(url);
      expect(r.networkError).toBe('blocked');
      expect(f.calls).toHaveLength(0);
    });

    it('blocks a redirect into the private network, keeping the chain', async () => {
      const f = fake({ 'https://a.example/': () => redirect('http://10.0.0.5/admin') });
      const r = await client(f.fetch).get('https://a.example/');
      expect(r.networkError).toBe('blocked');
      expect(r.redirectChain).toEqual(['https://a.example/', 'http://10.0.0.5/admin']);
      expect(f.calls).toHaveLength(1);
    });
  });

  describe('retries', () => {
    it('retries a 503 and returns the eventual 200', async () => {
      let n = 0;
      const f: FetchLike = () => Promise.resolve(++n < 3 ? reply(503) : page('ok'));
      const r = await client(f, { retries: 3 }).get('https://a.example/');
      expect(r.status).toBe(200);
      expect(n).toBe(3);
    });

    it('honours Retry-After on a 429', async () => {
      const sleeps: number[] = [];
      let n = 0;
      const f: FetchLike = () =>
        Promise.resolve(++n === 1 ? reply(429, '', { 'retry-after': '3' }) : page('ok'));
      const c = createHttpClient({
        fetch: f,
        config: { ...cfg, retries: 2 },
        sleep: (ms) => (sleeps.push(ms), Promise.resolve()),
        random: () => 0,
      });
      expect((await c.get('https://a.example/')).status).toBe(200);
      expect(sleeps).toEqual([3000]);
    });

    it('does not retry a 404', async () => {
      let n = 0;
      const f: FetchLike = () => Promise.resolve((n++, reply(404)));
      await client(f, { retries: 3 }).get('https://a.example/');
      expect(n).toBe(1);
    });

    it('retries network failures, then reports the failure', async () => {
      const f = fake({});
      const r = await client(f.fetch, { retries: 2 }).get('https://nowhere.invalid/');
      expect(r.networkError).toBe('dns');
      expect(f.calls).toHaveLength(3);
    });
  });
});

describe('body reads that could hang (found by the first live deploy)', () => {
  it('does not wait for a cancel that never resolves', async () => {
    // A huge body whose cancel never settles: the Workers behaviour that hung a Workflow step.
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(8192).fill(65));
      },
      cancel() {
        return new Promise<void>(() => undefined);
      },
    });
    const f: FetchLike = () =>
      Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/html' } }));
    const r = await client(f, { maxBodyBytes: 16384 }).get('https://big.example/');
    expect(r).toMatchObject({ ok: true, bodyTruncated: true });
  });

  it('times out a body that stops arriving after the headers', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('<p>first bytes'));
      },
      pull() {
        return new Promise<void>(() => undefined);
      },
    });
    const f: FetchLike = () =>
      Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/html' } }));
    const r = await client(f, { timeoutMs: 150 }).get('https://stall.example/');
    expect(r.networkError).toBe('timeout');
  });
});

describe('cachedHttpClient', () => {
  it('serves the second call from the cache, keyed by URL alone', async () => {
    const f = fake({ 'https://a.example/': () => page('<p>once</p>') });
    const cache = new ProviderCache({ mode: 'prefer-cache', store: new MemoryCacheStore() });
    const cached = cachedHttpClient(client(f.fetch), cache, { cacheTtlMs: 60_000 });
    const first = await cached.get('https://a.example/');
    const second = await cached.get('https://a.example/');
    expect(f.calls).toHaveLength(1);
    expect(second.page).toEqual(first.page);
  });

  it('does not cache an inconclusive failure, so the next run asks again', async () => {
    let n = 0;
    const f: FetchLike = () => {
      n++;
      return n === 1
        ? Promise.reject(new Error('Too many subrequests by single Worker invocation'))
        : Promise.resolve(page('<p>fine</p>'));
    };
    const cache = new ProviderCache({ mode: 'prefer-cache', store: new MemoryCacheStore() });
    const cached = cachedHttpClient(client(f), cache, { cacheTtlMs: 60_000 });
    expect((await cached.get('https://a.example/')).networkError).toBe('other');
    expect((await cached.get('https://a.example/')).ok).toBe(true);
    expect((await cached.get('https://a.example/')).ok).toBe(true);
    expect(n).toBe(2);
  });

  it.each([401, 403, 429])(
    'does not cache a %i, which is a wall, not an answer',
    async (status) => {
      let n = 0;
      const f: FetchLike = () => (n++, Promise.resolve(reply(status)));
      const cache = new ProviderCache({ mode: 'prefer-cache', store: new MemoryCacheStore() });
      const cached = cachedHttpClient(client(f), cache, { cacheTtlMs: 60_000 });
      await cached.get('https://walled.example/');
      await cached.get('https://walled.example/');
      expect(n).toBe(2);
    },
  );

  it('still caches a 404', async () => {
    let n = 0;
    const f: FetchLike = () => (n++, Promise.resolve(reply(404)));
    const cache = new ProviderCache({ mode: 'prefer-cache', store: new MemoryCacheStore() });
    const cached = cachedHttpClient(client(f), cache, { cacheTtlMs: 60_000 });
    await cached.get('https://gone.example/');
    await cached.get('https://gone.example/');
    expect(n).toBe(1);
  });

  it('still caches a real failure such as DNS', async () => {
    let n = 0;
    const f: FetchLike = () => (
      n++,
      Promise.reject(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
        }),
      )
    );
    const cache = new ProviderCache({ mode: 'prefer-cache', store: new MemoryCacheStore() });
    const cached = cachedHttpClient(client(f), cache, { cacheTtlMs: 60_000 });
    await cached.get('https://gone.invalid/');
    await cached.get('https://gone.invalid/');
    expect(n).toBe(1);
  });
});
