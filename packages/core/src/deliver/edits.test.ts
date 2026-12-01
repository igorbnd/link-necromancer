import { describe, expect, it } from 'vitest';
import { LOREM, linkOf, pageOf } from '../autopsy/fixtures.test-util.js';
import type { Edit, LinkResult } from '../model/types.js';
import { applyEdits, editFor, invertEdits, replacementFor, safeDestination } from './edits.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { ignoreBOM: true });
const f = (s: string) => new Map([['f.md', enc.encode(s)]]);
const edit = (
  byteStart: number,
  byteEnd: number,
  expected: string,
  replacement: string,
  file = 'f.md',
): Edit => ({ file, byteStart, byteEnd, expected, replacement });
const run = (s: string, edits: Edit[]) => {
  const r = applyEdits(f(s), edits);
  return {
    text: dec.decode(r.files.get('f.md') ?? enc.encode(s)),
    outcome: r.outcomes[0]!,
    changed: r.files.has('f.md'),
  };
};

describe('applyEdits', () => {
  it('rewrites only the span, in any order of edits', () => {
    const s = 'see [a](http://x.example/1) and [b](http://x.example/2) end\r\n';
    const a = s.indexOf('http://x.example/1');
    const b = s.indexOf('http://x.example/2');
    const edits = [
      edit(b, b + 18, 'http://x.example/2', 'https://y.example/2'),
      edit(a, a + 18, 'http://x.example/1', 'https://y.example/1'),
    ];
    expect(run(s, edits).text).toBe(
      'see [a](https://y.example/1) and [b](https://y.example/2) end\r\n',
    );
    expect(run(s, [...edits].reverse()).text).toBe(run(s, edits).text);
  });

  it('counts bytes, not characters, ahead of the span', () => {
    const s = '\uFEFF😀é [x](http://a.example/z)';
    const start = enc.encode(s.slice(0, s.indexOf('http'))).length;
    expect(
      run(s, [edit(start, start + 18, 'http://a.example/z', 'https://b.example/z')]).text,
    ).toBe('\uFEFF😀é [x](https://b.example/z)');
  });

  it('leaves the file alone when the bytes at the span are not what was scanned', () => {
    const r = run('xx http://a.example/z', [
      edit(3, 21, 'http://a.example/q', 'https://b.example/z'),
    ]);
    expect(r).toMatchObject({ changed: false, outcome: { status: 'stale' } });
  });

  it('is stale when something earlier in the file shifted the offsets', () => {
    const r = run('!! http://a.example/z', [
      edit(2, 20, 'http://a.example/z', 'https://b.example/z'),
    ]);
    expect(r.outcome.status).toBe('stale');
  });

  it('rejects the whole file when edits overlap, applying none', () => {
    const r = run('http://a.example/z', [
      edit(0, 10, 'http://a.e', 'X'),
      edit(5, 18, '/a.example/z', 'Y'),
    ]);
    expect(r).toMatchObject({ changed: false, outcome: { status: 'overlap' } });
  });

  it('rejects the whole file when one of several edits is stale', () => {
    const s = 'http://a.example/1 http://a.example/2';
    const r = run(s, [
      edit(0, 18, 'http://a.example/1', 'A'),
      edit(19, 37, 'http://a.example/WRONG', 'B'),
    ]);
    expect(r).toMatchObject({ changed: false, text: s, outcome: { status: 'stale' } });
  });

  it.each([
    [-1, 3],
    [0, 99],
    [3, 1],
    [0.5, 2],
  ])('treats span %j as invalid', (a, b) => {
    expect(run('abc', [edit(a, b, 'abc', 'x')]).outcome.status).toBe('invalid-span');
  });

  it('reports a missing file as stale', () => {
    expect(applyEdits(new Map(), [edit(0, 1, 'a', 'b')]).outcomes[0]).toMatchObject({
      status: 'stale',
      note: 'file not found',
    });
  });

  it('applies per file, and a bad file does not block the others', () => {
    const files = new Map([
      ['a.md', enc.encode('http://a')],
      ['b.md', enc.encode('changed!')],
    ]);
    const r = applyEdits(files, [
      edit(0, 8, 'http://a', 'https://z', 'a.md'),
      edit(0, 8, 'http://b', 'https://z', 'b.md'),
    ]);
    expect(dec.decode(r.files.get('a.md'))).toBe('https://z');
    expect(r.files.has('b.md')).toBe(false);
    expect(r.outcomes.map((o) => [o.file, o.status])).toEqual([
      ['a.md', 'applied'],
      ['b.md', 'stale'],
    ]);
  });

  it('does not mutate its input', () => {
    const input = enc.encode('http://a.example/z');
    const copy = input.slice();
    applyEdits(new Map([['f.md', input]]), [
      edit(0, 18, 'http://a.example/z', 'https://b.example/z'),
    ]);
    expect(input).toEqual(copy);
  });
});

