/**
 * Workers KV cache store. **Cloudflare Workers only.**
 *
 * The `-workers` suffix exempts this file from the runtime-neutrality check, though it needs no
 * exemption today: it imports nothing host-specific. The binding is passed in rather than
 * imported, so core takes no dependency on `@cloudflare/workers-types`.
 *
 * On the free plan this is what makes a scan affordable. KV reads count against the 1,000
 * Cloudflare-service subrequests per invocation, not the 50 external ones, so a warm cache
 * barely touches the budget that actually constrains a scan.
 */

import type { CacheStore } from './cache-store.js';

/**
 * The slice of Cloudflare's `KVNamespace` this store uses.
 *
 * Declared structurally so a test can pass a fake and core needs no Cloudflare types.
 */
export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { readonly expirationTtl?: number }): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

export interface KvCacheStoreOptions {
  readonly namespace: KvNamespaceLike;
  /** Prefixes every key, so one namespace can hold caches for several deployments. */
  readonly prefix?: string;
}

/** KV's minimum expiration. A shorter TTL is rejected, so it is raised to this floor. */
const MIN_EXPIRATION_SECONDS = 60;

export class KvCacheStore implements CacheStore {
  private readonly namespace: KvNamespaceLike;
  private readonly prefix: string;

  constructor(options: KvCacheStoreOptions) {
    this.namespace = options.namespace;
    this.prefix = options.prefix === undefined ? '' : `${options.prefix}:`;
  }

  private keyFor(key: string): string {
    return `${this.prefix}${key}`;
  }

  async get(key: string): Promise<string | undefined> {
    const value = await this.namespace.get(this.keyFor(key));
    return value === null ? undefined : value;
  }

  async set(key: string, value: string, options?: { readonly ttlMs?: number }): Promise<void> {
    const ttlMs = options?.ttlMs;

    if (ttlMs === undefined) {
      await this.namespace.put(this.keyFor(key), value);
      return;
    }

    // KV counts expiry in seconds and refuses anything under a minute. The cache also checks
    // age from the envelope, so a floored TTL here cannot serve a stale value — KV just keeps
    // the key slightly longer than asked.
    const seconds = Math.max(MIN_EXPIRATION_SECONDS, Math.ceil(ttlMs / 1000));
    await this.namespace.put(this.keyFor(key), value, { expirationTtl: seconds });
  }

  async delete(key: string): Promise<void> {
    await this.namespace.delete(this.keyFor(key));
  }
}
