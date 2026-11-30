/**
 * Cache storage abstraction.
 *
 * The cache logic in `cache.ts` holds no storage calls of its own (requirement 12.6): it talks
 * to this interface, so the same decorator works against memory in tests, the filesystem under
 * the CLI, and Workers KV in the dashboard.
 *
 * Values are strings because that is the lowest common denominator — KV stores strings, files
 * hold text, and a Map holds anything. Serialization is the cache's business, not the store's.
 */

export interface CacheStore {
  get(key: string): Promise<string | undefined>;
  /** `ttlMs` is advisory: the cache also stamps entries and checks age itself. */
  set(key: string, value: string, options?: { readonly ttlMs?: number }): Promise<void>;
  delete?(key: string): Promise<void>;
}

/**
 * Envelope around every cached value.
 *
 * `storedAt` is what lets the cache enforce a TTL even when the store cannot. KV expires keys
 * natively, a Map does not, and a file certainly does not — so age is checked in one place
 * rather than reimplemented per backend.
 */
export interface CacheEnvelope<T> {
  /** Bumped when this envelope shape changes, which invalidates every existing entry. */
  readonly v: 1;
  readonly storedAt: string;
  readonly value: T;
}

export const ENVELOPE_VERSION = 1 as const;

export function wrapEnvelope<T>(value: T, now: Date = new Date()): CacheEnvelope<T> {
  return { v: ENVELOPE_VERSION, storedAt: now.toISOString(), value };
}

/** Returns the value if the envelope is intact and within `ttlMs`, otherwise undefined. */
export function readEnvelope<T>(
  raw: string,
  ttlMs: number | undefined,
  now: Date = new Date(),
): { readonly hit: true; readonly value: T } | { readonly hit: false; readonly reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { hit: false, reason: 'corrupt JSON' };
  }

  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { v?: unknown }).v !== ENVELOPE_VERSION
  ) {
    return { hit: false, reason: 'unrecognised envelope version' };
  }

  const envelope = parsed as CacheEnvelope<T>;
  if (ttlMs !== undefined) {
    const age = now.getTime() - new Date(envelope.storedAt).getTime();
    // A negative age means the entry was written by a clock ahead of ours. Treat it as fresh
    // rather than expired: discarding it would cause a confusing re-fetch loop.
    if (age > ttlMs) return { hit: false, reason: `expired after ${String(age)}ms` };
  }

  return { hit: true, value: envelope.value };
}

/**
 * In-memory store. Runtime-neutral, so it works on Node and Workers alike.
 *
 * Used directly in tests, and as a per-invocation front for the slower backends — an agent or a
 * Workflow re-checks the same URLs repeatedly within one run.
 */
export class MemoryCacheStore implements CacheStore {
  private readonly entries = new Map<string, { value: string; expiresAt?: number }>();

  constructor(private readonly maxEntries = 5000) {}

  get(key: string): Promise<string | undefined> {
    const entry = this.entries.get(key);
    if (entry === undefined) return Promise.resolve(undefined);

    if (entry.expiresAt !== undefined && Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      return Promise.resolve(undefined);
    }

    // Refresh recency for the LRU eviction below.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return Promise.resolve(entry.value);
  }

  set(key: string, value: string, options?: { readonly ttlMs?: number }): Promise<void> {
    this.entries.delete(key);
    this.entries.set(key, {
      value,
      ...(options?.ttlMs === undefined ? {} : { expiresAt: Date.now() + options.ttlMs }),
    });

    // Map preserves insertion order, so the first key is the least recently used.
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      this.entries.delete(oldest.value);
    }
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Chains two stores: reads hit the front first, writes go to both. */
export class TieredCacheStore implements CacheStore {
  constructor(
    private readonly front: CacheStore,
    private readonly back: CacheStore,
  ) {}

  async get(key: string): Promise<string | undefined> {
    const hot = await this.front.get(key);
    if (hot !== undefined) return hot;

    const cold = await this.back.get(key);
    if (cold !== undefined) await this.front.set(key, cold);
    return cold;
  }

  async set(key: string, value: string, options?: { readonly ttlMs?: number }): Promise<void> {
    await this.front.set(key, value, options);
    await this.back.set(key, value, options);
  }

  async delete(key: string): Promise<void> {
    await this.front.delete?.(key);
    await this.back.delete?.(key);
  }
}
