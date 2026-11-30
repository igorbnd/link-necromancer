import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileCacheStore } from './cache-store-node.js';
import { deriveKey, ProviderCache } from './cache.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necro-cache-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('FileCacheStore', () => {
  it('round-trips a value', async () => {
    const store = new FileCacheStore({ dir });
    await store.set('p/m/abcdef0123', '{"v":1}');
    expect(await store.get('p/m/abcdef0123')).toBe('{"v":1}');
  });

  it('returns undefined for a missing key rather than throwing', async () => {
    expect(await new FileCacheStore({ dir }).get('p/m/nothinghere')).toBeUndefined();
  });

  it('shards on the first two hash characters so no directory grows unbounded', async () => {
    const store = new FileCacheStore({ dir });
    await store.set('wayback/nearest/ab99887766', 'x');

    expect(await readdir(join(dir, 'wayback', 'nearest'))).toEqual(['ab']);
    expect(await readdir(join(dir, 'wayback', 'nearest', 'ab'))).toEqual(['ab99887766.json']);
  });

  it('refuses a key that would escape the cache directory', async () => {
    const store = new FileCacheStore({ dir });
    // Traversal segments are stripped, so this must not land outside `dir`.
    await store.set('../../escaped/aa11', 'x');

    const entries = await readdir(dir);
    expect(entries).not.toContain('..');
    // Everything written stays under the root.
    expect(entries.length).toBeGreaterThan(0);
  });

  it('rejects a key with no usable segments', async () => {
    const store = new FileCacheStore({ dir });
    await expect(store.set('///', 'x')).rejects.toThrow(/Unusable cache key/);
  });

  it('leaves no temporary files behind', async () => {
    const store = new FileCacheStore({ dir });
    await store.set('p/m/aabbccdd', 'x');

    const shard = await readdir(join(dir, 'p', 'm', 'aa'));
    expect(shard.filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('overwrites an existing entry', async () => {
    const store = new FileCacheStore({ dir });
    await store.set('p/m/aabbccdd', 'first');
    await store.set('p/m/aabbccdd', 'second');
    expect(await store.get('p/m/aabbccdd')).toBe('second');
  });

  it('deletes an entry, and deleting a missing one is not an error', async () => {
    const store = new FileCacheStore({ dir });
    await store.set('p/m/aabbccdd', 'x');
    await store.delete('p/m/aabbccdd');
    expect(await store.get('p/m/aabbccdd')).toBeUndefined();
    await expect(store.delete('p/m/aabbccdd')).resolves.toBeUndefined();
  });

  it('pretty-prints when asked, so a committed fixture diffs readably', async () => {
    const store = new FileCacheStore({ dir, pretty: true });
    await store.set('p/m/aabbccdd', '{"v":1,"value":{"a":1}}');

    const raw = await store.get('p/m/aabbccdd');
    expect(raw).toContain('\n');
    expect(JSON.parse(raw ?? '')).toEqual({ v: 1, value: { a: 1 } });
  });

  it('works as the backing store for a replay-mode cache', async () => {
    // This is the arrangement the whole test suite depends on: fixtures on disk, replay mode,
    // no network. Worth asserting directly rather than only through higher-level tests.
    const recorder = new ProviderCache({
      store: new FileCacheStore({ dir, pretty: true }),
      mode: 'live',
    });
    await recorder.call('wayback', 'nearest', ['https://example.com/a'], () =>
      Promise.resolve({ timestamp: '2019-03-11' }),
    );

    const replayer = new ProviderCache({ store: new FileCacheStore({ dir }), mode: 'replay' });
    const value = await replayer.call('wayback', 'nearest', ['https://example.com/a'], () =>
      Promise.reject(new Error('must not be called')),
    );

    expect(value).toEqual({ timestamp: '2019-03-11' });
  });

  it('reads a fixture written by hand at the derived path', async () => {
    const key = await deriveKey({ provider: 'p', method: 'm', args: ['x'] });
    const hash = key.split('/')[2] ?? '';
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'p', 'm', hash.slice(0, 2)), { recursive: true });
    await writeFile(
      join(dir, 'p', 'm', hash.slice(0, 2), `${hash}.json`),
      JSON.stringify({ v: 1, storedAt: new Date().toISOString(), value: 'handwritten' }),
    );

    const cache = new ProviderCache({ store: new FileCacheStore({ dir }), mode: 'replay' });
    expect(await cache.call('p', 'm', ['x'], () => Promise.resolve('no'))).toBe('handwritten');
  });
});
