import { describe, expect, it } from 'vitest';
import { createHttpClient, NecroConfig } from '@necro/core';
import {
  ByteBudgetError,
  checkUrl,
  createBudget,
  guardedFetch,
  UrlBlockedError,
  type FetchFn,
} from './guard.js';

const reason = (u: string) => {
  const r = checkUrl(u);
  return r.ok ? 'ok' : r.reason;
};

describe('checkUrl: schemes', () => {
  it.each([
    ['file:///etc/passwd', 'scheme'],
    ['ftp://example.com/x', 'scheme'],
    ['javascript:alert(1)', 'scheme'],
    ['data:text/html,hi', 'scheme'],
    ['gopher://example.com', 'scheme'],
    ['not a url', 'unparseable'],
    ['', 'unparseable'],
  ])('%s -> %s', (u, r) => expect(reason(u)).toBe(r));

  it.each(['http://example.com/a', 'https://example.com/a', 'HTTPS://Example.COM/a'])(
    'allows %s',
    (u) => expect(reason(u)).toBe('ok'),
  );
});

describe('checkUrl: IP literals, in every spelling', () => {
  it.each([
    'http://127.0.0.1/',
    'http://10.0.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://8.8.8.8/',
    'http://2130706433/', // decimal 127.0.0.1
    'http://0x7f.0.0.1/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[2001:db8::1]/',
  ])('rejects %s', (u) => expect(reason(u)).toBe('ip-literal'));
});

describe('checkUrl: internal hostnames', () => {
  it.each([
    'http://localhost/',
    'http://LOCALHOST/',
    'http://localhost./',
    'http://app.localhost/',
    'http://printer.local/',
    'http://db.internal/',
    'http://wiki.corp/',
    'http://intranet/',
    'http://router/',
  ])('rejects %s', (u) => expect(reason(u)).toBe('internal-host'));

  it.each(['http://localhost.example.com/', 'https://internal.example.org/', 'https://local.dev/'])(
    'allows a public name that merely contains the word: %s',
    (u) => expect(reason(u)).toBe('ok'),
  );
});

describe('checkUrl: credentials and ports', () => {
  it('rejects userinfo, which can disguise the real host', () => {
    expect(reason('https://example.com@evil.example.net/')).toBe('credentials');
    expect(reason('https://user:pw@example.com/')).toBe('credentials');
  });
  it.each(['http://example.com:22/', 'https://example.com:6379/', 'http://example.com:8080/'])(
    'rejects a non-default port: %s',
    (u) => expect(reason(u)).toBe('port'),
  );
  it.each(['http://example.com:80/', 'https://example.com:443/', 'https://example.com/'])(
    'allows %s',
    (u) => expect(reason(u)).toBe('ok'),
  );
});

describe('documented residual risks (README, "SSRF on Workers")', () => {
  // These tests assert the documented behaviour, so the limitation stays visible. If the guard
  // ever learns to resolve DNS, these must be changed on purpose, with the README.
  it('does NOT catch a public hostname that resolves to a private address', () => {
    // `private.rebind.example.com` could point at 10.0.0.5. Workers cannot see the resolution.
    expect(reason('https://private.rebind.example.com/')).toBe('ok');
    expect(reason('https://169-254-169-254.nip.example.com/')).toBe('ok');
  });
  it('does NOT know whether an origin trusts Cloudflare IP ranges', () => {
    expect(reason('https://origin-that-allowlists-cloudflare.example.com/admin')).toBe('ok');
  });
});

const ok = (body = 'ok', headers: Record<string, string> = {}) => new Response(body, { headers });

