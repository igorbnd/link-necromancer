import { describe, expect, it } from 'vitest';
import { normalizeUrl } from './normalize.js';

function doc(raw: string, trackingParams?: string[]): string {
  const r = normalizeUrl(raw, trackingParams ? { trackingParams } : {});
  if (!r.ok) throw new Error(r.error);
  return r.docUrl;
}

describe('normalizeUrl', () => {
  it('lowercases scheme and host, drops default ports, resolves dot segments (2.1)', () => {
    expect(doc('HTTP://Example.COM:80/a/./b/../c')).toBe('http://example.com/a/c');
    expect(doc('https://example.com:443/')).toBe('https://example.com/');
    expect(doc('https://example.com:8443/')).toBe('https://example.com:8443/');
  });

  it('converts internationalized hosts to punycode', () => {
    expect(doc('https://bücher.example/')).toBe('https://xn--bcher-kva.example/');
  });

  it('uppercases percent hex and decodes unreserved characters', () => {
    expect(doc('https://e.com/a%2fb%7Ec%41?q=%3d%7e')).toBe('https://e.com/a%2Fb~cA?q=%3D~');
  });

  it('drops empty query and empty fragment', () => {
    expect(normalizeUrl('https://e.com/p?#')).toEqual({ ok: true, docUrl: 'https://e.com/p' });
  });

  it('preserves path, query and fragment case; splits fragment (2.2, 2.5)', () => {
    expect(normalizeUrl('https://e.com/Path?Q=Val#Sec-Tion')).toEqual({
      ok: true,
      docUrl: 'https://e.com/Path?Q=Val',
      fragment: 'Sec-Tion',
    });
  });

  it('strips tracking params without reordering the rest (2.3)', () => {
    expect(doc('https://e.com/?z=1&utm_source=x&a=2&fbclid=q&ref=r&m=3&utm_whatever=1')).toBe(
      'https://e.com/?z=1&a=2&m=3',
    );
    expect(doc('https://e.com/?utm_source=x&gclid=1')).toBe('https://e.com/');
  });

  it('honours a custom tracking list', () => {
    expect(doc('https://e.com/?utm_source=x&foo=1', ['foo'])).toBe('https://e.com/?utm_source=x');
  });

  it('returns a parse error instead of throwing (2.6)', () => {
    for (const bad of ['', 'not a url', '//no-scheme.com', 'http://']) {
      expect(normalizeUrl(bad).ok).toBe(false);
    }
  });

  it('is idempotent on a messy example', () => {
    const once = doc('HTTP://Bücher.COM:80/a/../%7Efoo%2f?utm_x=1&b=%e2%82%ac#F');
    expect(doc(once)).toBe(once);
  });
});

describe('regression: a stray % next to a decodable escape (fast-check, 2 Dec)', () => {
  const twice = (u: string) => {
    const a = normalizeUrl(u);
    if (!a.ok) throw new Error('unparseable');
    const b = normalizeUrl(a.docUrl);
    return { once: a.docUrl, twice: b.ok ? b.docUrl : undefined };
  };

  it('shrunk counterexample: http://münchen/?%%610 is stable', () => {
    const r = twice('http://münchen/?%%610');
    expect(r.once).toBe('http://xn--mnchen-3ya/?%25a0');
    expect(r.twice).toBe(r.once);
  });

  it.each([
    'https://a.example/%%41',
    'https://a.example/x%',
    'https://a.example/?q=%zz%41',
    'https://a.example/#%%7e',
  ])('is stable for %s', (u) => {
    const r = twice(u);
    expect(r.twice).toBe(r.once);
  });

  it('leaves valid escapes alone', () => {
    expect(twice('https://a.example/a%20b').once).toBe('https://a.example/a%20b');
  });
});
