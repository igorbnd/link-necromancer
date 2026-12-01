import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { VERDICTS } from '@necro/core';
import type { LinkResult, RunReport, Verdict } from '@necro/core';
import { renderSummary } from './summary.js';

function result(verdict: Verdict, over: Record<string, unknown> = {}): LinkResult {
  return {
    link: {
      file: 'docs/a.md',
      line: 7,
      rawUrl: 'https://old.example/x',
      byteStart: 0,
      byteEnd: 21,
    },
    condition: { cause: 'HTTP_ERROR' },
    candidates: [],
    verifications: [],
    verdict,
    action: 'flag',
    needsHuman: true,
    ...over,
  } as unknown as LinkResult;
}

function report(results: readonly LinkResult[]): RunReport {
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const r of results) counts[r.verdict] += 1;
  return { results, counts } as unknown as RunReport;
}

describe('renderSummary', () => {
  it('lists every verdict in the table and groups actionable items with URLs and score', () => {
    const out = renderSummary(
      report([
        result('RESURRECTED', {
          action: 'replace',
          best: { score: 0.94, candidate: { url: 'https://new.example/x' } },
        }),
        result('UNRESOLVED'),
        result('ALIVE'),
      ]),
      { color: false },
    );
    for (const v of VERDICTS) expect(out).toContain(v);
    expect(out).toContain('RESURRECTED (1)');
    expect(out).toContain(
      'docs/a.md:7  https://old.example/x  -> https://new.example/x  [HTTP_ERROR, score 0.94]',
    );
    expect(out).toContain('(no replacement)');
    expect(out).not.toContain('ALIVE (');
  });

  it('emits no ANSI escapes with color off and some with color on', () => {
    const r = report([result('UNRESOLVED')]);
    expect(renderSummary(r, { color: false })).not.toContain('\u001b');
    expect(renderSummary(r, { color: true })).toContain('\u001b[');
  });

  it('property: stripping ANSI from the coloured output gives the plain output', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...VERDICTS), { maxLength: 12 }), (vs) => {
        const r = report(vs.map((v) => result(v)));
        // eslint-disable-next-line no-control-regex
        const stripped = renderSummary(r, { color: true }).replace(/\u001b\[[0-9;]*m/g, '');
        expect(stripped).toBe(renderSummary(r, { color: false }));
      }),
    );
  });
});
