import { describe, expect, it } from 'vitest';
import { ProviderCache } from '@necro/core';
import { createGithubFs, GithubError, parseRepoInput, resolveCommit } from './github-fs.js';
import type { FetchFn } from './guard.js';
import { kvCacheStore, memoryKv } from './kv.js';
import { checkRate, clientIp } from './ratelimit.js';

describe('kvCacheStore', () => {
  it('round-trips through KV, prefixed', async () => {
    const kv = memoryKv();
    const store = kvCacheStore(kv);
    await store.set('k', 'v');
    expect(await store.get('k')).toBe('v');
    expect(await kv.get('cache:k')).toBe('v');
    expect(await store.get('missing')).toBeUndefined();
  });

  it('never asks KV for an expiry under its 60 second minimum', async () => {
    const puts: (number | undefined)[] = [];
    const store = kvCacheStore({
      get: () => Promise.resolve(null),
      put: (_k, _v, o) => (puts.push(o?.expirationTtl), Promise.resolve()),
    });
    await store.set('a', 'x', { ttlMs: 5_000 });
    await store.set('b', 'x', { ttlMs: 3_600_000 });
    await store.set('c', 'x');
    expect(puts).toEqual([60, 3600, undefined]);
  });

  it('works as the core provider cache backend, shared across instances', async () => {
    const kv = memoryKv();
    let computed = 0;
    const call = () =>
      new ProviderCache({ mode: 'prefer-cache', store: kvCacheStore(kv) }).call(
        'http',
        'get',
        ['u'],
        () => (computed++, Promise.resolve({ n: 1 })),
      );
    expect(await call()).toEqual({ n: 1 });
    expect(await call()).toEqual({ n: 1 });
    expect(computed).toBe(1);
  });

  it('expires entries with the injected clock', async () => {
    let t = 0;
    const kv = memoryKv(() => t);
    await kv.put('a', '1', { expirationTtl: 60 });
    t = 59_000;
    expect(await kv.get('a')).toBe('1');
    t = 60_000;
    expect(await kv.get('a')).toBeNull();
  });
});

