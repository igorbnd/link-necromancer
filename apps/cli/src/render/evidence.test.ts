import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { LinkResult, RunReport } from '@necro/core';
import { formatArchiveTimestamp, renderEvidence } from './evidence.js';

function fix(over: Record<string, unknown> = {}): LinkResult {
  return {
    link: {
      file: 'docs/a.md',
      line: 7,
      rawUrl: 'https://old.example/x',
      byteStart: 0,
      byteEnd: 21,
    },
    condition: { cause: 'HTTP_ERROR' },
    verdict: 'RESURRECTED',
    action: 'replace',
    best: {
      score: 0.94,
      candidate: { url: 'https://new.example/x' },
      evidence: {
        oldQuote: 'stable across\nminor versions',
        newQuote: 'stable across minor versions',
        oldSource: { kind: 'archive', timestamp: '20190311120000' },
        newSource: { url: 'https://new.example/x' },
        grounded: true,
      },
    },
    ...over,
  } as unknown as LinkResult;
}

const report = (results: readonly LinkResult[]): RunReport => ({ results }) as unknown as RunReport;

describe('renderEvidence', () => {
  it('prints both quotes and the archive timestamp for a fix', () => {
    const out = renderEvidence(report([fix()]));
    expect(out).toContain('"stable across minor versions"');
    expect(out).toContain('Old page quote:   "stable across minor versions"');
    expect(out).toContain('New page quote:   "stable across minor versions"');
    expect(out).toContain('Archive snapshot: 2019-03-11 12:00 UTC');
    expect(out).toContain('docs/a.md:7');
  });

  it('skips results without an edit and returns empty when no fix exists', () => {
    expect(renderEvidence(report([fix({ action: 'flag', verdict: 'DRIFTED' })]))).toBe('');
  });

  it('falls back to the condition snapshot and says when there is no quote pair', () => {
    const out = renderEvidence(
      report([
        fix({
          verdict: 'ARCHIVED',
          best: undefined,
          condition: {
            cause: 'PARKED',
            snapshot: { timestamp: '20180101000000', url: 'https://web.archive.org/web/2018id_/x' },
          },
        }),
      ]),
    );
    expect(out).toContain('Archive snapshot: 2018-01-01 00:00 UTC');
    expect(out).toContain('(none: no quote pair for this fix)');
  });

  it('property: every fix yields one block with both quote labels and a timestamp line', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 8 }), (n) => {
        const out = renderEvidence(report(Array.from({ length: n }, () => fix())));
        const count = (s: string): number => out.split(s).length - 1;
        expect(count('Old page quote:')).toBe(n);
        expect(count('New page quote:')).toBe(n);
        expect(count('Archive snapshot:')).toBe(n);
      }),
    );
  });

  it('leaves non-numeric timestamps as given', () => {
    expect(formatArchiveTimestamp('latest')).toBe('latest');
  });
});
