/**
 * The slice of Cloudflare KV this app uses, as a structural type, so the worker modules typecheck
 * and test without Workers globals. A real `KVNamespace` satisfies it.
 */
import type { CacheStore } from '@necro/core';

export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete?(key: string): Promise<void>;
}

/** KV rejects an `expirationTtl` under 60 seconds. */
export const KV_MIN_TTL_SECONDS = 60;

/** In-memory KV for tests and `replay`-style local runs. Honours TTLs against an injected clock. */
export function memoryKv(now: () => number = Date.now): KvLike & { readonly size: number } {
  const map = new Map<string, { value: string; expires?: number }>();
  return {
    get size() {
      return map.size;
    },
    get: (key) => {
      const hit = map.get(key);
      if (!hit) return Promise.resolve(null);
      if (hit.expires !== undefined && hit.expires <= now()) {
        map.delete(key);
        return Promise.resolve(null);
      }
      return Promise.resolve(hit.value);
    },
    put: (key, value, options) => {
      map.set(key, {
        value,
        ...(options?.expirationTtl !== undefined
          ? { expires: now() + options.expirationTtl * 1000 }
          : {}),
      });
      return Promise.resolve();
    },
    delete: (key) => {
      map.delete(key);
      return Promise.resolve();
    },
  };
}

/**
 * The core provider cache, backed by KV (task 1.3), so cached provider answers are shared across
 * invocations and Workflow steps. The cache itself enforces TTLs from the envelope; the KV expiry
 * only keeps the namespace from growing without bound.
 */
export function kvCacheStore(kv: KvLike, prefix = 'cache:'): CacheStore {
  return {
    async get(key) {
      return (await kv.get(prefix + key)) ?? undefined;
    },
    async set(key, value, options) {
      const ttl = options?.ttlMs !== undefined ? Math.ceil(options.ttlMs / 1000) : undefined;
      await kv.put(
        prefix + key,
        value,
        ttl !== undefined ? { expirationTtl: Math.max(ttl, KV_MIN_TTL_SECONDS) } : undefined,
      );
    },
    async delete(key) {
      await kv.delete?.(prefix + key);
    },
  };
}