describe('idempotence (requirement 8.5)', () => {
  it('a second run reports already-applied and changes nothing', () => {
    const s = 'a http://a.example/z b';
    const once = run(s, [
      edit(2, 20, 'http://a.example/z', 'https://web.archive.org/web/2019/http://a.example/z'),
    ]);
    expect(once.outcome.status).toBe('applied');
    const twice = run(once.text, [
      edit(2, 20, 'http://a.example/z', 'https://web.archive.org/web/2019/http://a.example/z'),
    ]);
    expect(twice).toMatchObject({
      changed: false,
      outcome: { status: 'already-applied' },
      text: once.text,
    });
  });

  // Regression from the property test: the replacement starts with the bytes it replaced.
  it('shrunk counterexample: replacing "a" with "ah" twice yields "ah", not "ahh"', () => {
    const first = run('a', [edit(0, 1, 'a', 'ah')]);
    expect(first.text).toBe('ah');
    expect(run(first.text, [edit(0, 1, 'a', 'ah')]).text).toBe('ah');
  });

  it('shifted positions are recognised across several edits', () => {
    const edits = [edit(0, 1, 'a', 'aaaa'), edit(2, 3, 'b', 'c')];
    const once = run('a b', edits);
    expect(once.text).toBe('aaaa c');
    expect(run(once.text, edits)).toMatchObject({ changed: false, text: 'aaaa c' });
  });
});

describe('invertEdits (requirement 8.6)', () => {
  const undo = (patched: string, edits: Edit[]) =>
    dec.decode(
      applyEdits(f(patched), invertEdits(edits), { detectApplied: false }).files.get('f.md'),
    );

  it('restores the original byte for byte', () => {
    const s = '\uFEFFx http://a.example/1\r\ny http://a.example/22 é\r\n';
    const a = enc.encode(s.slice(0, s.indexOf('http://a.example/1'))).length;
    const b = enc.encode(s.slice(0, s.indexOf('http://a.example/22'))).length;
    const edits = [
      edit(a, a + 18, 'http://a.example/1', 'https://z/1'),
      edit(b, b + 19, 'http://a.example/22', 'https://zz.example/archive/22'),
    ];
    expect(undo(run(s, edits).text, edits)).toBe(s);
  });

  // Regressions from the property test. The first needs detectApplied off for an undo; the
  // second needs zero-length spans, because undoing a deletion is an insertion.
  it('shrunk counterexample: undoing "a" -> "ah" (replacement is a prefix of what it removes)', () => {
    expect(undo('ah', [edit(0, 1, 'a', 'ah')])).toBe('a');
  });
  it('shrunk counterexample: undoing a deletion next to an identical byte', () => {
    const edits = [edit(0, 1, 'h', ''), edit(1, 2, 'h', 'p')];
    expect(run('hh', edits).text).toBe('p');
    expect(undo('p', edits)).toBe('hh');
  });
});

