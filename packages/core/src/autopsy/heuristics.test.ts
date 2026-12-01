import { describe, expect, it } from 'vitest';
import {
  adOnly,
  detectSignals,
  parkedProvider,
  redirectToRoot,
  soft404StatusText,
  soft404Title,
  thinContent,
  tier1,
} from './heuristics.js';
import { LOREM, pageOf } from './fixtures.test-util.js';

const view = (page: ReturnType<typeof pageOf> | undefined, extra = {}) => ({
  url: 'https://a.example/docs/x',
  ...(page ? { page } : {}),
  ...extra,
});
const opts = { thinContentFloorChars: 200 };

describe('soft404Title', () => {
  it.each([
    'Page Not Found - Certs',
    '404 Not Found | Site',
    'Error 404',
    "This page doesn't exist",
    'Page does not exist',
    'No longer available',
    'This page has moved',
    'The article has been removed',
    'Gone',
  ])('flags title %j', (title) => expect(soft404Title(view(pageOf(title, [], LOREM)))).toBe(true));

  it('checks the first heading too', () => {
    expect(soft404Title(view(pageOf('Certs', ['Page Not Found'], LOREM)))).toBe(true);
  });
  it.each([
    'Getting started | Gravel documentation',
    'Handling errors',
    'Found: the best pages',
    'Foundation',
  ])('ignores %j', (title) =>
    expect(soft404Title(view(pageOf(title, ['Intro'], LOREM)))).toBe(false),
  );
  it('is false without a page', () => expect(soft404Title(view(undefined))).toBe(false));
});

describe('soft404StatusText', () => {
  it.each([
    'Sorry, the page you are looking for does not exist.',
    'The requested resource could not be found on this server.',
    'Error 404. Try the search box.',
    'This article is no longer available.',
  ])('flags %j', (text) => expect(soft404StatusText(view(pageOf('T', [], text)))).toBe(true));

  it('only looks near the top of the text', () => {
    expect(
      soft404StatusText(view(pageOf('T', [], LOREM.repeat(3) + ' The page could not be found.'))),
    ).toBe(false);
  });
  it('ignores ordinary prose', () =>
    expect(soft404StatusText(view(pageOf('T', [], LOREM)))).toBe(false));
});

describe('redirectToRoot', () => {
  const r = (url: string, finalUrl: string) => redirectToRoot({ url, finalUrl });
  it('flags a deep path ending at the root of the same host', () => {
    expect(r('https://a.example/docs/x', 'https://a.example/')).toBe(true);
    expect(r('https://a.example/docs/x', 'https://www.a.example')).toBe(true);
  });
  it.each([
    ['https://a.example/docs/x', 'https://a.example/docs/y'],
    ['https://a.example/', 'https://a.example/'],
    ['https://a.example/', 'https://a.example/'],
    ['https://a.example/docs/x', 'https://b.example/'],
    ['https://a.example/docs/x', 'https://a.example/docs/x'],
  ])('does not flag %s -> %s', (u, f) => expect(r(u, f)).toBe(false));
  it('does not flag a root that stays root', () =>
    expect(r('https://a.example', 'https://a.example/')).toBe(false));
  it('needs a final URL', () => expect(redirectToRoot({ url: 'https://a.example/x' })).toBe(false));
});

describe('parkedProvider', () => {
  it.each([
    [
      'final URL',
      view(pageOf('T', [], LOREM), { finalUrl: 'https://x.example/lander?provider=sedoparking' }),
    ],
    [
      'redirect chain',
      view(pageOf('T', [], LOREM), {
        redirectChain: ['https://a.example/', 'https://dan.com/buy'],
      }),
    ],
    ['title', view(pageOf('example.com - This domain is for sale', [], LOREM))],
    ['text', view(pageOf('T', [], 'Buy this domain today. ' + LOREM))],
  ])('flags via %s', (_n, v) => expect(parkedProvider(v)).toBe(true));
  it('ignores a normal page', () =>
    expect(parkedProvider(view(pageOf('Docs', ['Intro'], LOREM)))).toBe(false));
  it('uses a custom list', () =>
    expect(parkedProvider(view(pageOf('T', [], 'acmeparking')), ['acmeparking'])).toBe(true));
});

describe('thinContent and adOnly', () => {
  it('thin below the floor, not at it', () => {
    expect(thinContent(view(pageOf('T', [], 'x'.repeat(199))), 200)).toBe(true);
    expect(thinContent(view(pageOf('T', [], 'x'.repeat(200))), 200)).toBe(false);
  });
  it('ad-only when most short text is link text', () => {
    expect(adOnly(view(pageOf('T', [], 'x'.repeat(100), { linkTextChars: 80 })))).toBe(true);
    expect(adOnly(view(pageOf('T', [], 'x'.repeat(100), { linkTextChars: 79 })))).toBe(false);
    expect(adOnly(view(pageOf('T', [], 'x'.repeat(600), { linkTextChars: 600 })))).toBe(false);
    expect(adOnly(view(pageOf('T', [], 'x'.repeat(100))))).toBe(false);
  });
});

describe('tier1 decision table', () => {
  const thin = 'Nothing here.';
  const rows: [string, ReturnType<typeof view>, string | undefined][] = [
    ['clean page escalates', view(pageOf('Docs', ['Intro'], LOREM)), undefined],
    ['parked signal alone is PARKED', view(pageOf('T', [], 'Buy this domain. ' + LOREM)), 'PARKED'],
    ['parked beats soft404', view(pageOf('404 This domain is for sale', [], thin)), 'PARKED'],
    ['soft404 title + thin is SOFT_404', view(pageOf('Page not found', [], thin)), 'SOFT_404'],
    [
      'soft404 text + thin is SOFT_404',
      view(pageOf('T', [], 'The page could not be found.')),
      'SOFT_404',
    ],
    ['soft404 title alone escalates', view(pageOf('Page not found', [], LOREM)), undefined],
    ['soft404 text alone escalates', view(pageOf('T', [], 'Page not found. ' + LOREM)), undefined],
    ['thin alone escalates', view(pageOf('Docs', [], thin)), undefined],
    [
      'redirect-to-root + thin is SOFT_404',
      view(pageOf('Home', [], thin), { finalUrl: 'https://a.example/' }),
      'SOFT_404',
    ],
    [
      'redirect-to-root alone escalates',
      view(pageOf('Home', [], LOREM), { finalUrl: 'https://a.example/' }),
      undefined,
    ],
    [
      'soft404 + ad-only is SOFT_404',
      view(pageOf('Not found', [], 'x'.repeat(300), { linkTextChars: 290 })),
      'SOFT_404',
    ],
  ];
  it.each(rows)('%s', (_n, v, cause) => {
    expect(tier1(v, opts).cause).toBe(cause);
  });

  it('lists signals in a fixed order', () => {
    expect(
      detectSignals(
        view(pageOf('Not found', [], 'The page could not be found.'), {
          finalUrl: 'https://a.example/',
        }),
        opts,
      ),
    ).toEqual(['soft404-title', 'soft404-status-text', 'redirect-to-root', 'thin-content']);
  });
});