describe('guardedFetch', () => {
  const init: RequestInit = { method: 'GET', redirect: 'manual' };

  it('refuses a blocked URL without calling the network', async () => {
    let calls = 0;
    const f = guardedFetch(() => (calls++, Promise.resolve(ok())), createBudget(1000));
    await expect(f('http://127.0.0.1/', init)).rejects.toBeInstanceOf(UrlBlockedError);
    expect(calls).toBe(0);
  });

  it('refuses a request that would let fetch follow redirects itself', async () => {
    const f = guardedFetch(() => Promise.resolve(ok()), createBudget(1000));
    await expect(f('https://example.com/', { method: 'GET' })).rejects.toThrow(
      /redirect: "manual"/,
    );
    await expect(f('https://example.com/', { redirect: 'follow' })).rejects.toThrow();
  });

  it('counts body bytes and cuts the stream past the budget', async () => {
    const budget = createBudget(10);
    const f = guardedFetch(() => Promise.resolve(ok('x'.repeat(100))), budget);
    const res = await f('https://example.com/', init);
    await expect(res.text()).rejects.toBeInstanceOf(ByteBudgetError);
    expect(budget.exceeded).toBe(true);
    await expect(f('https://example.com/other', init)).rejects.toBeInstanceOf(ByteBudgetError);
  });

  it('shares one budget across requests', async () => {
    const budget = createBudget(25);
    const f = guardedFetch(() => Promise.resolve(ok('x'.repeat(10))), budget);
    await (await f('https://a.example.com/', init)).text();
    await (await f('https://b.example.com/', init)).text();
    expect(budget.used).toBe(20);
    expect(budget.exceeded).toBe(false);
  });

  it('passes status and headers through', async () => {
    const f = guardedFetch(
      () =>
        Promise.resolve(
          new Response('', { status: 301, headers: { location: 'https://b.example.com/' } }),
        ),
      createBudget(100),
    );
    const res = await f('https://a.example.com/', init);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://b.example.com/');
  });
});

describe('guardedFetch body cancel', () => {
  it('cancels the upstream body directly, without waiting for it', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(1024));
      },
      cancel() {
        cancelled = true;
        return new Promise<void>(() => undefined);
      },
    });
    const f = guardedFetch(() => Promise.resolve(new Response(stream)), createBudget(1_000_000));
    const res = await f('https://example.com/', { redirect: 'manual' });
    const reader = res.body!.getReader();
    await reader.read();
    void reader.cancel();
    await new Promise((r) => setTimeout(r, 10));
    expect(cancelled).toBe(true);
  });
});

describe('redirects through the core probe client', () => {
  const cfg = NecroConfig.parse({ probe: { retries: 0 } }).probe;
  const client = (routes: Record<string, () => Response>) => {
    const seen: string[] = [];
    const inner: FetchFn = (url) => {
      seen.push(url);
      const r = routes[url];
      return Promise.resolve(r ? r() : new Response('', { status: 404 }));
    };
    const http = createHttpClient({
      fetch: guardedFetch(inner, createBudget(1_000_000)),
      config: cfg,
      sleep: () => Promise.resolve(),
    });
    return { http, seen };
  };
  const redirect = (to: string) => () =>
    new Response('', { status: 302, headers: { location: to } });

  it('re-validates each Location: a public URL that redirects into the private network is blocked', async () => {
    for (const target of [
      'http://127.0.0.1/admin',
      'http://169.254.169.254/latest',
      'http://intranet/x',
      'file:///etc/passwd',
    ]) {
      const { http, seen } = client({ 'https://public.example.com/a': redirect(target) });
      const r = await http.get('https://public.example.com/a');
      expect(r.networkError, target).toBe('blocked');
      expect(seen, target).toEqual(['https://public.example.com/a']);
    }
  });

  it('blocks a redirect that lands on an internal hostname after a public hop', async () => {
    const { http, seen } = client({
      'https://a.example.com/': redirect('https://b.example.com/'),
      'https://b.example.com/': redirect('http://db.internal/'),
    });
    const r = await http.get('https://a.example.com/');
    expect(r.networkError).toBe('blocked');
    expect(seen).toEqual(['https://a.example.com/', 'https://b.example.com/']);
    expect(r.redirectChain).toContain('https://b.example.com/');
  });

  it('follows a redirect between two public hosts', async () => {
    const { http } = client({
      'https://a.example.com/': redirect('https://b.example.com/ok'),
      'https://b.example.com/ok': () =>
        new Response('<html><body><p>hi there</p></body></html>', {
          headers: { 'content-type': 'text/html' },
        }),
    });
    const r = await http.get('https://a.example.com/');
    expect(r).toMatchObject({ ok: true, finalUrl: 'https://b.example.com/ok' });
  });
});
