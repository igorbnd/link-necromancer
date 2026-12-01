import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isGrounded, normalizeForGrounding } from './ground.js';

const SOURCE = `Every function in this reference is stable across minor
  versions, and breaking changes are only made in a major release — with a migration note.`;

describe('normalizeForGrounding', () => {
  it('folds case, punctuation, whitespace and Unicode form', () => {
    expect(normalizeForGrounding('  Café,\n\tÉCOLE… "quoted"  ')).toBe('café école quoted');
    expect(normalizeForGrounding('ﬁne')).toBe('fine'); // ligature, NFKC
  });
});

describe('isGrounded', () => {
  it.each([
    ['exact', 'Every function in this reference is stable across minor versions'],
    ['across a line break', 'stable across minor versions, and breaking changes'],
    ['different case', 'EVERY FUNCTION IN THIS REFERENCE is stable'],
    ['different punctuation', 'only made in a major release with a migration note'],
    ['across the dash', 'major release — with a migration note'],
  ])('accepts a quote that differs only in %s', (_n, quote) => {
    expect(isGrounded(quote, SOURCE)).toBe(true);
  });

  it.each([
    ['a paraphrase', 'Every function in this reference stays stable between minor versions'],
    ['an invented sentence', 'The API is guaranteed stable for ten years'],
    ['joined fragments', 'Every function in this reference is stable and with a migration note'],
    ['a dropped word', 'every function in reference is stable across minor versions'],
    ['a partial word', 'ery function in this reference is stable'],
    ['empty', ''],
    ['only punctuation', '…—…—…—…—…—…—…—'],
    ['too short to be evidence', 'stable'],
  ])('rejects %s', (_n, quote) => {
    expect(isGrounded(quote, SOURCE)).toBe(false);
  });

  it('matches whole words, not substrings', () => {
    expect(isGrounded('table across minor ver', 'This is stable across minor versions')).toBe(
      false,
    );
  });

  it('property: any word-aligned slice of the source is grounded', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-zA-Z]{2,9}$/), { minLength: 6, maxLength: 40 }),
        fc.nat(),
        fc.nat(),
        (words, a, b) => {
          const text = words.join(' ');
          const i = a % (words.length - 2);
          const j = i + 2 + (b % (words.length - i - 1));
          const quote = words.slice(i, j).join('  ,  ');
          fc.pre(normalizeForGrounding(quote).length >= 12);
          expect(isGrounded(quote, text)).toBe(true);
        },
      ),
    );
  });

  it('property: swapping two different adjacent words in the quote breaks grounding', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[a-z]{4,8}$/), { minLength: 6, maxLength: 12 }),
        (words) => {
          const text = words.join(' ');
          const swapped = [...words];
          [swapped[2], swapped[3]] = [swapped[3] as string, swapped[2] as string];
          expect(isGrounded(swapped.join(' '), text)).toBe(false);
        },
      ),
    );
  });
});
