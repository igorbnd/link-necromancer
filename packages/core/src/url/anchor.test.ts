import { describe, expect, it } from 'vitest';

import { headingSlugs, pageAnchors, repairAnchor, slugify } from './anchor.js';

describe('slugify', () => {
  it('lowercases, drops punctuation and hyphenates spaces', () => {
    expect(slugify('Getting Started')).toBe('getting-started');
    expect(slugify('What is it? (FAQ)')).toBe('what-is-it-faq');
  });

  it('keeps unicode letters', () => {
    expect(slugify('Café Überblick')).toBe('café-überblick');
  });
});

describe('headingSlugs', () => {
  it('suffixes duplicates in document order like GitHub', () => {
    expect(headingSlugs(['Usage', 'API', 'Usage', 'Usage', 'API'])).toEqual([
      'usage',
      'api',
      'usage-1',
      'usage-2',
      'api-1',
    ]);
  });

  it('avoids collisions with an explicit suffixed heading', () => {
    expect(headingSlugs(['A', 'A-1', 'A'])).toEqual(['a', 'a-1', 'a-2']);
  });

  it('returns an empty list for no headings', () => {
    expect(headingSlugs([])).toEqual([]);
  });

  it('is independent between calls', () => {
    expect(headingSlugs(['X'])).toEqual(headingSlugs(['X']));
  });
});

describe('pageAnchors', () => {
  it('extracts slugs from PageContent headings', () => {
    const page = { headings: ['Install', 'Install'], mainText: '', textLength: 0 };
    expect(pageAnchors(page)).toEqual(['install', 'install-1']);
  });

  it('handles a missing page', () => {
    expect(pageAnchors(undefined)).toEqual([]);
  });
});

describe('repairAnchor', () => {
  const page = {
    headings: ['Configuration reference', 'Site options', 'Deprecated options', 'Site options'],
  };
  it('keeps an exact match unchanged', () => {
    expect(repairAnchor('site-options', page)).toEqual({ original: 'site-options', lost: false });
    expect(repairAnchor('site-options-1', page)).toEqual({
      original: 'site-options-1',
      lost: false,
    });
  });
  it('matches case-insensitively and repairs to the real slug', () => {
    expect(repairAnchor('Site-Options', page)).toEqual({
      original: 'Site-Options',
      repaired: 'site-options',
      lost: false,
    });
  });
  it('accepts a model suggestion that is a heading or a slug of the page', () => {
    expect(repairAnchor('legacy-options', page, 'Deprecated options')).toEqual({
      original: 'legacy-options',
      repaired: 'deprecated-options',
      lost: false,
    });
    expect(repairAnchor('legacy-options', page, '#deprecated-options')).toMatchObject({
      repaired: 'deprecated-options',
    });
  });
  it('never trusts a suggestion the page does not contain', () => {
    expect(repairAnchor('legacy-options', page, 'Totally invented heading')).toEqual({
      original: 'legacy-options',
      lost: true,
    });
  });
  it('prefers the exact match over a suggestion', () => {
    expect(repairAnchor('site-options', page, 'Deprecated options')).toEqual({
      original: 'site-options',
      lost: false,
    });
  });
  it('loses the fragment on a page with no headings or no page', () => {
    expect(repairAnchor('x', { headings: [] })).toEqual({ original: 'x', lost: true });
    expect(repairAnchor('x', undefined, 'x')).toEqual({ original: 'x', lost: true });
  });
  it('ignores a blank suggestion', () => {
    expect(repairAnchor('x', page, '   ')).toEqual({ original: 'x', lost: true });
  });
});
