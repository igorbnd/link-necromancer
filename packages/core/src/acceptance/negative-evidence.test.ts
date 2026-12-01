/**
 * Task 12.6 at pipeline level (success criterion 2). The verifier is replaced by one that returns
 * a plausible, confident, fabricated quote pair. The pipeline must produce no live-successor fix
 * and record `ungrounded-quote` as the reason, for every candidate it considered.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunReport } from '../model/types.js';
import type { Llm } from '../providers/types.js';
import { collectEdits } from '../scan.js';
import { buildHauntedRepo, runHaunted } from './harness.test-util.js';

const fabricating: Llm = {
  classify: () => Promise.reject(new Error('the classifier is not needed in this test')),
  listModels: () => Promise.resolve([]),
  verify: () =>
    Promise.resolve({
      matchScore: 0.99,
      reason: 'Identical page, moved to a new path.',
      oldQuote:
        'The reference guarantees backwards compatibility for every function for a full decade',
      newQuote:
        'The reference guarantees backwards compatibility for every function for a full decade',
      sameTopicDifferentContent: false,
    }),
};

let repo: ReturnType<typeof buildHauntedRepo>;
let report: RunReport;
beforeAll(async () => {
  repo = buildHauntedRepo();
  report = await runHaunted(repo.dir, {}, { llm: fabricating });
}, 120_000);
afterAll(() => repo.cleanup());

describe('a verifier that fabricates quotes', () => {
  const considered = () => report.results.flatMap((r) => r.verifications);

  it('had candidates to reject', () => {
    expect(considered().length).toBeGreaterThanOrEqual(3);
  });

  it('is rejected as ungrounded-quote on every candidate, whatever its confidence', () => {
    for (const v of considered()) {
      expect(v.score, v.candidate.url).toBe(0.99);
      expect(v.rejected, v.candidate.url).toBe('ungrounded-quote');
      expect(v.evidence?.grounded).toBe(false);
    }
  });

  it('yields no RESURRECTED link and no best candidate anywhere', () => {
    expect(report.results.filter((r) => r.verdict === 'RESURRECTED')).toEqual([]);
    expect(report.results.filter((r) => r.best !== undefined)).toEqual([]);
  });

  it('never writes a successor URL into an edit', () => {
    const successors = new Set(considered().map((v) => v.candidate.url));
    for (const e of collectEdits(report)) {
      expect(successors.has(e.replacement.split('#')[0] as string), e.replacement).toBe(false);
      expect(e.replacement).toMatch(/^https:\/\/web\.archive\.org\/web\/\d{14}\//);
    }
  });

  it('falls back to the archived copy, which is a different, stated outcome', () => {
    const r = report.results.find(
      (x) => x.link.rawUrl === 'https://docs.example.com/old/api-reference',
    )!;
    expect(r.verdict).toBe('ARCHIVED');
  });
});
