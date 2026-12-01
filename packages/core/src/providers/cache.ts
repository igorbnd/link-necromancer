/**
 * Content-addressed provider cache (requirements 10.7, 10.8).
 *
 * This is not an optimization bolted on at the end. It is three things at once:
 *
 *  - the test fixture store, via `replay` mode, which is how no test touches the network;
 *  - the demo determinism mechanism, since a pre-warmed scan cannot be derailed by a live site;
 *  - the free-tier budget, because a cache hit costs a KV read rather than an external fetch.
 *
 * Every provider call goes through here. Nothing calls a provider directly.
 */

import type { CacheMode } from '../config/schema.js';
import type { CacheStore } from './cache-store.js';
import { readEnvelope, wrapEnvelope } from './cache-store.js';

/**
 * Bumped when key derivation changes. Part of every key, so a change invalidates cleanly
 * instead of silently returning values derived under different rules.
 */
const KEY_VERSION = 'v1';

export class CacheMissError extends Error {
  readonly key: string;
  readonly provider: string;
  readonly method: string;

  constructor(provider: string, method: string, key: string) {
    super(
      `Cache miss for ${provider}.${method} in replay mode (key ${key}).\n` +
        'Replay mode never reaches the network, so this request has no recorded fixture.\n' +
        'Record it once with cacheMode "live" and commit the new fixture.',
    );
    this.name = 'CacheMissError';
    this.provider = provider;
    this.method = method;
    this.key = key;
  }
}

/**
 * Deterministic JSON for cache keys.
 *
 * Object keys are sorted so that argument construction order cannot produce two keys for one
 * request; array order is preserved because it carries meaning. `undefined` members are dropped,
 * which makes an explicitly-undefined argument equivalent to an absent one.
 */
export function canonicalize(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';

  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value instanceof URL) return JSON.stringify(value.toString());

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);

  return `{${entries.join(',')}}`;
}

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** SHA-256 via Web Crypto, which exists on both Node 20+ and Workers (requirement 12.2). */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return toHex(digest);
}

/** How coarsely a date is folded into the key, for providers whose answer drifts over time. */
export type DateBucket = 'none' | 'day' | 'hour';

export function bucketStamp(bucket: DateBucket, now: Date): string {
  if (bucket === 'none') return '';
  const iso = now.toISOString();
  return bucket === 'day' ? iso.slice(0, 10) : iso.slice(0, 13);
}

export interface CacheKeyParts {
  readonly provider: string;
  readonly method: string;
  readonly args: readonly unknown[];
  readonly bucket?: string;
}

export async function deriveKey(parts: CacheKeyParts): Promise<string> {
  const payload = [
    KEY_VERSION,
    parts.provider,
    parts.method,
    parts.bucket ?? '',
    canonicalize(parts.args),
  ].join('\u0000');

  const hash = await sha256Hex(payload);
  // Prefix with the provider so a cache directory is browsable and a stray fixture is traceable.
  return `${parts.provider}/${parts.method}/${hash}`;
}

export interface ProviderCacheOptions {
  readonly store: CacheStore;
  readonly mode: CacheMode;
  /** Default TTL. Individual calls may override it. */
  readonly ttlMs?: number;
  readonly now?: () => Date;
  readonly onEvent?: (event: CacheEvent) => void;
}

export interface CacheEvent {
  readonly kind: 'hit' | 'miss' | 'store' | 'bypass' | 'stale';
  readonly provider: string;
  readonly method: string;
  readonly key: string;
  readonly detail?: string;
}

export interface CallOptions {
  readonly ttlMs?: number;
  /**
   * Folds a date stamp into the key for answers that drift. Ignored in `replay` mode, so a
   * recorded fixture stays findable forever rather than expiring with the calendar.
   */
  readonly bucket?: DateBucket;
  /**
   * Decides whether a computed answer is stored. Return false for an answer that describes a
   * passing condition rather than the world, such as a probe that failed for a reason of our own,
   * so the next run asks again instead of replaying the failure for the whole TTL.
   */
  readonly shouldStore?: (value: unknown) => boolean;
}

export class ProviderCache {
  private readonly store: CacheStore;
  private readonly mode: CacheMode;
  private readonly defaultTtlMs: number | undefined;
  private readonly now: () => Date;
  private readonly onEvent: ((event: CacheEvent) => void) | undefined;

