import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  editSetHash,
  isAutoBranchForHash,
  isLegalBranchName,
  resolveBranch,
  utcDate,
  type EditKey,
} from './branch.js';

const edit = (over: Partial<EditKey> = {}): EditKey => ({
  file: 'README.md',
  byteStart: 10,
  byteEnd: 30,
  expected: 'https://old.example/a',
  replacement: 'https://new.example/a',
  ...over,
});

const editArb = fc.record({
  file: fc.string({ minLength: 1, maxLength: 12 }),
  byteStart: fc.nat(1000),
  byteEnd: fc.nat(1000),
  expected: fc.string({ maxLength: 20 }),
  replacement: fc.string({ maxLength: 20 }),
});

describe('editSetHash', () => {
  it('is deterministic and 10 hex chars', () => {
    expect(editSetHash([edit()])).toBe(editSetHash([edit()]));
    expect(editSetHash([edit()])).toMatch(/^[0-9a-f]{10}$/);
  });

  // **Validates: Requirements 4.3**
  it('property: order-independent', () => {
    fc.assert(
      fc.property(fc.array(editArb, { maxLength: 8 }), (edits) => {
        expect(editSetHash([...edits].reverse())).toBe(editSetHash(edits));
      }),
    );
  });

  // **Validates: Requirements 4.3**
  it('property: changes when any field of any edit changes', () => {
    const mutate = (e: EditKey, field: number): EditKey => {
      switch (field) {
        case 0:
          return { ...e, file: e.file + 'x' };
        case 1:
          return { ...e, byteStart: e.byteStart + 1 };
        case 2:
          return { ...e, byteEnd: e.byteEnd + 1 };
        case 3:
          return { ...e, expected: e.expected + 'x' };
        default:
          return { ...e, replacement: e.replacement + 'x' };
      }
    };
    fc.assert(
      fc.property(
        fc.array(editArb, { minLength: 1, maxLength: 6 }),
        fc.nat(4),
        fc.nat(5),
        (edits, field, idx) => {
          const i = idx % edits.length;
          const changed = edits.map((e, j) => (j === i ? mutate(e, field) : e));
          expect(editSetHash(changed)).not.toBe(editSetHash(edits));
        },
      ),
    );
  });

  it('differs when an edit is added or removed', () => {
    expect(editSetHash([edit(), edit({ byteStart: 99 })])).not.toBe(editSetHash([edit()]));
  });
});

describe('resolveBranch', () => {
  it('builds necro/fix-<date>-<hash> by default', () => {
    const r = resolveBranch({ edits: [edit()], date: '2026-12-03', base: 'main' });
    expect(r).toEqual({ ok: true, branch: `necro/fix-2026-12-03-${editSetHash([edit()])}` });
  });

  it('formats a UTC date', () => {
    expect(utcDate(new Date('2026-12-03T23:59:59-08:00'))).toBe('2026-12-04');
  });

  it('honours --branch', () => {
    expect(
      resolveBranch({ edits: [], date: '2026-12-03', base: 'main', override: 'fix/links' }),
    ).toEqual({
      ok: true,
      branch: 'fix/links',
    });
  });

  it('exits 2 when --branch is the base branch, also as refs/heads/<base>', () => {
    for (const override of ['main', 'refs/heads/main']) {
      const r = resolveBranch({ edits: [], date: '2026-12-03', base: 'main', override });
      expect(r).toMatchObject({ ok: false, exitCode: 2 });
    }
  });

  it('exits 2 for an illegal --branch', () => {
    for (const override of ['', 'a..b', 'a b', '-x', 'x/', 'x.lock', 'a@{b', '@']) {
      expect(
        resolveBranch({ edits: [], date: '2026-12-03', base: 'main', override }),
      ).toMatchObject({
        ok: false,
        exitCode: 2,
      });
    }
  });

  it('exits 2 for a malformed date', () => {
    expect(resolveBranch({ edits: [], date: '12/03/2026', base: 'main' })).toMatchObject({
      ok: false,
      exitCode: 2,
    });
  });

  it('isLegalBranchName accepts ordinary names', () => {
    expect(isLegalBranchName('necro/fix-2026-12-03-abc123')).toBe(true);
  });
});
describe('isAutoBranchForHash', () => {
  it('matches the auto name for any date and only for that hash', () => {
    const h = editSetHash([edit()]);
    const name = (d: string, hash: string) => `necro/fix-${d}-${hash}`;
    expect(isAutoBranchForHash(name('2026-11-30', h), h)).toBe(true);
    expect(isAutoBranchForHash(name('2026-12-01', h), h)).toBe(true);
    expect(isAutoBranchForHash(name('2026-12-01', 'ffffffffff'), h)).toBe(false);
    expect(isAutoBranchForHash(`x/${name('2026-12-01', h)}`, h)).toBe(false);
    expect(isAutoBranchForHash(`${name('2026-12-01', h)}-2`, h)).toBe(true);
    expect(isAutoBranchForHash(`${name('2026-12-01', h)}-x`, h)).toBe(false);
    expect(isAutoBranchForHash(`necro/fix-${h}`, h)).toBe(false);
  });
});
