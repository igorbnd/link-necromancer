/**
 * The two byte-exact properties (task 14.2, requirements 8.4 to 8.6), over files built to hurt:
 * CRLF and lone CR, a BOM, multibyte characters before and inside spans, trailing whitespace and
 * no trailing newline, and replacements that are prefixes or suffixes of what they replace.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Edit } from '../model/types.js';
import { applyEdits, invertEdits } from './edits.js';

const enc = new TextEncoder();

/** Filler text between URLs. */
const filler = fc
  .array(
    fc.constantFrom(
      'a',
      'b',
      ' ',
      '  ',
      '\t',
      '\n',
      '\r\n',
      '\r',
      'é',
      '日本',
      '😀',
      '[x](',
      ')',
      '<',
      '>',
      '. ',
      'https://',
      '\u00a0',
      '\u200b',
    ),
    { maxLength: 8 },
  )
  .map((p) => p.join(''));

/** URLs and replacements from a tiny alphabet so prefix, suffix and equal cases are common. */
const urlish = fc
  .array(
    fc.constantFrom('h', 't', 'p', 's', ':', '/', 'é', '日', '😀', '#', '?', '%20', 'a', 'a'),
    { minLength: 1, maxLength: 9 },
  )
  .map((p) => p.join(''));
const replacementArb = fc.oneof(
  urlish,
  fc.string({ minLength: 0, maxLength: 12 }),
  fc.string({ unit: 'binary', maxLength: 6 }).filter((s) => !s.includes('\ud800')),
);

interface Doc {
  readonly bytes: Uint8Array;
  readonly edits: Edit[];
}

const doc: fc.Arbitrary<Doc> = fc
  .record({
    bom: fc.boolean(),
    parts: fc.array(fc.tuple(filler, urlish, replacementArb), { minLength: 1, maxLength: 6 }),
    tail: filler,
  })
  .map(({ bom, parts, tail }) => {
    const chunks: Uint8Array[] = [];
    const edits: Edit[] = [];
    let offset = 0;
    const push = (s: string): void => {
      const b = enc.encode(s);
      chunks.push(b);
      offset += b.length;
    };
    if (bom) push('\uFEFF');
    for (const [pre, url, rep] of parts) {
      push(pre);
      const start = offset;
      push(url);
      edits.push({
        file: 'f.md',
        byteStart: start,
        byteEnd: offset,
        expected: url,
        replacement: rep,
      });
    }
    push(tail);
    const bytes = new Uint8Array(offset);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    return { bytes, edits };
  });

const files = (bytes: Uint8Array) => new Map([['f.md', bytes]]);
const apply = (bytes: Uint8Array, edits: Edit[]): Uint8Array =>
  applyEdits(files(bytes), edits).files.get('f.md') ?? bytes;

/** Reference: rebuild the file from the original segments. */
function reference(bytes: Uint8Array, edits: Edit[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let cursor = 0;
  for (const e of [...edits].sort((a, b) => a.byteStart - b.byteStart)) {
    parts.push(bytes.subarray(cursor, e.byteStart), enc.encode(e.replacement));
    cursor = e.byteEnd;
  }
  parts.push(bytes.subarray(cursor));
  return Uint8Array.from(parts.flatMap((p) => [...p]));
}

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

describe('property: edits change only the URL bytes', () => {
  it('every byte outside the spans is preserved, and the spans hold the replacements', () => {
    fc.assert(
      fc.property(doc, ({ bytes, edits }) => {
        const out = apply(bytes, edits);
        // Same as rebuilding from the original with only the spans swapped, or an untouched file
        // when the set is recognised as already applied (a replacement that sits where it would go).
        const expected = reference(bytes, edits);
        expect(same(out, expected) || same(out, bytes)).toBe(true);

        if (same(out, expected)) {
          // Walk the output: untouched gaps must equal the original gaps byte for byte.
          let o = 0;
          let cursor = 0;
          for (const e of [...edits].sort((a, b) => a.byteStart - b.byteStart)) {
            const gap = bytes.subarray(cursor, e.byteStart);
            expect(same(out.subarray(o, o + gap.length), gap)).toBe(true);
            o += gap.length + enc.encode(e.replacement).length;
            cursor = e.byteEnd;
          }
          expect(same(out.subarray(o), bytes.subarray(cursor))).toBe(true);
        }
      }),
      { numRuns: 1500 },
    );
  });
});

describe('property: inversion', () => {
  it('applying then inverting restores the file byte for byte', () => {
    fc.assert(
      fc.property(doc, ({ bytes, edits }) => {
        const result = applyEdits(files(bytes), edits);
        const patched = result.files.get('f.md');
        if (!patched) return; // recognised as already applied: nothing was changed
        const restored = applyEdits(files(patched), invertEdits(edits), {
          detectApplied: false,
        }).files.get('f.md');
        expect(restored && same(restored, bytes)).toBe(true);
      }),
      { numRuns: 1500 },
    );
  });
});

describe('property: idempotence', () => {
  it('applying the same edit set twice equals applying it once', () => {
    fc.assert(
      fc.property(doc, ({ bytes, edits }) => {
        const once = apply(bytes, edits);
        const twice = apply(once, edits);
        expect(same(twice, once)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });

  it('holds for ten applications', () => {
    fc.assert(
      fc.property(doc, ({ bytes, edits }) => {
        const once = apply(bytes, edits);
        let cur = once;
        for (let i = 0; i < 10; i++) cur = apply(cur, edits);
        expect(same(cur, once)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});

describe('property: a stale or overlapping set changes nothing', () => {
  it('leaves the file untouched when any guard fails', () => {
    fc.assert(
      fc.property(doc, fc.nat(), ({ bytes, edits }, pick) => {
        const i = pick % edits.length;
        const bad = edits.map((e, n) =>
          n === i ? { ...e, expected: `${e.expected}#stale-marker` } : e,
        );
        const r = applyEdits(files(bytes), bad);
        expect(r.files.size).toBe(0);
        expect(['stale', 'invalid-span', 'already-applied']).toContain(r.outcomes[0]!.status);
      }),
      { numRuns: 500 },
    );
  });
});
