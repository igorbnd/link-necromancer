import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLimiter } from './limiter.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A task that records when it started and holds its slot for `ms`. */
function tracker() {
  let active = 0;
  let peak = 0;
  const starts: { host: string; at: number }[] = [];
  const task = (host: string, ms: number) => async () => {
    active++;
    peak = Math.max(peak, active);
    starts.push({ host, at: Date.now() });
    await new Promise((r) => setTimeout(r, ms));
    active--;
  };
  return { task, starts, peak: () => peak };
}

describe('createLimiter', () => {
  it('never exceeds the per-host concurrency', async () => {
    const limiter = createLimiter({
      perHostConcurrency: 2,
      perHostMinIntervalMs: 0,
      globalConcurrency: 50,
    });
    const t = tracker();
    const all = Promise.all(
      Array.from({ length: 8 }, () => limiter.run('a.example', t.task('a.example', 100))),
    );
    await vi.advanceTimersByTimeAsync(1000);
    await all;
    expect(t.peak()).toBe(2);
    expect(t.starts).toHaveLength(8);
  });

  it('spaces requests to one host by the minimum interval', async () => {
    const limiter = createLimiter({
      perHostConcurrency: 5,
      perHostMinIntervalMs: 500,
      globalConcurrency: 50,
    });
    const t = tracker();
    const all = Promise.all(
      Array.from({ length: 4 }, () => limiter.run('a.example', t.task('a.example', 1))),
    );
    await vi.advanceTimersByTimeAsync(5000);
    await all;
    const gaps = t.starts.slice(1).map((s, i) => s.at - (t.starts[i] as { at: number }).at);
    expect(gaps.every((g) => g >= 500)).toBe(true);
  });

  it('does not make different hosts wait for each other', async () => {
    const limiter = createLimiter({
      perHostConcurrency: 1,
      perHostMinIntervalMs: 500,
      globalConcurrency: 50,
    });
    const t = tracker();
    const all = Promise.all(['a', 'b', 'c'].map((h) => limiter.run(h, t.task(h, 1))));
    await vi.advanceTimersByTimeAsync(10);
    await all;
    expect(new Set(t.starts.map((s) => s.at)).size).toBe(1);
  });

  it('never exceeds the global concurrency across hosts', async () => {
    const limiter = createLimiter({
      perHostConcurrency: 2,
      perHostMinIntervalMs: 0,
      globalConcurrency: 3,
    });
    const t = tracker();
    const all = Promise.all(
      Array.from({ length: 20 }, (_, i) => limiter.run(`h${i}.example`, t.task(`h${i}`, 50))),
    );
    await vi.advanceTimersByTimeAsync(2000);
    await all;
    expect(t.peak()).toBe(3);
    expect(t.starts).toHaveLength(20);
  });

  it('does not let one slow host starve the others of global slots', async () => {
    const limiter = createLimiter({
      perHostConcurrency: 1,
      perHostMinIntervalMs: 0,
      globalConcurrency: 2,
    });
    const t = tracker();
    const t0 = Date.now();
    const slow = Array.from({ length: 5 }, () => limiter.run('slow.example', t.task('slow', 1000)));
    const fast = limiter.run('fast.example', t.task('fast', 1));
    await vi.advanceTimersByTimeAsync(10);
    await fast;
    expect(t.starts.find((s) => s.host === 'fast')?.at).toBeLessThan(t0 + 100);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(slow);
  });

  it('releases the slot when a task throws', async () => {
    const limiter = createLimiter({
      perHostConcurrency: 1,
      perHostMinIntervalMs: 0,
      globalConcurrency: 1,
    });
    await expect(limiter.run('a', () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(limiter.run('a', () => Promise.resolve(7))).resolves.toBe(7);
  });
});
