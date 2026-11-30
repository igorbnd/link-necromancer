import { describe, expect, it } from 'vitest';

import { headingSlugs, pageAnchors, slugify } from './anchor.js';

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
