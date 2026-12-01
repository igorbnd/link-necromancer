import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CacheMissError, NecroConfig } from '@necro/core';
import type { CacheMode, Credentials, ResolvedConfig } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProviders } from './providers.js';

const SECRET = 'sk-test-secret-value-123';
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'necro-providers-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function config(cacheMode: CacheMode, withLlm = false): ResolvedConfig {
  return NecroConfig.parse({
    cacheMode,
    cacheDir: join(dir, 'cache'),
    probe: { retries: 0, perHostMinIntervalMs: 0 },
    ...(withLlm ? { llm: { classifierModel: 'fast', verifierModel: 'strong' } } : {}),
  });
}

const none: Credentials = {
  nebiusApiKey: undefined,
  tavilyApiKey: undefined,
  githubToken: undefined,
};

function countingFetch() {
  const calls: string[] = [];
  const fetch = (input: string): Promise<Response> => {
    calls.push(input);
    return Promise.resolve(
      new Response('<html><title>Hi</title><body>hello</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );
  };
  return { fetch, calls };
}

describe('buildProviders', () => {
  it('with no keys builds http and archive only, which is degraded mode and not an error', () => {
    const { deps } = buildProviders({ config: config('off'), credentials: none, root: dir });
    expect(deps.http).toBeDefined();
    expect(deps.archive).toBeDefined();
    expect(deps.search).toBeUndefined();
    expect(deps.llm).toBeUndefined();
  });

  it('builds search from TAVILY_API_KEY and llm only when a key and an llm block both exist', () => {
    const tavily = { ...none, tavilyApiKey: SECRET };
    expect(
      buildProviders({ config: config('off'), credentials: tavily, root: dir }).deps.search,
    ).toBeDefined();
    const keyNoBlock = { ...none, nebiusApiKey: SECRET };
    expect(
      buildProviders({ config: config('off'), credentials: keyNoBlock, root: dir }).deps.llm,
    ).toBeUndefined();
    expect(
      buildProviders({ config: config('off', true), credentials: keyNoBlock, root: dir }).deps.llm,
    ).toBeDefined();
  });

  it('prefer-cache fetches once, then serves the repeat from the cache', async () => {
    const { fetch, calls } = countingFetch();
    const { deps, cache } = buildProviders({
      config: config('prefer-cache'),
      credentials: none,
      root: dir,
      fetch,
    });
    const a = await deps.http.get('https://example.com/a');
    const b = await deps.http.get('https://example.com/a');
    expect(a.ok).toBe(true);
    expect(b).toEqual(a);
    expect(calls).toEqual(['https://example.com/a']);
    expect(cache.stats).toEqual({ hits: 1, misses: 1 });
  });

  it('replay never reaches the network: a miss throws and fetch is not called', async () => {
    const { fetch, calls } = countingFetch();
    const { deps } = buildProviders({
      config: config('replay'),
      credentials: none,
      root: dir,
      fetch,
    });
    await expect(deps.http.get('https://example.com/a')).rejects.toBeInstanceOf(CacheMissError);
    await expect(deps.archive.nearest('https://example.com/a')).rejects.toBeInstanceOf(
      CacheMissError,
    );
    expect(calls).toEqual([]);
  });

  it('live always fetches, and a later replay reads what live recorded', async () => {
    const { fetch, calls } = countingFetch();
    const live = buildProviders({ config: config('live'), credentials: none, root: dir, fetch });
    await live.deps.http.get('https://example.com/a');
    await live.deps.http.get('https://example.com/a');
    expect(calls).toHaveLength(2);

    const replay = buildProviders({
      config: config('replay'),
      credentials: none,
      root: dir,
      fetch,
    });
    expect((await replay.deps.http.get('https://example.com/a')).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('off bypasses the store entirely', async () => {
    const { fetch, calls } = countingFetch();
    const { deps } = buildProviders({ config: config('off'), credentials: none, root: dir, fetch });
    await deps.http.get('https://example.com/a');
    await deps.http.get('https://example.com/a');
    expect(calls).toHaveLength(2);
  });

  it('replay skips model validation, so a keyed replay run makes no network call', async () => {
    const { fetch, calls } = countingFetch();
    const creds = { ...none, nebiusApiKey: SECRET };
    const { deps } = buildProviders({
      config: config('replay', true),
      credentials: creds,
      root: dir,
      fetch,
    });
    await expect(deps.llm?.ensureReady?.()).resolves.toBeUndefined();
    expect(calls).toEqual([]);
  });

  it('never leaks a credential into anything it returns or throws', async () => {
    const { fetch } = countingFetch();
    const creds = { nebiusApiKey: SECRET, tavilyApiKey: SECRET, githubToken: SECRET };
    const { deps } = buildProviders({
      config: config('replay', true),
      credentials: creds,
      root: dir,
      fetch,
    });
    const err = await deps.search!.search('q', { maxResults: 1 }).catch((e: unknown) => String(e));
    expect(err).not.toContain(SECRET);
    expect(JSON.stringify(Object.keys(deps))).not.toContain(SECRET);
  });
});
