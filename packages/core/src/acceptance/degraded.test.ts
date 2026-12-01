/**
 * Degraded mode (requirements 5.6, 6.5, 7.7, 10.5, 10.6): no model and no search. The run must
 * complete, say so, and never propose a live successor, because without a model nothing can be
 * proven with quotes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toJsonReport } from '../deliver/report-json.js';
import { toMarkdownReport } from '../deliver/report-md.js';
import { NecroConfig } from '../config/schema.js';
import type { RunReport } from '../model/types.js';
import { collectEdits } from '../scan.js';
import { buildHauntedRepo, expected, runHaunted } from './harness.test-util.js';

let repo: ReturnType<typeof buildHauntedRepo>;
let report: RunReport;
beforeAll(async () => {
  repo = buildHauntedRepo();
  report = await runHaunted(repo.dir, {}, { llm: null, search: null });
}, 120_000);
afterAll(() => repo.cleanup());

describe('no model, no search', () => {
  it('completes with every planted link scanned and no errors', () => {
    expect(report.results).toHaveLength(expected.links.length);
    expect(report.results.filter((r) => r.error)).toEqual([]);
    expect(report.stats.cacheMisses).toBe(0);
  });

  it('proposes no live successor, only archived copies', () => {
    expect(report.results.filter((r) => r.verdict === 'RESURRECTED')).toEqual([]);
    for (const e of collectEdits(report))
      expect(e.replacement).toMatch(/^https:\/\/web\.archive\.org\//);
  });

  it('still catches the zombies and the drift without a model', () => {
    const verdict = (id: string): string => {
      const l = expected.links.find((x) => x.id === id)!;
      return report.results.find((r) => r.link.file === l.file && r.link.rawUrl === l.rawUrl)!
        .verdict;
    };
    expect(verdict('healthy')).toBe('ALIVE');
    expect(verdict('parked')).toBe('ARCHIVED');
    expect(verdict('soft-404')).toBe('ARCHIVED');
    expect(verdict('content-drift')).toBe('DRIFTED');
    expect(verdict('unresolved-reference-style')).toBe('UNRESOLVED');
  });

  it('states degraded mode in both reports', () => {
    const withReasons: RunReport = {
      ...report,
      degraded: { llm: true, search: true, reasons: ['NEBIUS_API_KEY is not set.'] },
    };
    const json = toJsonReport(withReasons, { config: NecroConfig.parse({}) });
    expect(json.degraded.llm).toBe(true);
    expect(toMarkdownReport(json)).toContain('Degraded mode');
  });
});
