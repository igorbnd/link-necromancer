/**
 * The HTTP probe (requirements 4.1, 4.2, 4.6; tasks 7.1 and 7.5).
 *
 * Built on the standard `fetch`, injected, so it runs unchanged on Node and Workers. Redirects are
 * followed here, not by fetch, so the whole chain is recorded, the hop limit is ours, and every hop
 * is checked against the local-host and private-IP rules before it is requested.
 *
 * A failed request is a result, not an exception: `get` always resolves.
 */
import type { ResolvedConfig } from '../config/schema.js';
import { filterUrl } from '../exhume/filter.js';
import type { NetworkErrorKind, ProbeResult } from '../model/types.js';
import { withCache, type ProviderCache } from '../providers/cache.js';
import { PROVIDER_NAMES, type HttpClient } from '../providers/types.js';
import { extractMain } from '../text/extract-main.js';
import { classifyError } from './classify.js';
import type { Limiter } from './limiter.js';
import { parseRetryAfter, withRetry, type Attempt } from './retry.js';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ProbeClientOptions {
  readonly fetch: FetchLike;
  readonly config: ResolvedConfig['probe'];
  readonly limiter?: Limiter;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

const REDIRECT = new Set([301, 302, 303, 307, 308]);
const HTML = /^(text\/html|application\/xhtml\+xml)\b/i;

interface Body {
  readonly bytes: Uint8Array;
  readonly truncated: boolean;
}

/** Read at most `max` bytes, then cancel the stream so a huge body is never downloaded. */
interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}

/**
 * Read at most `max` bytes. Cancelling the rest is fire-and-forget: on Workers, cancelling a body
 * that runs through a TransformStream can wait for the whole upstream body, which turned a
 * 4 MB page into a Workflow step that hung until its 5 minute timeout. The read itself is bounded
 * by `signal`, so a server that stops sending cannot hold the probe either.
 */
async function readCapped(res: Response, max: number, signal?: AbortSignal): Promise<Body> {
  if (!res.body) return { bytes: new Uint8Array(), truncated: false };
  // `Response.body` is typed loosely without the DOM lib; this is the part of the reader we use.
  const reader = (res.body as unknown as { getReader(): ByteReader }).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  const aborted = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(new DOMException('Body read timed out', 'TimeoutError'));
    signal?.addEventListener(
      'abort',
      () => reject(new DOMException('Body read timed out', 'TimeoutError')),
      { once: true },
    );
  });
  aborted.catch(() => undefined);
  for (;;) {
    const { done, value } = await Promise.race([reader.read(), aborted]);
    if (done || !value) break;
    const room = max - total;
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, room));
      total += room;
      truncated = true;
      void reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return { bytes, truncated };
}

function decodeBody(bytes: Uint8Array, contentType: string | undefined): string {
  const label = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  try {
    return new TextDecoder(label ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export function createHttpClient(o: ProbeClientOptions): HttpClient {
  const cfg = o.config;
  const now = o.now ?? (() => Date.now());
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = o.random ?? Math.random;

  async function once(docUrl: string, timeoutMs: number, maxBytes: number): Promise<Attempt> {
    const started = now();
    const fail = (kind: NetworkErrorKind, chain: string[]): Attempt => ({
      result: {
        docUrl,
        ok: false,
        redirectChain: chain.length > 1 ? chain : [],
        bodyTruncated: false,
        networkError: kind,
        elapsedMs: now() - started,
        fromCache: false,
      },
    });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const chain: string[] = [docUrl];
    try {
      let url = docUrl;
      for (let hop = 0; ; hop++) {
        // Every hop, including the first, must be a public http(s) URL.
        const guard = filterUrl(url);
        if (!guard.keep && guard.reason !== 'template') return fail('blocked', chain);

        const res = await o.fetch(url, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': cfg.userAgent,
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          },
        });

        const location = res.headers.get('location');
        if (REDIRECT.has(res.status) && location) {
          void res.body?.cancel().catch(() => undefined);
          let next: string;
          try {
            next = new URL(location, url).href;
          } catch {
            return fail('other', chain);
          }
          if (hop >= cfg.maxRedirects || chain.includes(next)) {
            chain.push(next);
            return fail('too-many-redirects', chain);
          }
          chain.push(next);
          url = next;
          continue;
        }

        const contentType = res.headers.get('content-type') ?? undefined;
        const ok = res.status >= 200 && res.status < 300;
        const body = await readCapped(res, maxBytes, controller.signal);
        // Close the connection behind a truncated body. Cancelling the reader alone can leave it
        // open on Workers, and an invocation has only six: the rest of the scan then queues behind
        // bodies nobody is reading until every fetch fails.
        if (body.truncated) controller.abort();
        const page =
          ok && (contentType === undefined || HTML.test(contentType))
            ? extractMain(decodeBody(body.bytes, contentType), { maxChars: cfg.maxMainTextChars })
            : undefined;
        const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'), now());
        const result: ProbeResult = {
          docUrl,
          ok,
          status: res.status,
          redirectChain: chain.length > 1 ? chain : [],
          finalUrl: url,
          ...(contentType !== undefined ? { contentType } : {}),
          bodyTruncated: body.truncated,
          ...(page ? { page } : {}),
          elapsedMs: now() - started,
          fromCache: false,
        };
        return retryAfterMs !== undefined ? { result, retryAfterMs } : { result };
      }
    } catch (err) {
      return fail(timedOut ? 'timeout' : classifyError(err), chain);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async get(url, opts = {}) {
      const timeoutMs = opts.timeoutMs ?? cfg.timeoutMs;
      const maxBytes = opts.maxBytes ?? cfg.maxBodyBytes;
      const attempt = () => once(url, timeoutMs, maxBytes);
      const run = () =>
        withRetry(attempt, {
          retries: cfg.retries,
          baseDelayMs: cfg.retryBaseDelayMs,
          maxDelayMs: cfg.retryMaxDelayMs,
          sleep,
          random,
        });
      let host: string;
      try {
        host = new URL(url).hostname;
      } catch {
        return (await once(url, timeoutMs, maxBytes)).result; // fails as 'blocked'
      }
      return o.limiter ? o.limiter.run(host, run) : run();
    },
  };
}

/**
 * The cached probe client (task 7.5): results keyed by `http.get(docUrl)` with the configured TTL.
 * The pipeline calls `get(docUrl)` with no options, so the key depends on the URL alone.
 */
/**
 * A probe answer worth remembering. `other` and `blocked` failures describe our own run (a guard,
 * a connection or subrequest limit), not the link, so caching one would replay a transient fault
 * as the link's state for the whole TTL. The first live deploy did exactly that.
 */
export function isCacheableProbe(value: unknown): boolean {
  const r = value as ProbeResult | null;
  const kind = r?.networkError;
  // Rate limits and bot walls (401, 403, 429) pass too, and a cached one would replay the wall.
  const status = r?.status;
  return (
    kind !== 'other' && kind !== 'blocked' && status !== 401 && status !== 403 && status !== 429
  );
}

export function cachedHttpClient(
  client: HttpClient,
  cache: ProviderCache,
  config: Pick<ResolvedConfig['probe'], 'cacheTtlMs'>,
): HttpClient {
  return withCache(PROVIDER_NAMES.http, client, cache, ['get'], {
    get: { ttlMs: config.cacheTtlMs, shouldStore: isCacheableProbe },
  });
}
