/**
 * Task 4.9: the free plan allows 10 ms of CPU per Workflow step, and a step that exceeds it fails
 * deterministically, so Workflows retries it forever. The two CPU-heavy pieces are HTML-to-text
 * extraction and the shingle similarity. This measures them on worst-case input at the free batch
 * size, in Node, which is a proxy: a cold Workers isolate is slower, so the margin below is
 * deliberately wide. The real number comes from the deployed spike (task 1.4).
 */
import { describe, expect, it } from 'vitest';
import { extractMain, NecroConfig, similarity } from '@necro/core';
import { memoryKv } from './kv.js';
import { CAPS, jobConfig } from './scan-job.js';

const cfg = NecroConfig.parse({});
const opts = { weights: cfg.autopsy.weights, shingleSize: cfg.autopsy.shingleSize };

/** A page at the body cap (512 KB) of dense, link-heavy markup, the worst case for the parser. */
function heaviestPage(): string {
  const row =
    '<div class="card"><h2>Section heading here</h2><p>Some <a href="/x">linked words</a> and <b>bold</b> text &amp; entities &eacute; in a paragraph of prose that repeats.</p><ul><li>one</li><li>two</li></ul></div>\n';
  let html =
    '<html><head><title>Heavy page</title><script>var x=1</script></head><body><nav>menu</nav>';
  while (html.length < 512 * 1024) html += row;
  return html + '</body></html>';
}

const text = (seed: number): string =>
  Array.from({ length: 3500 }, (_, i) => `word${(i * seed) % 900}`)
    .join(' ')
    .slice(0, cfg.probe.maxMainTextChars);

/**
 * Fastest of several runs after a warm-up. Wall time, not `process.cpuUsage`: test files run on
 * parallel threads and `cpuUsage` counts them all. For synchronous CPU-bound work the minimum
 * wall time is a good estimate of CPU time.
 */
function cpuMs(fn: () => void, runs = 9): number {
  fn(); // warm the JIT: a deployed isolate serves many requests, but the first one is the risky one
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  return Math.min(...times);
}

describe('free-tier step CPU (proxy)', () => {
  it('uses the free batch size the design specifies', () => {
    expect(CAPS.free.batchLinks).toBe(2);
  });

  it('the free plan reads at most 64 KB of any page, the paid plan 512 KB', () => {
    expect(CAPS.free.maxBodyBytes).toBe(64 * 1024);
    expect(CAPS.paid.maxBodyBytes).toBe(512 * 1024);
    expect(
      jobConfig(
        { kv: memoryKv(), fetch: () => Promise.reject(new Error('unused')), plan: 'free' },
        CAPS.free,
      ).probe.maxBodyBytes,
    ).toBe(CAPS.free.maxBodyBytes);
  });

  // Timing is machine-dependent, so this asserts the relation the design relies on, measured
  // under the same load: parsing the capped body is much cheaper than the uncapped one. The
  // absolute numbers are printed below and recorded in the usage log. The real 10 ms check is the
  // deployed spike (task 1.4).
  it('the cap makes the heaviest page several times cheaper to parse', () => {
    const full = heaviestPage();
    const capped = full.slice(0, CAPS.free.maxBodyBytes);
    const slow = cpuMs(() => extractMain(full, { maxChars: cfg.probe.maxMainTextChars }));
    const fast = cpuMs(() => extractMain(capped, { maxChars: cfg.probe.maxMainTextChars }));
    expect(fast * 3).toBeLessThan(slow);
  });

  it('comparing two 20k-character pages is cheaper than parsing a capped page', () => {
    const capped = heaviestPage().slice(0, CAPS.free.maxBodyBytes);
    const a = { mainText: text(7), headings: ['A', 'B'], title: 'T', textLength: 20000 };
    const b = { mainText: text(11), headings: ['A', 'C'], title: 'T', textLength: 20000 };
    const sim = cpuMs(() => similarity(a, b, opts));
    const parse = cpuMs(() => extractMain(capped, { maxChars: cfg.probe.maxMainTextChars }));
    expect(sim).toBeLessThan(parse * 2);
  });
});

describe('measurements (printed, not asserted)', () => {
  it('reports the numbers for the log', () => {
    const html = heaviestPage();
    const ex = cpuMs(() => extractMain(html, { maxChars: cfg.probe.maxMainTextChars }));
    const capped = heaviestPage().slice(0, CAPS.free.maxBodyBytes);
    const exCapped = cpuMs(() => extractMain(capped, { maxChars: cfg.probe.maxMainTextChars }));
    const a = { mainText: text(7), headings: ['A'], title: 'T', textLength: 20000 };
    const b = { mainText: text(11), headings: ['A'], title: 'T', textLength: 20000 };
    const sim = cpuMs(() => similarity(a, b, opts));
    // eslint-disable-next-line no-console -- the numbers go in the usage log
    console.log(
      `CPU extractMain(512KB)=${ex.toFixed(2)}ms extractMain(64KB)=${exCapped.toFixed(2)}ms similarity(20k)=${sim.toFixed(2)}ms`,
    );
    expect(ex).toBeGreaterThanOrEqual(0);
  });
});
