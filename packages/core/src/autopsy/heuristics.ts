/**
 * Tier-1 signals (requirement 5.2, task 9.1): pure checks over a page, no network.
 *
 * Each detector takes a `PageView`, so the same checks run on the live page, an archive snapshot
 * and a candidate successor. They are deliberately individually weak. Tier 1 only concludes when
 * signals combine (see `tier1`), because a legitimate short page that mentions "404" in a
 * changelog must not be condemned by one phrase.
 */
import type { PageContent } from '../model/types.js';

export interface PageView {
  /** The URL that was asked for. */
  readonly url: string;
  /** Where the request ended up, when redirects happened. */
  readonly finalUrl?: string;
  /** Redirect chain, used as extra text for fingerprinting. */
  readonly redirectChain?: readonly string[];
  readonly page?: PageContent;
}

export const SIGNALS = [
  'soft404-title',
  'soft404-status-text',
  'redirect-to-root',
  'parked-provider',
  'thin-content',
  'ad-only',
] as const;
export type Signal = (typeof SIGNALS)[number];

/** Parking providers and sale phrases. Lowercase. This list decays; refresh before a demo. */
export const PARKING_FINGERPRINTS: readonly string[] = [
  'sedoparking',
  'sedo.com',
  'bodis',
  'afternic',
  'dan.com',
  'hugedomains',
  'parkingcrew',
  'above.com',
  'this domain is for sale',
  'domain is for sale',
  'buy this domain',
  'this domain may be for sale',
];

const SOFT404_TITLE: readonly RegExp[] = [
  /\bnot found\b/i,
  /\b404\b/,
  /\bpage (doesn['’]?t|does not|can['’]?t|cannot|could not) (exist|be found)\b/i,
  /\bno longer (available|exists?)\b/i,
  /\b(has|have) (been )?(moved|removed|deleted)\b/i,
  /\bgone\b/i,
];

const SOFT404_TEXT: readonly RegExp[] = [
  /\b(page|resource|url|article|post|file)\b[^.]{0,60}\b(not found|does not exist|doesn['’]?t exist|could not be found|can(?:no|['’])t be found|no longer (?:exists?|available))/i,
  /\b404\b/,
  /\bsorry,? (?:but )?(?:the|this) (?:page|link)\b/i,
];

/** How much of the start of the text counts as "near the top". */
const TOP_CHARS = 400;

function firstHeading(page: PageContent): string | undefined {
  return page.headings[0];
}

export function soft404Title(v: PageView): boolean {
  const p = v.page;
  if (!p) return false;
  return [p.title, firstHeading(p)].some(
    (t) => t !== undefined && SOFT404_TITLE.some((r) => r.test(t)),
  );
}

export function soft404StatusText(v: PageView): boolean {
  const top = v.page?.mainText.slice(0, TOP_CHARS);
  return top !== undefined && SOFT404_TEXT.some((r) => r.test(top));
}

function pathDepth(url: string): number {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).length;
  } catch {
    return 0;
  }
}

function sameSite(a: string, b: string): boolean {
  try {
    const strip = (h: string): string => h.replace(/^www\./, '');
    return strip(new URL(a).hostname) === strip(new URL(b).hostname);
  } catch {
    return false;
  }
}

export function redirectToRoot(v: PageView): boolean {
  if (v.finalUrl === undefined || v.finalUrl === v.url) return false;
  if (pathDepth(v.url) < 1 || !sameSite(v.url, v.finalUrl)) return false;
  try {
    const u = new URL(v.finalUrl);
    return u.pathname === '/' || u.pathname === '';
  } catch {
    return false;
  }
}

export function parkedProvider(
  v: PageView,
  fingerprints: readonly string[] = PARKING_FINGERPRINTS,
): boolean {
  const haystack = [
    v.finalUrl ?? '',
    ...(v.redirectChain ?? []),
    v.page?.title ?? '',
    v.page?.headings.join(' ') ?? '',
    v.page?.mainText.slice(0, 1500) ?? '',
  ]
    .join('\n')
    .toLowerCase();
  return fingerprints.some((f) => haystack.includes(f));
}

export function thinContent(v: PageView, floorChars: number): boolean {
  return v.page !== undefined && v.page.textLength < floorChars;
}

export function adOnly(v: PageView): boolean {
  const p = v.page;
  if (!p || p.linkTextChars === undefined || p.textLength === 0) return false;
  return p.textLength < 500 && p.linkTextChars / p.textLength >= 0.8;
}

export interface Tier1 {
  /** Every signal that fired, in a fixed order. */
  readonly signals: readonly Signal[];
  /** Set only when the signals combine into a confident conclusion. */
  readonly cause?: 'PARKED' | 'SOFT_404';
}

export interface SignalOptions {
  readonly thinContentFloorChars: number;
  readonly fingerprints?: readonly string[];
  /** Set when the page text is a prefix of the page, where link density says nothing. */
  readonly ignoreAdOnly?: boolean;
}

export function detectSignals(v: PageView, opts: SignalOptions): Signal[] {
  const fired: [Signal, boolean][] = [
    ['soft404-title', soft404Title(v)],
    ['soft404-status-text', soft404StatusText(v)],
    ['redirect-to-root', redirectToRoot(v)],
    ['parked-provider', parkedProvider(v, opts.fingerprints)],
    ['thin-content', thinContent(v, opts.thinContentFloorChars)],
    ['ad-only', opts.ignoreAdOnly !== true && adOnly(v)],
  ];
  return fired.filter(([, on]) => on).map(([s]) => s);
}

/**
 * Tier 1 concludes in two directions only: a parking signal is `PARKED`; a soft-404 or
 * redirect-to-root signal together with thin or ad-only content is `SOFT_404`. Anything else
 * escalates.
 */
export function tier1(v: PageView, opts: SignalOptions): Tier1 {
  const signals = detectSignals(v, opts);
  const has = (s: Signal): boolean => signals.includes(s);
  if (has('parked-provider')) return { signals, cause: 'PARKED' };
  const errorish = has('soft404-title') || has('soft404-status-text') || has('redirect-to-root');
  if (errorish && (has('thin-content') || has('ad-only'))) return { signals, cause: 'SOFT_404' };
  return { signals };
}
