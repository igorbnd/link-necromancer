/* eslint-disable @typescript-eslint/require-await -- fake fetch is async by contract */
import { describe, expect, it } from 'vitest';
import type { FetchFn } from './guard.js';
import { memoryKv } from './kv.js';
import { buildJobDeps, CAPS, jobConfig, type JobEnv } from './scan-job.js';

/**
 * Regression for a bug the first deploy found: the SSRF guard demands `redirect: 'manual'`, and
 * the model SDK, Tavily and Wayback calls do not set it, so wrapping every provider in the guard
 * made each of them fail with "Connection error". Only target-site probes go through the guard.
 */
describe('provider wiring', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: FetchFn = async (url, init) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.hostname === 'web.archive.org') return Response.json([]);
    if (u.hostname === 'archive.org') return Response.json({ archived_snapshots: {} });
    if (u.hostname === 'api.tavily.com') return Response.json({ results: [] });
    if (u.pathname.endsWith('/models'))
      return Response.json({
        object: 'list',
        data: [
          { id: 'c', object: 'model' },
          { id: 'v', object: 'model' },
        ],
      });
    if (u.pathname.endsWith('/chat/completions')) {
      return Response.json({
        id: 'x',
        object: 'chat.completion',
        created: 0,
        model: 'c',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: JSON.stringify({ label: 'same_content', reason: 'ok' }),
            },
          },
        ],
      });
    }
    return new Response('<html><head><title>T</title></head><body><p>hello</p></body></html>', {
      headers: { 'content-type': 'text/html' },
    });
  };
  const env: JobEnv = {
    kv: memoryKv(),
    fetch,
    plan: 'free',
    nebiusApiKey: 'nb-key',
    tavilyApiKey: 'tv-key',
    classifierModel: 'c',
    verifierModel: 'v',
  };
  const config = jobConfig(env, CAPS.free);
  const fs = { list: async () => [], read: async () => new Uint8Array() };
  const { deps } = buildJobDeps(env, config, fs);

  it('reaches the archive with a plain fetch', async () => {
    const snap = await deps.archive.nearest('https://a.example.com/x', new Date('2020-01-01'));
    expect(snap).toBeNull();
    expect(calls.some((c) => c.url.startsWith('https://web.archive.org/cdx'))).toBe(true);
  });

  it('reaches search with a plain fetch', async () => {
    expect(await deps.search!.search('q', { maxResults: 3 })).toEqual([]);
    expect(calls.some((c) => c.url.startsWith('https://api.tavily.com/search'))).toBe(true);
  });

  it('reaches the model API with a plain fetch, validating the model IDs first', async () => {
    await deps.llm!.ensureReady?.();
    const out = await deps.llm!.classify({
      archived: { url: 'a', headings: [], excerpt: 'x' },
      live: { url: 'b', headings: [], excerpt: 'y' },
    });
    expect(out.label).toBe('same');
  });

  it('still guards probes of the pages a repository links to', async () => {
    const blocked = await deps.http.get('http://127.0.0.1/admin');
    expect(blocked.networkError).toBe('blocked');
    const redirected = await deps.http.get('https://a.example.com/ok');
    expect(redirected.ok).toBe(true);
    expect(calls.some((c) => c.url === 'http://127.0.0.1/admin')).toBe(false);
  });
});
