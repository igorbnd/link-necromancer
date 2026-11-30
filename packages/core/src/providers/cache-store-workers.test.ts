import { describe, expect, it, vi } from 'vitest';

import { KvCacheStore } from './cache-store-workers.js';
import type { KvNamespaceLike } from './cache-store-workers.js';
import { ProviderCache } from './cache.js';

function fakeKv() {
  const data = new Map<string, string>();
  const puts: { key: string; options?: { expirationTtl?: number } }[] = [];

  const namespace: KvNamespaceLike = {
    get: (key) => Promise.resolve(data.get(key) ?? null),
    put: (key, value, options) => {
      data.set(key, value);
      puts.push({ key, ...(options === undefined ? {} : { options }) });
      return Promise.resolve();
    },
    delete: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
  };

  return { namespace, data, puts };
}

describe('KvCacheStore', () => {
  it('round-trips a value', async () => {
    const { namespace } = fakeKv();
    const store = new KvCacheStore({ namespace });

    await store.set('p/m/abc', 'value');
    expect(await store.get('p/m/abc')).toBe('value');
  });

  it('translates KV null into undefined, which is what CacheStore promises', async () => {
    const { namespace } = fakeKv();
    expect(await new KvCacheStore({ namespace }).get('absent')).toBeUndefined();
  });

  it('applies a prefix so one namespace can serve several deployments', async () => {
    const { namespace, data } = fakeKv();
    const store = new KvCacheStore({ namespace, prefix: 'preview' });

    await store.set('p/m/abc', 'v');
    expect([...data.keys()]).toEqual(['preview:p/m/abc']);
    expect(await store.get('p/m/abc')).toBe('v');
  });

  it('keeps prefixed namespaces from colliding', async () => {
    const { namespace } = fakeKv();
    const a = new KvCacheStore({ namespace, prefix: 'a' });
    const b = new KvCacheStore({ namespace, prefix: 'b' });

    await a.set('k', 'from-a');
    await b.set('k', 'from-b');

    expect(await a.get('k')).toBe('from-a');
    expect(await b.get('k')).toBe('from-b');
  });

  it('converts a millisecond ttl to KV expirationTtl seconds', async () => {
    const { namespace, puts } = fakeKv();
    await new KvCacheStore({ namespace }).set('k', 'v', { ttlMs: 24 * 60 * 60 * 1000 });
    expect(puts[0]?.options?.expirationTtl).toBe(86_400);
  });

  it('raises a sub-minute ttl to KV’s 60 second floor instead of being rejected', async () => {
    const { namespace, puts } = fakeKv();
    await new KvCacheStore({ namespace }).set('k', 'v', { ttlMs: 5000 });
    // KV refuses anything under 60s. The envelope age check still enforces the real TTL,
    // so flooring here cannot serve a stale value.
    expect(puts[0]?.options?.expirationTtl).toBe(60);
  });

  it('omits expirationTtl entirely when no ttl is given', async () => {
    const { namespace, puts } = fakeKv();
    await new KvCacheStore({ namespace }).set('k', 'v');
    expect(puts[0]?.options).toBeUndefined();
  });

  it('deletes a key', async () => {
    const { namespace } = fakeKv();
    const store = new KvCacheStore({ namespace });
    await store.set('k', 'v');
    await store.delete('k');
    expect(await store.get('k')).toBeUndefined();
  });

  it('still honours the envelope ttl even though KV floored its own expiry', async () => {
    const { namespace } = fakeKv();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const cache = new ProviderCache({
      store: new KvCacheStore({ namespace }),
      mode: 'prefer-cache',
      ttlMs: 5000,
      now: () => now,
    });
    const compute = vi.fn().mockResolvedValue('v');

    await cache.call('p', 'm', ['x'], compute);
    now = new Date(now.getTime() + 10_000);
    await cache.call('p', 'm', ['x'], compute);

    expect(compute).toHaveBeenCalledTimes(2);
  });
});
