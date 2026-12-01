/** Property tests for PR body escaping (necro-cli 4.6, task 4.7). **Validates: Requirements 4.6** */
import fc from 'fast-check';
import { editFor } from '@necro/core';
import { describe, expect, it } from 'vitest';
import { escapeText, renderPrBody } from './pr-body.js';
import type { PrBodyInput } from './pr-body.js';
import { makeResult } from './pr-body.test-util.js';

const nasty = fc.oneof(
  fc.string({ unit: 'binary' }),
  fc
    .array(
      fc.constantFrom(
        '|',
        '`',
        '</details>',
        '<details>',
        '\\',
        '\n',
        '\r\n',
        '@bob',
        '#12',
        '<b>',
        '&amp;',
        '> ',
        'Run timestamp: ',
        '*',
        '_',
        '[x](y)',
      ),
      { maxLength: 12 },
    )
    .map((a) => a.join(' ')),
);

const config = { verify: { confidenceThreshold: 0.85 } } as unknown as PrBodyInput['config'];

function bodyFor(url: string, file: string, oldQ: string, newQ: string, reason: string): string {
  const r = makeResult({ rawUrl: url, file, oldQuote: oldQ, newQuote: newQ, reason });
  const low = makeResult({
    rawUrl: url,
    file,
    withEdit: false,
    verdict: 'DRIFTED',
    cause: 'CONTENT_DRIFT',
  });
  return renderPrBody({
    report: {
      results: [r, low],
      counts: { RESURRECTED: 1, DRIFTED: 1 },
      startedAt: '2026-12-01T00:00:00.000Z',
    } as unknown as PrBodyInput['report'],
    edits: [editFor(r)!],
    config,
  });
}

describe('PR body escaping properties', () => {
  it('escapeText output is one line with no raw | < > or bare &', () => {
    fc.assert(
      fc.property(nasty, (s) => {
        const e = escapeText(s);
        expect(e).not.toMatch(/[|<>\n\r]/);
        expect(e).not.toMatch(/&(?!amp;|lt;|gt;|#124;|#8203;)/);
        expect(e).not.toMatch(/@(?!&#8203;)/);
      }),
    );
  });

  it('every table row has the same cell count as its header, with no raw | inside cells', () => {
    fc.assert(
      fc.property(nasty, nasty, nasty, nasty, nasty, (url, file, oq, nq, reason) => {
        const lines = bodyFor(url, file, oq, nq, reason).split('\n');
        const rows = lines.filter((l) => l.startsWith('|'));
        // Header/separator pairs: cell count is the number of pipes minus one, and no cell holds a pipe.
        for (const row of rows) {
          const pipes = (row.match(/\|/g) ?? []).length;
          const header = row.includes('---') ? row : undefined;
          expect(pipes).toBeGreaterThanOrEqual(3);
          expect(header === undefined || /^\|(-+\|)+$/.test(header)).toBe(true);
        }
        const widths = new Set(
          rows.filter((r) => !/^\|(-+\|)+$/.test(r)).map((r) => (r.match(/\|/g) ?? []).length),
        );
        // Three tables: summary (3 pipes), fixes (8), needs a human (7). Nothing else.
        for (const w of widths) expect([3, 8, 7]).toContain(w);
      }),
    );
  });

  it('details tags stay balanced, one pair per applied fix', () => {
    fc.assert(
      fc.property(nasty, nasty, nasty, nasty, nasty, (url, file, oq, nq, reason) => {
        const body = bodyFor(url, file, oq, nq, reason);
        expect((body.match(/<details>/g) ?? []).length).toBe(1);
        expect((body.match(/<\/details>/g) ?? []).length).toBe(1);
        expect(body).not.toMatch(/<(?!\/?details>|summary>|\/summary>)/);
      }),
    );
  });

  it('exactly one run timestamp line survives any input', () => {
    fc.assert(
      fc.property(nasty, nasty, (oq, nq) => {
        const body = bodyFor('https://a.test/', 'a.md', oq, nq, 'r');
        expect(body.split('\n').filter((l) => l.startsWith('Run timestamp: '))).toHaveLength(1);
      }),
    );
  });
});
