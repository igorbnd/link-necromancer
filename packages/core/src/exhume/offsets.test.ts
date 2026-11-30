import { describe, expect, it } from 'vitest';
import { buildOffsetIndex, utf8Length } from './offsets.js';

const bytesBefore = (text: string, offset: number, base = 0): number =>
  base + new TextEncoder().encode(text.slice(0, offset)).length;

describe('utf8Length', () => {
  it('counts 1, 2, 3 and 4 byte characters', () => {
    expect(utf8Length('a')).toBe(1);
    expect(utf8Length('é')).toBe(2);
    expect(utf8Length('日')).toBe(3);
    expect(utf8Length('😀')).toBe(4);
  });
});

describe('buildOffsetIndex', () => {
  const cases: Record<string, string> = {
    lf: 'one\ntwo\nthree',
    crlf: 'one\r\ntwo\r\nthree',
    'lone cr': 'one\rtwo\rthree',
    mixed: 'a\r\nb\nc\rd',
    multibyte: 'é日😀\n日本語 😀 x\nend',
    empty: '',
  };
  for (const [name, text] of Object.entries(cases)) {
    it(`matches TextEncoder at every offset: ${name}`, () => {
      const index = buildOffsetIndex(text);
      for (let i = 0; i <= text.length; i++) {
        // An offset between the halves of a surrogate pair is not a real position.
        const c = text.charCodeAt(i);
        if (c >= 0xdc00 && c <= 0xdfff && i > 0) continue;
        expect(index.toByte(i), `offset ${i}`).toBe(bytesBefore(text, i));
      }
    });
  }

  it('adds the BOM byte base', () => {
    const text = 'é\nx';
    expect(buildOffsetIndex(text, 3).toByte(2)).toBe(3 + 3);
  });

  it('reports 1-based lines and columns, treating CRLF as one break', () => {
    const index = buildOffsetIndex('ab\r\ncd\ref');
    expect(index.position(0)).toEqual({ line: 1, column: 1 });
    expect(index.position(4)).toEqual({ line: 2, column: 1 });
    expect(index.position(5)).toEqual({ line: 2, column: 2 });
    expect(index.position(7)).toEqual({ line: 3, column: 1 });
  });
});
