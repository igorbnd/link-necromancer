/**
 * Task 16.3: the project's definition of done. The whole pipeline, in replay mode, over the
 * haunted repo, must match `expected.json` for every planted case.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyEdits } from '../deliver/edits.js';
import type { RunReport } from '../model/types.js';
import { collectEdits } from '../scan.js';
import { buildHauntedRepo, expected, runHaunted } from './harness.test-util.js';

let repo: ReturnType<typeof buildHauntedRepo>;
let report: RunReport;

beforeAll(async () => {
  repo = buildHauntedRepo();
  report = await runHaunted(repo.dir);
}, 120_000);
afterAll(() => repo.cleanup());

const find = (file: string, rawUrl: string) =>
  report.results.find((r) => r.link.file === file && r.link.rawUrl === rawUrl);

describe('haunted repo, replay mode', () => {
  it('finds exactly the planted links', () => {
    expect(report.results.map((r) => `${r.link.file} ${r.link.rawUrl}`).sort()).toEqual(
      expected.links.map((l) => `${l.file} ${l.rawUrl}`).sort(),
    );
    for (const n of expected.notExtracted)
      expect(report.results.some((r) => r.link.rawUrl === n.rawUrl)).toBe(false);
  });

  it.each(expected.links.map((l) => [l.id, l] as const))(
    '%s: (verdict, cause) matches expected.json',
    (_id, l) => {
      const r = find(l.file, l.rawUrl);
      expect(r, 'link was not scanned').toBeDefined();
      expect({ verdict: r!.verdict, cause: r!.condition.cause, error: r!.error?.message }).toEqual({
        verdict: l.verdict,
        cause: l.cause,
        error: undefined,
      });
    },
  );

  it('read every answer from the recorded fixtures', () => {
    expect(report.stats.cacheMisses).toBe(0);
    expect(report.stats.cacheHits).toBeGreaterThan(20);
    expect(report.fileErrors).toEqual([]);
    expect(report.truncated).toBeUndefined();
  });

  it('never auto-fixes a DRIFTED link, and never touches a healthy one', () => {
    const edits = collectEdits(report);
    for (const r of report.results.filter(
      (x) => x.verdict === 'DRIFTED' || x.verdict === 'ALIVE',
    )) {
      expect(r.action).not.toBe('replace');
      expect(edits.some((e) => e.file === r.link.file && e.byteStart === r.link.byteStart)).toBe(
        false,
      );
    }
  });

  it('produces an edit for exactly the RESURRECTED and ARCHIVED links', () => {
    const want = report.results.filter(
      (r) => r.verdict === 'RESURRECTED' || r.verdict === 'ARCHIVED',
    ).length;
    expect(collectEdits(report)).toHaveLength(want);
    expect(want).toBe(
      expected.links.filter((l) => l.verdict === 'RESURRECTED' || l.verdict === 'ARCHIVED').length,
    );
  });

  it('gives every successor fix two grounded quotes', () => {
    for (const r of report.results.filter((x) => x.verdict === 'RESURRECTED')) {
      expect(r.best?.evidence?.grounded, r.link.rawUrl).toBe(true);
      expect(r.best?.evidence?.oldQuote.length).toBeGreaterThan(0);
      expect(r.best?.evidence?.newQuote.length).toBeGreaterThan(0);
    }
  });

  it('repairs the renamed anchor', () => {
    const r = report.results.find((x) => x.link.fragment === 'legacy-options')!;
    expect(r.best?.anchor).toEqual({
      original: 'legacy-options',
      repaired: 'deprecated-options',
      lost: false,
    });
    expect(collectEdits(report).find((e) => e.expected === r.link.rawUrl)?.replacement).toBe(
      'https://docs.example.com/configuration/reference#deprecated-options',
    );
  });

  it('applies the fixes changing only the URL bytes', () => {
    const edits = collectEdits(report);
    const files = new Map(
      [...new Set(edits.map((e) => e.file))].map(
        (f) => [f, new Uint8Array(readFileSync(join(repo.dir, f)))] as const,
      ),
    );
    const result = applyEdits(files, edits);
    expect(result.outcomes.every((o) => o.status === 'applied')).toBe(true);
    const enc = new TextEncoder();
    for (const [file, patched] of result.files) {
      const before = files.get(file)!;
      const mine = edits.filter((e) => e.file === file);
      const grow = mine.reduce(
        (n, e) => n + enc.encode(e.replacement).length - enc.encode(e.expected).length,
        0,
      );
      expect(patched.length).toBe(before.length + grow);
      // Every byte outside the spans is untouched.
      let i = 0;
      let o = 0;
      for (const e of [...mine].sort((a, b) => a.byteStart - b.byteStart)) {
        expect(
          Buffer.from(patched.subarray(o, o + (e.byteStart - i))).equals(
            Buffer.from(before.subarray(i, e.byteStart)),
          ),
        ).toBe(true);
        o += e.byteStart - i + enc.encode(e.replacement).length;
        i = e.byteEnd;
      }
      expect(Buffer.from(patched.subarray(o)).equals(Buffer.from(before.subarray(i)))).toBe(true);
    }
  });
});

describe('variants', () => {
  for (const v of expected.variants) {
    it(`${v.id}: ${v.verdict} / ${v.cause}`, async () => {
      const base = expected.links.find((l) => l.id === v.baseId)!;
      const r = (await runHaunted(repo.dir, { deliver: v.config })).results.find(
        (x) => x.link.file === base.file && x.link.rawUrl === base.rawUrl,
      )!;
      expect({ verdict: r.verdict, cause: r.condition.cause }).toEqual({
        verdict: v.verdict,
        cause: v.cause,
      });
      expect(collectEdits({ results: [r] })).toEqual([]);
    }, 60_000);
  }
});