describe('checkRate', () => {
  const limits = { perMinute: 3, perHour: 5 };
  const T = Date.UTC(2026, 0, 1, 12, 0, 10);

  it('allows up to the per-minute ceiling, then returns Retry-After', async () => {
    const kv = memoryKv();
    for (let i = 0; i < 3; i++)
      expect(await checkRate(kv, '1.1.1.1', limits, T)).toEqual({ ok: true });
    expect(await checkRate(kv, '1.1.1.1', limits, T)).toEqual({ ok: false, retryAfterSeconds: 50 });
  });

  it('keeps a hammering client blocked: rejected requests still count', async () => {
    const kv = memoryKv();
    for (let i = 0; i < 10; i++) await checkRate(kv, 'a', limits, T);
    expect((await checkRate(kv, 'a', limits, T)).ok).toBe(false);
  });

  it('resets each minute but enforces the hourly ceiling', async () => {
    const kv = memoryKv();
    let last;
    for (let i = 0; i < 6; i++) last = await checkRate(kv, 'a', limits, T + i * 60_000);
    expect(last).toMatchObject({ ok: false });
    expect((last as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(60);
  });

  it('counts each IP separately', async () => {
    const kv = memoryKv();
    for (let i = 0; i < 4; i++) await checkRate(kv, 'a', limits, T);
    expect(await checkRate(kv, 'b', limits, T)).toEqual({ ok: true });
  });

  it('trusts only cf-connecting-ip', () => {
    expect(
      clientIp(new Headers({ 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.2.3.4' })),
    ).toBe('9.9.9.9');
    expect(clientIp(new Headers({ 'x-forwarded-for': '1.2.3.4' }))).toBe('unknown');
  });
});

describe('parseRepoInput', () => {
  it.each([
    ['owner/repo', { owner: 'owner', repo: 'repo' }],
    ['  owner/repo  ', { owner: 'owner', repo: 'repo' }],
    ['https://github.com/owner/repo', { owner: 'owner', repo: 'repo' }],
    ['https://github.com/owner/repo.git', { owner: 'owner', repo: 'repo' }],
    ['github.com/owner/repo/', { owner: 'owner', repo: 'repo' }],
    [
      'https://www.github.com/owner/repo/tree/feature/x',
      { owner: 'owner', repo: 'repo', ref: 'feature/x' },
    ],
    ['git@github.com:owner/repo.git', { owner: 'owner', repo: 'repo' }],
    ['https://github.com/o/r/blob/main/README.md', { owner: 'o', repo: 'r' }],
  ])('%s', (input, want) => expect(parseRepoInput(input)).toEqual(want));

  it.each([
    '',
    'owner',
    'https://gitlab.com/o/r',
    'https://evil.example/github.com/o/r',
    'o r/x',
    'http://github.com.evil.example/o/r',
    '../x',
    './x',
    'o/..',
    'o/.',
  ])('rejects non-GitHub or malformed input %j', (input) =>
    expect(parseRepoInput(input)).toBeUndefined(),
  );
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
function gh(routes: Record<string, () => Response>) {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetch: FetchFn = (url, init) => {
    seen.push({ url, headers: init.headers as Record<string, string> });
    const key = Object.keys(routes).find((k) => url.includes(k));
    return Promise.resolve(key ? routes[key]!() : new Response('', { status: 404 }));
  };
  return { fetch, seen };
}
const SHA = 'a'.repeat(40);
const base = { owner: 'o', repo: 'r', sha: SHA, maxFiles: 50 };

describe('createGithubFs', () => {
  const tree = {
    truncated: false,
    tree: [
      { path: 'README.md', type: 'blob', size: 10 },
      { path: 'docs/a.MD', type: 'blob', size: 10 },
      { path: 'docs/b.mdx', type: 'blob', size: 10 },
      { path: 'docs', type: 'tree' },
      { path: 'src/index.ts', type: 'blob', size: 10 },
      { path: 'other/c.md', type: 'blob', size: 10 },
    ],
  };

  it('lists only Markdown blobs, sorted', async () => {
    const f = gh({ '/git/trees/': () => json(tree) });
    const fs = createGithubFs({ ...base, fetch: f.fetch });
    expect(await fs.list({ respectGitignore: true })).toEqual([
      'README.md',
      'docs/a.MD',
      'docs/b.mdx',
      'other/c.md',
    ]);
    expect(f.seen[0]!.url).toBe(`https://api.github.com/repos/o/r/git/trees/${SHA}?recursive=1`);
  });

  it('restricts to a subdirectory', async () => {
    const fs = createGithubFs({
      ...base,
      fetch: gh({ '/git/trees/': () => json(tree) }).fetch,
      subdirectory: '/docs/',
    });
    expect(await fs.list({ respectGitignore: true })).toEqual(['docs/a.MD', 'docs/b.mdx']);
  });

  it('caps the file count and says so', async () => {
    const fs = createGithubFs({
      ...base,
      maxFiles: 2,
      fetch: gh({ '/git/trees/': () => json(tree) }).fetch,
    });
    expect(await fs.list({ respectGitignore: true })).toHaveLength(2);
    expect(fs).toMatchObject({ capped: true, matched: 4, treeTruncated: false });
  });

  it('scans what GitHub returned when it truncated the tree, and flags it', async () => {
    const fs = createGithubFs({
      ...base,
      fetch: gh({ '/git/trees/': () => json({ ...tree, truncated: true }) }).fetch,
    });
    expect(await fs.list({ respectGitignore: true })).toHaveLength(4);
    expect(fs.treeTruncated).toBe(true);
  });

  it('reads file bytes with the raw media type, URL-encoding the path', async () => {
    const f = gh({ '/contents/': () => new Response(new Uint8Array([0xe2, 0x82, 0xac])) });
    const fs = createGithubFs({ ...base, token: 'ghp_secret', fetch: f.fetch });
    expect([...(await fs.read('docs/a b/é.md'))]).toEqual([0xe2, 0x82, 0xac]);
    expect(f.seen[0]!.url).toBe(
      `https://api.github.com/repos/o/r/contents/docs/a%20b/%C3%A9.md?ref=${SHA}`,
    );
    expect(f.seen[0]!.headers['Accept']).toBe('application/vnd.github.raw+json');
    expect(f.seen[0]!.headers['Authorization']).toBe('Bearer ghp_secret');
  });

  it('has no write method, structurally', () => {
    const fs = createGithubFs({ ...base, fetch: gh({}).fetch });
    expect(Object.keys(fs).sort()).toEqual(['capped', 'list', 'matched', 'read', 'treeTruncated']);
    expect('write' in fs).toBe(false);
  });

  it('skips a file over the size cap without fetching it', async () => {
    const f = gh({
      '/git/trees/': () => json({ tree: [{ path: 'big.md', type: 'blob', size: 5_000_000 }] }),
    });
    const fs = createGithubFs({ ...base, fetch: f.fetch });
    await fs.list({ respectGitignore: true });
    await expect(fs.read('big.md')).rejects.toMatchObject({ name: 'GithubError', status: 413 });
    expect(f.seen).toHaveLength(1);
  });

  it('reports a failed read and a failed listing without leaking the token', async () => {
    const fs = createGithubFs({ ...base, token: 'ghp_secret', fetch: gh({}).fetch });
    const err = (await fs.list({ respectGitignore: true }).catch((e: unknown) => e)) as GithubError;
    expect(err).toBeInstanceOf(GithubError);
    expect(err.status).toBe(404);
    expect(err.message).not.toContain('ghp_secret');
    await expect(fs.read('x.md')).rejects.toBeInstanceOf(GithubError);
  });
});

describe('resolveCommit', () => {
  const routes = (priv = false) => ({
    '/commits/': () => json({ sha: SHA }),
    '/repos/o/r': () => json({ private: priv, default_branch: 'trunk' }),
  });
  it('resolves the default branch to a commit SHA', async () => {
    const f = gh(routes());
    expect(await resolveCommit({ owner: 'o', repo: 'r', fetch: f.fetch })).toEqual({
      sha: SHA,
      ref: 'trunk',
    });
    expect(f.seen.map((s) => s.url)).toEqual([
      'https://api.github.com/repos/o/r',
      'https://api.github.com/repos/o/r/commits/trunk',
    ]);
  });
  it('uses a given ref, encoded', async () => {
    const f = gh(routes());
    await resolveCommit({ owner: 'o', repo: 'r', ref: 'feat/x y', fetch: f.fetch });
    expect(f.seen[1]!.url).toContain('/commits/feat%2Fx%20y');
  });
  it('treats a private repository as not found, never revealing it exists', async () => {
    await expect(
      resolveCommit({ owner: 'o', repo: 'r', fetch: gh(routes(true)).fetch }),
    ).rejects.toMatchObject({ status: 404 });
  });
  it('maps 404 and rate limiting to specific errors', async () => {
    await expect(
      resolveCommit({ owner: 'o', repo: 'r', fetch: gh({}).fetch }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      resolveCommit({
        owner: 'o',
        repo: 'r',
        fetch: gh({ '/repos/o/r': () => new Response('', { status: 403 }) }).fetch,
      }),
    ).rejects.toMatchObject({ status: 429 });
  });
  it('rejects a response without a real SHA', async () => {
    await expect(
      resolveCommit({
        owner: 'o',
        repo: 'r',
        fetch: gh({ ...routes(), '/commits/': () => json({ sha: 'nope' }) }).fetch,
      }),
    ).rejects.toMatchObject({ status: 502 });
  });
});
