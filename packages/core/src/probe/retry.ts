/**
 * Retry with exponential backoff and jitter (requirement 4.5, task 7.4).
 *
 * Retries on 429, 5xx and network-level failures. Never on other 4xx, on a redirect loop, or on
 * a blocked URL: those do not change by asking again. A server's `Retry-After` replaces the
 * computed delay, bounded by `maxDelayMs`.
 */
import type { ProbeResult } from '../model/types.js';

export interface Attempt {
  readonly result: ProbeResult;
  /** Parsed `Retry-After`, in milliseconds. */
  readonly retryAfterMs?: number;
}

export interface RetryOptions {
  /** Retries after the first attempt. 3 retries means up to 4 requests, i.e. "3 attempts" of backoff. */
  readonly retries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly sleep: (ms: number) => Promise<void>;
  /** In [0, 1). */
  readonly random: () => number;
}

export function isRetryable(r: ProbeResult): boolean {
  if (r.networkError !== undefined) {
    return r.networkError !== 'too-many-redirects' && r.networkError !== 'blocked';
  }
  return r.status === 429 || (r.status !== undefined && r.status >= 500);
}

/** Seconds or an HTTP date, as milliseconds from `now`. Undefined when absent or unusable. */
export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
  if (value === null || value === undefined) return undefined;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const date = Date.parse(v);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Delay before retry number `n` (0-based): base * 2^n, jittered into [d/2, d], capped. */
export function backoffDelay(
  n: number,
  o: Pick<RetryOptions, 'baseDelayMs' | 'maxDelayMs' | 'random'>,
): number {
  const d = Math.min(o.baseDelayMs * 2 ** n, o.maxDelayMs);
  return Math.floor(d / 2 + (d / 2) * o.random());
}

export async function withRetry(
  run: () => Promise<Attempt>,
  o: RetryOptions,
): Promise<ProbeResult> {
  let attempt = await run();
  for (let n = 0; n < o.retries && isRetryable(attempt.result); n++) {
    const delay =
      attempt.retryAfterMs !== undefined
        ? Math.min(attempt.retryAfterMs, o.maxDelayMs)
        : backoffDelay(n, o);
    await o.sleep(delay);
    attempt = await run();
  }
  return attempt.result;
}
