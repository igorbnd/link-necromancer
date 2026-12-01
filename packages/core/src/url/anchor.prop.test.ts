import fc from 'fast-check';
import GitHubSlugger, { slug } from 'github-slugger';
import { describe, expect, it } from 'vitest';

import { headingSlugs, pageAnchors, slugify } from './anchor.js';

/**
 * Property: anchor slugs match GitHub's.
 *
 * **Validates: Requirements 7.5**
 *
 * The oracle drives `github-slugger` directly (a fresh instance per run, one `slug()` call per
 * heading in document order) and is compared with the wrapper over generated headings.
 */
const word = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9]{1,8}$/),
  fc.constantFrom('Café', 'naïve', '日本語', 'Привет', 'emoji 🎉', 'ß', 'İstanbul', 'a_b', 'x-y'),
  fc.constantFrom(
    '?',
    '!',
    '.',
    ',',
    ':',
    '(',
    ')',
    '&',
    '/',
    '#',
    '`',
    '*',
    '-',
    '_',
    '--',
    '1.2',
  ),
);

const heading = fc
  .array(word, { maxLength: 6 })
  .map((w) => w.join(' '))
  .filter((s) => s.length < 60);

// A small pool makes duplicates, and collisions with generated "-1" suffixes, likely.
const pooled = fc.array(
  fc.constantFrom('Intro', 'intro', 'Intro 1', 'intro-1', 'API?', 'Café', ''),
  {
    maxLength: 12,
  },
);

const headingList = fc.oneof(fc.array(heading, { maxLength: 15 }), pooled);

describe('anchor slugs match github-slugger (property)', () => {
  it('headingSlugs equals the oracle for any heading list', () => {
    fc.assert(
      fc.property(headingList, (headings) => {
        const oracle = new GitHubSlugger();
        expect(headingSlugs(headings)).toEqual(headings.map((h) => oracle.slug(h)));
      }),
    );
  });

  it('slugify equals the stateless oracle and pageAnchors follows document order', () => {
    fc.assert(
      fc.property(headingList, (headings) => {
        for (const h of headings) expect(slugify(h)).toBe(slug(h));
        expect(pageAnchors({ headings })).toEqual(headingSlugs(headings));
      }),
    );
  });

  it('duplicates never collide and the output keeps input length', () => {
    fc.assert(
      fc.property(headingList, (headings) => {
        const out = headingSlugs(headings);
        expect(out).toHaveLength(headings.length);
        expect(new Set(out).size).toBe(out.length);
      }),
    );
  });
});