describe('safeDestination', () => {
  it.each([
    ['https://a.example/x', 'https://a.example/x'],
    ['https://a.example/a b', 'https://a.example/a%20b'],
    ['https://a.example/f(1)', 'https://a.example/f%281%29'],
    ['https://a.example/<x>', 'https://a.example/%3Cx%3E'],
    ['https://a.example/a\\b', 'https://a.example/a%5Cb'],
    ['https://a.example/a?b=1&c=é#frag', 'https://a.example/a?b=1&c=é#frag'],
  ])('%s', (input, out) => expect(safeDestination(input)).toBe(out));
});

describe('editFor and replacementFor', () => {
  const link = linkOf({
    file: 'docs/a.md',
    byteStart: 10,
    byteEnd: 40,
    rawUrl: 'https://old.example/page#sec',
    docUrl: 'https://old.example/page',
    fragment: 'sec',
  });
  const base = {
    link,
    condition: { cause: 'HTTP_ERROR', decidedBy: 'status', signals: [], needsHuman: false },
    candidates: [],
    verifications: [],
    needsHuman: false,
  } as const;
  const best = (anchor?: { original: string; repaired?: string; lost: boolean }) => ({
    candidate: { url: 'https://new.example/page', source: 'search' as const },
    score: 0.9,
    reason: 'r',
    ...(anchor ? { anchor } : {}),
  });
  const result = (over: Partial<LinkResult>): LinkResult => ({
    ...base,
    verdict: 'RESURRECTED',
    action: 'replace',
    ...over,
  });

  it('RESURRECTED: the verified URL, with the fragment kept, repaired or dropped', () => {
    expect(replacementFor(result({ best: best({ original: 'sec', lost: false }) }))).toBe(
      'https://new.example/page#sec',
    );
    expect(
      replacementFor(result({ best: best({ original: 'sec', repaired: 'section', lost: false }) })),
    ).toBe('https://new.example/page#section');
    expect(replacementFor(result({ best: best({ original: 'sec', lost: true }) }))).toBe(
      'https://new.example/page',
    );
    expect(replacementFor(result({ best: best() }))).toBe('https://new.example/page');
  });

  it('builds a guarded edit over the raw URL span', () => {
    expect(editFor(result({ best: best({ original: 'sec', lost: false }) }))).toEqual({
      file: 'docs/a.md',
      byteStart: 10,
      byteEnd: 40,
      expected: 'https://old.example/page#sec',
      replacement: 'https://new.example/page#sec',
    });
  });

  it('ARCHIVED: the snapshot URL, keeping a fragment the snapshot still has', () => {
    const snap = {
      url: 'https://web.archive.org/web/2019/https://old.example/page',
      rawUrl: 'r',
      timestamp: '2019',
      status: 200,
      page: pageOf('T', ['Sec'], LOREM),
    };
    const r = result({ verdict: 'ARCHIVED', condition: { ...base.condition, snapshot: snap } });
    expect(replacementFor(r)).toBe('https://web.archive.org/web/2019/https://old.example/page#sec');
    const gone = result({
      verdict: 'ARCHIVED',
      condition: { ...base.condition, snapshot: { ...snap, page: pageOf('T', ['Other'], LOREM) } },
    });
    expect(replacementFor(gone)).toBe('https://web.archive.org/web/2019/https://old.example/page');
  });

  it.each(['ALIVE', 'DRIFTED', 'PARKED', 'SOFT_404', 'UNRESOLVED'] as const)(
    '%s never yields an edit, even with a candidate present',
    (verdict) => {
      expect(
        editFor(result({ verdict, action: verdict === 'ALIVE' ? 'none' : 'flag', best: best() })),
      ).toBeUndefined();
    },
  );

  it('yields no edit for a replace verdict that has nothing to replace with', () => {
    expect(editFor(result({ verdict: 'ARCHIVED' }))).toBeUndefined();
    expect(editFor(result({ verdict: 'RESURRECTED' }))).toBeUndefined();
  });
});
