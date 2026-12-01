import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { normalizeUrl } from './normalize.js';

/**
 * Property: normalization is idempotent.
 *
 * **Validates: Requirements 2.4**
 *
 * `normalizeUrl` splits the fragment from the document URL, so re-normalizing rejoins them first.
 */
const rejoin = (r: { docUrl: string; fragment?: string }): string =>
  r.fragment === undefined ? r.docUrl : `${r.docUrl}#${r.fragment}`;

const pctHex = fc
  .tuple(fc.integer({ min: 0, max: 255 }), fc.boolean(), fc.boolean())
  .map(([n, a, b]) => {
    const h = n.toString(16).padStart(2, '0');
    return `%${a ? h[0]!.toUpperCase() : h[0]}${b ? h[1]!.toUpperCase() : h[1]}`;
  });

const textChunk = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9._~-]{0,6}$/),
  pctHex,
  fc.constantFrom(
    'é',
    '日本',
    '/',
    '..',
    '.',
    '//',
    '+',
    '=',
    '&',
    '?',
    '#',
    ' ',
    '%',
    '%zz',
    ':',
    '@',
  ),
);
const part = fc.array(textChunk, { maxLength: 5 }).map((a) => a.join(''));

const label = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9]{1,8}$/),
  fc.constantFrom('münchen', '日本語', 'EXAMPLE', 'xn--mnchen-3ya', 'ß'),
);
const host = fc.array(label, { minLength: 1, maxLength: 3 }).map((l) => l.join('.'));

const urlArb = fc
  .record({
    scheme: fc.constantFrom('http', 'https', 'HTTP', 'HtTpS'),
    host,
    port: fc.constantFrom('', ':80', ':443', ':8080', ':'),
    path: part,
    query: fc.option(
      fc.oneof(
        fc.constant(''),
        fc
          .array(
            fc.oneof(
              fc.constantFrom('utm_source=x', 'fbclid=1', 'ref', 'REF=2', '%75tm_a=1', 'a=1', 'b'),
              part,
            ),
            { maxLength: 4 },
          )
          .map((a) => a.join('&')),
      ),
      { nil: undefined },
    ),
    fragment: fc.option(fc.oneof(fc.constant(''), part), { nil: undefined }),
  })
  .map(
    (u) =>
      `${u.scheme}://${u.host}${u.port}/${u.path}` +
      (u.query === undefined ? '' : `?${u.query}`) +
      (u.fragment === undefined ? '' : `#${u.fragment}`),
  );

describe('normalizeUrl idempotence', () => {
  it('normalize(normalize(u)) equals normalize(u)', () => {
    fc.assert(
      fc.property(urlArb, (u) => {
        const once = normalizeUrl(u);
        if (!once.ok) return; // unparseable inputs are covered by 2.6
        const twice = normalizeUrl(rejoin(once));
        expect(twice).toEqual(once);
      }),
      { numRuns: 1000 },
    );
  });

  it('is idempotent for arbitrary strings', () => {
    fc.assert(
      fc.property(fc.string(), (u) => {
        const once = normalizeUrl(u);
        if (!once.ok) return;
        expect(normalizeUrl(rejoin(once))).toEqual(once);
      }),
    );
  });
});
