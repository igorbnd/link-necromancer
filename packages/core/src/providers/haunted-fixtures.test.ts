import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CacheStore } from './cache-store.js';
import { FileCacheStore } from './cache-store-node.js';
import { ProviderCache, deriveKey } from './cache.js';
import {
  DEFAULT_CONFIDENCE_THRESHOLD,
  FIXTURE_RECORDED_AT,
  hauntedCases,
  hauntedRequests,
  recordHauntedFixtures,
} from './haunted-fixtures.js';
import type { PageContent, ProbeResult } from '../model/types.js';
import { normalizeUrl } from '../url/normalize.js';
import { pageAnchors } from '../url/anchor.js';
import type { VerifyOutput } from './types.js';

const CACHE_DIR = fileURLToPath(new URL('../../../../fixtures/cache', import.meta.url));
const EXPECTED = fileURLToPath(
  new URL('../../../../fixtures/haunted-repo/expected.json', import.meta.url),
);

interface ExpectedLink {
  id: string;
  rawUrl: string;
  verdict: string;
  cause: string;
  repairedAnchor?: string;
}
const expected = JSON.parse(await readFile(EXPECTED, 'utf8')) as { links: ExpectedLink[] };

class CapturingStore implements CacheStore {
  readonly entries = new Map<string, string>();
  get(key: string): Promise<string | undefined> {
    return Promise.resolve(this.entries.get(key));
  }
  set(key: string, value: string): Promise<void> {
    this.entries.set(key, value);
    return Promise.resolve();
  }
}

const replay = () =>
  new ProviderCache({
    store: new FileCacheStore({ dir: CACHE_DIR }),
    mode: 'replay',
    now: () => FIXTURE_RECORDED_AT,
  });

const requestsFor = (id: string) => hauntedRequests().filter((r) => r.caseId === id);

// Run `NECRO_RECORD_FIXTURES=1 pnpm test haunted-fixtures` (or `pnpm fixtures:record`) to rewrite.
if (process.env['NECRO_RECORD_FIXTURES'] === '1') {
  it('records fixtures to fixtures/cache', async () => {
    const n = await recordHauntedFixtures(new FileCacheStore({ dir: CACHE_DIR, pretty: true }));
    expect(n).toBeGreaterThan(0);
  });
}

describe('haunted-repo provider fixtures', () => {
  it('covers every link in expected.json, by id and URL', () => {
    const cases = hauntedCases();
    expect(cases.map((c) => c.id).sort()).toEqual(expected.links.map((l) => l.id).sort());
    for (const link of expected.links) {
      const c = cases.find((x) => x.id === link.id);
      expect(c?.rawUrl, link.id).toBe(link.rawUrl);
      const norm = normalizeUrl(link.rawUrl);
      expect(norm.ok && norm.docUrl, link.id).toBe(c?.docUrl);
    }
  });

  it('records a probe and an archive lookup for every link', () => {
    for (const link of expected.links) {
      const methods = requestsFor(link.id).map((r) => `${r.provider}.${r.method}`);
      expect(methods, link.id).toContain('http.get');
      expect(methods, link.id).toContain('archive.nearest');
    }
  });

  it('replays every recorded request from fixtures/cache without a miss', async () => {
    const cache = replay();
    const requests = hauntedRequests();
    expect(requests.length).toBeGreaterThan(expected.links.length);
    for (const r of requests) {
      const value = await cache.call(r.provider, r.method, r.args, () =>
        Promise.reject(new Error('replay must not compute')),
      );
      expect(value, `${r.caseId} ${r.provider}.${r.method}`).toEqual(r.value);
    }
    expect(cache.stats.misses).toBe(0);
  });

  it('has one file on disk per distinct key, and no strays', async () => {
    const keys = new Set<string>();
    for (const r of hauntedRequests()) {
      keys.add(await deriveKey({ provider: r.provider, method: r.method, args: r.args }));
    }
    let onDisk = 0;
    for (const provider of await readdir(CACHE_DIR)) {
      for (const method of await readdir(`${CACHE_DIR}/${provider}`)) {
        for (const shard of await readdir(`${CACHE_DIR}/${provider}/${method}`)) {
          onDisk += (await readdir(`${CACHE_DIR}/${provider}/${method}/${shard}`)).length;
        }
      }
    }
    expect(onDisk).toBe(keys.size);
  });

  it('is reproducible: regenerating yields exactly the committed files', async () => {
    const captured = new CapturingStore();
    await recordHauntedFixtures(captured);
    const disk = new FileCacheStore({ dir: CACHE_DIR });
    for (const [key, value] of captured.entries) {
      const committed = await disk.get(key);
      expect(committed, key).toBeDefined();
      expect(JSON.parse(committed as string), key).toEqual(JSON.parse(value));
    }
  });

  it('gives the README wiki link a 2019 snapshot and a DNS failure', () => {
    const rs = requestsFor('dns-failure-readme');
    const probe = rs.find((r) => r.method === 'get')?.value as ProbeResult;
    expect(probe.networkError).toBe('dns');
    const snap = rs.find((r) => r.method === 'nearest')?.value as { timestamp: string };
    expect(snap.timestamp.startsWith('2019')).toBe(true);
  });

  it('gives the renamed-anchor successor a heading that slugs to the repaired anchor', () => {
    const rs = requestsFor('renamed-anchor');
    const extract = rs.find((r) => r.method === 'extract')?.value as Record<string, PageContent>;
    const [page] = Object.values(extract);
    const repaired = expected.links.find((l) => l.id === 'renamed-anchor')?.repairedAnchor;
    expect(repaired).toBe('#deprecated-options');
    expect(pageAnchors(page)).toContain('deprecated-options');
    expect(pageAnchors(page)).not.toContain('legacy-options');
  });

  it('keeps the DRIFTED verifier below the confidence threshold', () => {
    const out = requestsFor('content-drift').find((r) => r.method === 'verify')
      ?.value as VerifyOutput;
    expect(out.matchScore).toBeLessThan(DEFAULT_CONFIDENCE_THRESHOLD);
    expect(out.sameTopicDifferentContent).toBe(true);
  });

  it('grounds every verifier quote in its source text', () => {
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    for (const r of hauntedRequests().filter((x) => x.method === 'verify')) {
      const input = r.args[0] as { original: { excerpt: string }; candidate: { excerpt: string } };
      const out = r.value as VerifyOutput;
      expect(norm(input.original.excerpt), r.caseId).toContain(norm(out.oldQuote));
      expect(norm(input.candidate.excerpt), r.caseId).toContain(norm(out.newQuote));
    }
  });
});
