import { describe, expect, it } from 'vitest';
import type { ProbeResult } from '../model/types.js';
import { backoffDelay, isRetryable, parseRetryAfter, withRetry, type Attempt } from './retry.js';

const res = (over: Partial<ProbeResult>): ProbeResult => ({
  docUrl: 'https://a.example/',
  ok: false,
  redirectChain: [],
  bodyTruncated: false,
  elapsedMs: 1,
  fromCache: false,
  ...over,
});

const opts = (sleeps: number[], over = {}) => ({
  retries: 3,
  baseDelayMs: 100,
  maxDelayMs: 10_000,
  sleep: (ms: number) => {
    sleeps.push(ms);
    return Promise.resolve();
  },
  random: () => 1,
  ...over,
});

describe('isRetryable', () => {
  it.each([
    [{ status: 429 }, true],
    [{ status: 500 }, true],
    [{ status: 503 }, true],
    [{ status: 404 }, false],
    [{ status: 403 }, false],
    [{ status: 200, ok: true }, false],
    [{ status: 301 }, false],
    [{ networkError: 'dns' as const }, true],
    [{ networkError: 'timeout' as const }, true],
    [{ networkError: 'connection-reset' as const }, true],
    [{ networkError: 'tls' as const }, true],
    [{ networkError: 'too-many-redirects' as const }, false],
    [{ networkError: 'blocked' as const }, false],
  ])('%j -> %s', (over, expected) => {
    expect(isRetryable(res(over))).toBe(expected);
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds', () => expect(parseRetryAfter('7', 0)).toBe(7000));
  it('reads an HTTP date relative to now', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:30 GMT', now)).toBe(30_000);
  });
  it('clamps a past date to 0', () => {
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:00 GMT', Date.parse('2026-02-01'))).toBe(0);
  });
  it.each([null, undefined, '', 'soon'])('ignores %j', (v) =>
    expect(parseRetryAfter(v, 0)).toBeUndefined(),
  );
});

describe('backoffDelay', () => {
  const base = { baseDelayMs: 100, maxDelayMs: 1000 };
  it('doubles each retry', () => {
    expect([0, 1, 2].map((n) => backoffDelay(n, { ...base, random: () => 1 }))).toEqual([
      100, 200, 400,
    ]);
  });
  it('jitters within [d/2, d]', () => {
    expect(backoffDelay(1, { ...base, random: () => 0 })).toBe(100);
    expect(backoffDelay(1, { ...base, random: () => 0.5 })).toBe(150);
  });
  it('caps at maxDelayMs', () => {
    expect(backoffDelay(10, { ...base, random: () => 1 })).toBe(1000);
  });
});

describe('withRetry', () => {
  const script = (attempts: Attempt[]) => {
    let i = 0;
    return {
      run: () => Promise.resolve(attempts[Math.min(i++, attempts.length - 1)] as Attempt),
      calls: () => i,
    };
  };

  it('returns a good first result without sleeping', async () => {
    const sleeps: number[] = [];
    const s = script([{ result: res({ ok: true, status: 200 }) }]);
    expect((await withRetry(s.run, opts(sleeps))).status).toBe(200);
    expect(s.calls()).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('retries a 503 with exponential delays, then succeeds', async () => {
    const sleeps: number[] = [];
    const s = script([
      { result: res({ status: 503 }) },
      { result: res({ status: 503 }) },
      { result: res({ ok: true, status: 200 }) },
    ]);
    expect((await withRetry(s.run, opts(sleeps))).status).toBe(200);
    expect(sleeps).toEqual([100, 200]);
  });

  it('gives up after the configured retries and returns the last failure', async () => {
    const sleeps: number[] = [];
    const s = script([{ result: res({ networkError: 'timeout' }) }]);
    const out = await withRetry(s.run, opts(sleeps));
    expect(out.networkError).toBe('timeout');
    expect(s.calls()).toBe(4);
    expect(sleeps).toHaveLength(3);
  });

  it('honours Retry-After over the computed delay, bounded by the max', async () => {
    const sleeps: number[] = [];
    const s = script([
      { result: res({ status: 429 }), retryAfterMs: 2500 },
      { result: res({ status: 429 }), retryAfterMs: 999_999 },
      { result: res({ ok: true, status: 200 }) },
    ]);
    await withRetry(s.run, opts(sleeps));
    expect(sleeps).toEqual([2500, 10_000]);
  });

  it('does not retry a 404', async () => {
    const sleeps: number[] = [];
    const s = script([{ result: res({ status: 404 }) }]);
    expect((await withRetry(s.run, opts(sleeps))).status).toBe(404);
    expect(s.calls()).toBe(1);
  });

  it('retries nothing when retries is 0', async () => {
    const s = script([{ result: res({ status: 500 }) }]);
    await withRetry(s.run, opts([], { retries: 0 }));
    expect(s.calls()).toBe(1);
  });
});
