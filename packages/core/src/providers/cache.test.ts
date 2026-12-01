import { describe, expect, it, vi } from 'vitest';

import { MemoryCacheStore, TieredCacheStore, wrapEnvelope } from './cache-store.js';
import {
  bucketStamp,
  CacheMissError,
  canonicalize,
  deriveKey,
  ProviderCache,
  sha256Hex,
  withCache,
} from './cache.js';
import type { CacheEvent } from './cache.js';

function setup(mode: 'live' | 'prefer-cache' | 'replay' | 'off', ttlMs?: number) {
  const store = new MemoryCacheStore();
  const events: CacheEvent[] = [];
  const cache = new ProviderCache({
    store,
    mode,
    ...(ttlMs === undefined ? {} : { ttlMs }),
    onEvent: (e) => void events.push(e),
  });
  return { store, cache, events };
}

describe('canonicalize edge cases', () => {
  it('renders a Date as its ISO string, so two equal dates share a key', () => {
    const a = new Date('2019-03-11T00:00:00.000Z');
    const b = new Date(a.getTime());
    expect(canonicalize(a)).toBe(canonicalize(b));
    expect(canonicalize(a)).toContain('2019-03-11');
  });

  it('renders a URL as its string form', () => {
    expect(canonicalize(new URL('https://example.com/a'))).toBe('"https://example.com/a"');
  });

  it('renders a bare undefined as null rather than returning undefined', () => {
    expect(canonicalize(undefined)).toBe('null');
  });

  it('distinguishes a number from its string form', () => {
    expect(canonicalize(1)).not.toBe(canonicalize('1'));
  });
});

