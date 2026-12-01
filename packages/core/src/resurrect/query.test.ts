import { describe, expect, it } from 'vitest';
import { linkOf, pageOf } from '../autopsy/fixtures.test-util.js';
import { buildQuery, registrableDomain, searchScopes } from './query.js';

describe('buildQuery', () => {
  const archived = pageOf('Archived Title', ['H'], 'text');
  it('prefers the archived title, and is strong evidence', () => {
    expect(buildQuery(linkOf({ linkText: 'link' }), archived)).toEqual({
      query: 'Archived Title',
      weak: false,
    });
  });
  it('falls back to link text, marked weak', () => {
    expect(
      buildQuery(linkOf({ linkText: 'Gravel Forum', enclosingHeading: 'Community' }), undefined),
    ).toEqual({ query: 'Gravel Forum', weak: true });
  });
  it('falls back to the enclosing heading', () => {
    expect(
      buildQuery(linkOf({ enclosingHeading: 'Community' }), pageOf(undefined, [], 'x')),
    ).toEqual({ query: 'Community', weak: true });
  });
  it('is undefined when nothing is known', () =>
    expect(buildQuery(linkOf(), undefined)).toBeUndefined());
  it('ignores blank values', () =>
    expect(buildQuery(linkOf({ linkText: '  ' }), pageOf('  ', [], 'x'))).toBeUndefined());
});

describe('search scopes', () => {
  it('goes host, registrable domain, then everywhere', () => {
    expect(searchScopes('https://docs.example.com/a', true)).toEqual([
      ['docs.example.com'],
      ['example.com'],
      undefined,
    ]);
  });
  it('skips the registrable step for a bare domain', () => {
    expect(searchScopes('https://example.com/a', true)).toEqual([['example.com'], undefined]);
  });
  it('searches everywhere only when same-domain preference is off', () => {
    expect(searchScopes('https://docs.example.com/a', false)).toEqual([undefined]);
  });
  it('handles an unparseable URL', () => expect(searchScopes('nope', true)).toEqual([undefined]));
  it('registrableDomain takes the last two labels', () =>
    expect(registrableDomain('a.b.example.org')).toBe('example.org'));
});