  private hits = 0;
  private misses = 0;

  constructor(options: ProviderCacheOptions) {
    this.store = options.store;
    this.mode = options.mode;
    this.defaultTtlMs = options.ttlMs;
    this.now = options.now ?? (() => new Date());
    this.onEvent = options.onEvent;
  }

  get stats(): { readonly hits: number; readonly misses: number } {
    return { hits: this.hits, misses: this.misses };
  }

  /**
   * Runs `compute` unless the answer is already cached.
   *
   * Modes: `off` never touches the store; `live` always recomputes but still writes, which is
   * how fixtures get recorded; `prefer-cache` reads then computes on a miss; `replay` reads and
   * throws on a miss, so a test cannot silently reach the network.
   */
  async call<T>(
    provider: string,
    method: string,
    args: readonly unknown[],
    compute: () => Promise<T>,
    options: CallOptions = {},
  ): Promise<T> {
    if (this.mode === 'off') {
      this.onEvent?.({ kind: 'bypass', provider, method, key: '' });
      return compute();
    }

    const bucket = this.mode === 'replay' ? 'none' : (options.bucket ?? 'none');
    const key = await deriveKey({
      provider,
      method,
      args,
      bucket: bucketStamp(bucket, this.now()),
    });

    const ttlMs = options.ttlMs ?? this.defaultTtlMs;

    if (this.mode !== 'live') {
      const raw = await this.store.get(key);
      if (raw !== undefined) {
        // A replay is a frozen recording with no fresher source behind it, so TTL does not apply:
        // the demo and the tests must give the same answer next month as on the recording day.
        // A corrupt or unrecognised entry still fails below.
        const result = readEnvelope<T>(raw, this.mode === 'replay' ? undefined : ttlMs, this.now());
        if (result.hit) {
          this.hits += 1;
          this.onEvent?.({ kind: 'hit', provider, method, key });
          return result.value;
        }
        this.onEvent?.({ kind: 'stale', provider, method, key, detail: result.reason });
        // A stale or corrupt entry in replay mode is as fatal as no entry: there is no
        // network to fall back to, and silently returning nothing would look like success.
        if (this.mode === 'replay') {
          this.misses += 1;
          throw new CacheMissError(provider, method, key);
        }
      } else if (this.mode === 'replay') {
        this.misses += 1;
        this.onEvent?.({ kind: 'miss', provider, method, key, detail: 'replay' });
        throw new CacheMissError(provider, method, key);
      }
    }

    this.misses += 1;
    this.onEvent?.({ kind: 'miss', provider, method, key });

    const value = await compute();
    if (options.shouldStore && !options.shouldStore(value)) {
      this.onEvent?.({ kind: 'bypass', provider, method, key, detail: 'not stored' });
      return value;
    }

    await this.store.set(
      key,
      JSON.stringify(wrapEnvelope(value, this.now())),
      ttlMs === undefined ? undefined : { ttlMs },
    );
    this.onEvent?.({ kind: 'store', provider, method, key });

    return value;
  }
}

/** Per-method caching options, keyed by method name. */
export type MethodOptions<T> = Partial<Record<keyof T & string, CallOptions>>;

/**
 * Wraps the named methods of a provider so their results are cached.
 *
 * The method list is explicit rather than "everything", because some provider methods must
 * never be cached — `Archive.save()` submits a page to Save Page Now, and replaying that from
 * cache would silently skip the write it was called for.
 */
export function withCache<T extends object>(
  name: string,
  target: T,
  cache: ProviderCache,
  methods: readonly (keyof T & string)[],
  perMethod: MethodOptions<T> = {},
): T {
  const wrapped = Object.create(target) as T;

  for (const method of methods) {
    const original = target[method];
    if (typeof original !== 'function') {
      throw new TypeError(`Cannot cache ${name}.${method}: not a function`);
    }

    const fn = original as (...args: unknown[]) => Promise<unknown>;
    const options = perMethod[method] ?? {};

    Object.defineProperty(wrapped, method, {
      configurable: true,
      writable: true,
      enumerable: false,
      value: (...args: unknown[]): Promise<unknown> =>
        cache.call(name, method, args, () => fn.apply(target, args), options),
    });
  }

  return wrapped;
}
