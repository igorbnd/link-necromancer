import { describe, expect, it } from 'vitest';
import {
  headingOverlap,
  jaccard,
  shingles,
  similarity,
  tokenOverlap,
  tokens,
} from './similarity.js';
import { LOREM, pageOf } from './fixtures.test-util.js';

const opts = { weights: { shingles: 0.6, title: 0.25, headings: 0.15 }, shingleSize: 5 };

describe('tokens and shingles', () => {
  it('lowercases and splits on non-letters, keeping unicode', () => {
    expect(tokens('Café, au-lait! 日本語 v2')).toEqual(['café', 'au', 'lait', '日本語', 'v2']);
  });
  it('makes n-word shingles', () => {
    expect([...shingles('a b c d', 2)]).toEqual(['a b', 'b c', 'c d']);
  });
  it('gives a short text one shingle, and empty text none', () => {
    expect([...shingles('a b', 5)]).toEqual(['a b']);
    expect(shingles('', 5).size).toBe(0);
  });
});

describe('jaccard', () => {
  it.each([
    [[1, 2, 3], [1, 2, 3], 1],
    [[1, 2], [3, 4], 0],
    [[1, 2, 3], [2, 3, 4], 0.5],
    [[], [1], 0],
    [[], [], 0],
  ])('%j vs %j', (a, b, expected) => expect(jaccard(new Set(a), new Set(b))).toBe(expected));
});

describe('overlaps', () => {
  it('compares titles by tokens', () =>
    expect(tokenOverlap('API Reference', 'api reference!')).toBe(1));
  it('compares headings as normalized sets', () => {
    expect(headingOverlap(['Install', 'Run'], ['install', 'Build'])).toBeCloseTo(1 / 3);
  });
});

describe('similarity', () => {
  it('is 1 for identical pages and deterministic', () => {
    const p = pageOf('Docs', ['A', 'B'], LOREM);
    expect(similarity(p, p, opts).score).toBeCloseTo(1);
    expect(similarity(p, p, opts)).toEqual(similarity(p, p, opts));
  });

  it('is symmetric', () => {
    const a = pageOf('Docs', ['A', 'B'], LOREM);
    const b = pageOf('Docs v2', ['A', 'C'], LOREM.replace('fast', 'quick'));
    expect(similarity(a, b, opts).score).toBeCloseTo(similarity(b, a, opts).score);
  });

  it('is near 0 for unrelated pages', () => {
    const a = pageOf('Docs', ['A'], LOREM);
    const b = pageOf(
      'Pricing',
      ['Buy'],
      'Start your free trial today and choose the plan that suits your team best.',
    );
    expect(similarity(a, b, opts).score).toBeLessThan(0.1);
  });

  it('weights the components', () => {
    const a = pageOf('Same title', ['X'], 'one two three four five six');
    const b = pageOf('Same title', ['Y'], 'alpha beta gamma delta epsilon zeta');
    // shingles 0, title 1, headings 0 -> 0.25
    expect(similarity(a, b, opts).score).toBeCloseTo(0.25);
  });

  it('leaves out a missing component and renormalizes', () => {
    const a = pageOf(undefined, [], LOREM);
    const b = pageOf(undefined, [], LOREM);
    const r = similarity(a, b, opts);
    expect(r.score).toBeCloseTo(1);
    expect(r).not.toHaveProperty('title');
    expect(similarity(pageOf(undefined, [], ''), pageOf(undefined, [], ''), opts).score).toBe(0);
  });
});