describe('sha256Hex', () => {
  it('matches the known digest of the empty string', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});

describe('bucketStamp', () => {
  const when = new Date('2026-11-29T14:35:00.000Z');

  it('returns nothing for none, a date for day, and a date-hour for hour', () => {
    expect(bucketStamp('none', when)).toBe('');
    expect(bucketStamp('day', when)).toBe('2026-11-29');
    expect(bucketStamp('hour', when)).toBe('2026-11-29T14');
  });
});

describe('modes', () => {
  it('prefer-cache computes once then serves from cache', async () => {
    const { cache } = setup('prefer-cache');
    const compute = vi.fn().mockResolvedValue({ answer: 42 });

    expect(await cache.call('p', 'm', ['x'], compute)).toEqual({ answer: 42 });
    expect(await cache.call('p', 'm', ['x'], compute)).toEqual({ answer: 42 });

    expect(compute).toHaveBeenCalledTimes(1);
    expect(cache.stats).toEqual({ hits: 1, misses: 1 });
  });

  it('live always recomputes but still records, which is how fixtures get captured', async () => {
    const { cache, store } = setup('live');
    const compute = vi.fn().mockResolvedValue('fresh');

    await cache.call('p', 'm', ['x'], compute);
    await cache.call('p', 'm', ['x'], compute);

    expect(compute).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(1);
  });

  it('off neither reads nor writes', async () => {
    const { cache, store, events } = setup('off');
    const compute = vi.fn().mockResolvedValue('x');

    await cache.call('p', 'm', ['a'], compute);
    await cache.call('p', 'm', ['a'], compute);

    expect(compute).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(0);
    expect(events.map((e) => e.kind)).toEqual(['bypass', 'bypass']);
  });

  it('replay throws on a miss rather than reaching the network', async () => {
    const { cache } = setup('replay');
    const compute = vi.fn().mockResolvedValue('should not run');

    await expect(cache.call('wayback', 'nearest', ['u'], compute)).rejects.toThrow(CacheMissError);
    expect(compute).not.toHaveBeenCalled();
  });

  it('replay error names the provider, method and how to fix it', async () => {
    const { cache } = setup('replay');

    let caught: unknown;
    try {
      await cache.call('tavily', 'search', ['q'], () => Promise.resolve(1));
      expect.unreachable('replay mode should have thrown on a miss');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CacheMissError);
    const error = caught as CacheMissError;
    expect(error.provider).toBe('tavily');
    expect(error.method).toBe('search');
    expect(error.message).toContain('tavily.search');
    expect(error.message).toContain('cacheMode "live"');
  });

  it('replay serves a recorded value without computing', async () => {
    const store = new MemoryCacheStore();
    const key = await deriveKey({ provider: 'p', method: 'm', args: ['x'] });
    await store.set(key, JSON.stringify(wrapEnvelope('recorded')));

    const cache = new ProviderCache({ store, mode: 'replay' });
    const compute = vi.fn();

    expect(await cache.call('p', 'm', ['x'], compute)).toBe('recorded');
    expect(compute).not.toHaveBeenCalled();
  });

  it('replay treats a corrupt entry as fatal, not as a silent success', async () => {
    const store = new MemoryCacheStore();
    const key = await deriveKey({ provider: 'p', method: 'm', args: ['x'] });
    await store.set(key, 'not json at all');

    const cache = new ProviderCache({ store, mode: 'replay' });
    await expect(cache.call('p', 'm', ['x'], () => Promise.resolve(1))).rejects.toThrow(
      CacheMissError,
    );
  });
});

describe('ttl', () => {
  it('recomputes once the entry is older than the ttl', async () => {
    const store = new MemoryCacheStore();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const cache = new ProviderCache({ store, mode: 'prefer-cache', ttlMs: 1000, now: () => now });
    const compute = vi.fn().mockResolvedValue('v');

    await cache.call('p', 'm', ['x'], compute);
    now = new Date(now.getTime() + 500);
    await cache.call('p', 'm', ['x'], compute);
    expect(compute).toHaveBeenCalledTimes(1);

    now = new Date(now.getTime() + 2000);
    await cache.call('p', 'm', ['x'], compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('treats an entry from a clock ahead of ours as fresh, not expired', async () => {
    const store = new MemoryCacheStore();
    const key = await deriveKey({ provider: 'p', method: 'm', args: ['x'] });
    const future = new Date('2030-01-01T00:00:00.000Z');
    await store.set(key, JSON.stringify(wrapEnvelope('from-the-future', future)));

    const cache = new ProviderCache({
      store,
      mode: 'prefer-cache',
      ttlMs: 1000,
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(await cache.call('p', 'm', ['x'], () => Promise.resolve('recomputed'))).toBe(
      'from-the-future',
    );
  });

  it('a per-call ttl overrides the default', async () => {
    const store = new MemoryCacheStore();
    let now = new Date('2026-01-01T00:00:00.000Z');
    const cache = new ProviderCache({
      store,
      mode: 'prefer-cache',
      ttlMs: 60_000,
      now: () => now,
    });
    const compute = vi.fn().mockResolvedValue('v');

    await cache.call('p', 'm', ['x'], compute, { ttlMs: 100 });
    now = new Date(now.getTime() + 500);
    await cache.call('p', 'm', ['x'], compute, { ttlMs: 100 });
    expect(compute).toHaveBeenCalledTimes(2);
  });
});

describe('replay ignores ttl', () => {
  it('serves a recording older than the ttl, and still fails on a corrupt entry', async () => {
    const store = new MemoryCacheStore();
    const key = await deriveKey({ provider: 'p', method: 'm', args: ['old'] });
    await store.set(
      key,
      JSON.stringify(wrapEnvelope('recorded', new Date('2026-01-15T12:00:00Z'))),
    );
    const bad = await deriveKey({ provider: 'p', method: 'm', args: ['bad'] });
    await store.set(bad, '{not json');
    const cache = new ProviderCache({
      store,
      mode: 'replay',
      ttlMs: 1000,
      now: () => new Date('2027-06-01T00:00:00.000Z'),
    });
    const never = () => Promise.reject(new Error('computed'));
    expect(await cache.call('p', 'm', ['old'], never)).toBe('recorded');
    await expect(cache.call('p', 'm', ['bad'], never)).rejects.toBeInstanceOf(CacheMissError);
    expect(cache.stats).toEqual({ hits: 1, misses: 1 });
  });
});

describe('date bucket', () => {
  it('separates keys across days when bucketing by day', async () => {
    const store = new MemoryCacheStore();
    let now = new Date('2026-01-01T12:00:00.000Z');
    const cache = new ProviderCache({ store, mode: 'prefer-cache', now: () => now });
    const compute = vi.fn().mockResolvedValue('v');

    await cache.call('p', 'm', ['x'], compute, { bucket: 'day' });
    now = new Date('2026-01-02T12:00:00.000Z');
    await cache.call('p', 'm', ['x'], compute, { bucket: 'day' });

    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('ignores the bucket in replay mode, so a fixture stays findable as the calendar moves', async () => {
    const store = new MemoryCacheStore();
    // Recorded with no bucket, which is what replay mode always looks for.
    const key = await deriveKey({ provider: 'p', method: 'm', args: ['x'] });
    await store.set(key, JSON.stringify(wrapEnvelope('recorded')));

    const cache = new ProviderCache({
      store,
      mode: 'replay',
      now: () => new Date('2030-06-15T00:00:00.000Z'),
    });

    expect(
      await cache.call('p', 'm', ['x'], () => Promise.resolve('nope'), { bucket: 'day' }),
    ).toBe('recorded');
  });
});

describe('withCache', () => {
  interface Fake {
    nearest(url: string): Promise<string>;
    save(url: string): Promise<string>;
  }

  function makeFake() {
    const calls: string[] = [];
    const fake: Fake = {
      nearest: (url) => {
        calls.push(`nearest:${url}`);
        return Promise.resolve(`snapshot-of-${url}`);
      },
      save: (url) => {
        calls.push(`save:${url}`);
        return Promise.resolve(`saved-${url}`);
      },
    };
    return { fake, calls };
  }

  it('caches the named methods', async () => {
    const { cache } = setup('prefer-cache');
    const { fake, calls } = makeFake();
    const wrapped = withCache('archive', fake, cache, ['nearest']);

    expect(await wrapped.nearest('a')).toBe('snapshot-of-a');
    expect(await wrapped.nearest('a')).toBe('snapshot-of-a');
    expect(calls).toEqual(['nearest:a']);
  });

  it('leaves unnamed methods uncached, so a mutation is never replayed', async () => {
    // Archive.save() submits to Save Page Now. Serving it from cache would skip the write
    // it was called for, which is why the method list is explicit.
    const { cache } = setup('prefer-cache');
    const { fake, calls } = makeFake();
    const wrapped = withCache('archive', fake, cache, ['nearest']);

    await wrapped.save('a');
    await wrapped.save('a');
    expect(calls).toEqual(['save:a', 'save:a']);
  });

  it('keys by arguments, so different inputs do not collide', async () => {
    const { cache } = setup('prefer-cache');
    const { fake, calls } = makeFake();
    const wrapped = withCache('archive', fake, cache, ['nearest']);

    await wrapped.nearest('a');
    await wrapped.nearest('b');
    expect(calls).toEqual(['nearest:a', 'nearest:b']);
  });

  it('rejects a method name that is not a function', () => {
    const { cache } = setup('prefer-cache');
    expect(() =>
      withCache('archive', { nearest: 'oops' } as unknown as Fake, cache, ['nearest']),
    ).toThrow(/not a function/);
  });

  it('preserves access to methods it did not wrap', () => {
    const { cache } = setup('prefer-cache');
    const { fake } = makeFake();
    const wrapped = withCache('archive', fake, cache, ['nearest']);
    expect(typeof wrapped.save).toBe('function');
  });
});

describe('MemoryCacheStore', () => {
  it('round-trips a value', async () => {
    const store = new MemoryCacheStore();
    await store.set('k', 'v');
    expect(await store.get('k')).toBe('v');
  });

  it('returns undefined for an unknown key', async () => {
    expect(await new MemoryCacheStore().get('missing')).toBeUndefined();
  });

  it('expires an entry past its ttl', async () => {
    vi.useFakeTimers();
    try {
      const store = new MemoryCacheStore();
      await store.set('k', 'v', { ttlMs: 1000 });
      vi.advanceTimersByTime(1500);
      expect(await store.get('k')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('evicts the least recently used entry past its capacity', async () => {
    const store = new MemoryCacheStore(2);
    await store.set('a', '1');
    await store.set('b', '2');
    await store.get('a'); // 'a' becomes most recent, so 'b' is next out
    await store.set('c', '3');

    expect(await store.get('a')).toBe('1');
    expect(await store.get('b')).toBeUndefined();
    expect(await store.get('c')).toBe('3');
  });

  it('deletes a key', async () => {
    const store = new MemoryCacheStore();
    await store.set('k', 'v');
    await store.delete('k');
    expect(await store.get('k')).toBeUndefined();
  });
});

describe('TieredCacheStore', () => {
  it('serves from the front without touching the back', async () => {
    const front = new MemoryCacheStore();
    const back = new MemoryCacheStore();
    const tiered = new TieredCacheStore(front, back);

    await tiered.set('k', 'v');
    const spy = vi.spyOn(back, 'get');
    expect(await tiered.get('k')).toBe('v');
    expect(spy).not.toHaveBeenCalled();
  });

  it('promotes a back hit into the front', async () => {
    const front = new MemoryCacheStore();
    const back = new MemoryCacheStore();
    await back.set('k', 'v');

    const tiered = new TieredCacheStore(front, back);
    expect(await tiered.get('k')).toBe('v');
    expect(await front.get('k')).toBe('v');
  });

  it('writes through to both', async () => {
    const front = new MemoryCacheStore();
    const back = new MemoryCacheStore();
    await new TieredCacheStore(front, back).set('k', 'v');

    expect(await front.get('k')).toBe('v');
    expect(await back.get('k')).toBe('v');
  });
});
