/**
 * URL normalization (requirements 2.1–2.3, 2.5, 2.6).
 *
 * Runtime-neutral: uses only the WHATWG `URL` global, which Node and Workers both provide.
 * The URL parser supplies scheme/host lowercasing, punycode, default-port removal and
 * dot-segment resolution. This module adds what it does not do: uppercase percent-encoding
 * hex, decoding of percent-encoded unreserved characters, dropping empty query/fragment, and
 * tracking-parameter stripping that leaves the remaining parameters byte-for-byte in order.
 *
 * Path, query and fragment case is never altered (2.2).
 */

/** Default tracking parameters. A trailing `*` matches any suffix. */
export const DEFAULT_TRACKING_PARAMS: readonly string[] = [
  'utm_*',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
];

export interface NormalizeOptions {
  /** Parameter names to strip. A trailing `*` is a prefix wildcard. Matched case-insensitively. */
  readonly trackingParams?: readonly string[];
}

export interface NormalizedUrl {
  readonly ok: true;
  /** Normalized, fragment removed. Probe work and cache keys use this (requirement 2.5). */
  readonly docUrl: string;
  /** Without the leading '#'. Absent when empty or not present. */
  readonly fragment?: string;
}

/** Returned instead of throwing when the raw URL cannot be parsed (requirement 2.6). */
export interface UnparseableUrl {
  readonly ok: false;
  readonly error: string;
}

export type NormalizeResult = NormalizedUrl | UnparseableUrl;

/** Uppercase percent-escape hex and decode escapes of RFC 3986 unreserved characters. */
function canonicalizePercent(s: string): string {
  // A stray `%` (not followed by two hex digits) is encoded first. Left bare, it could join the
  // character a decoded escape produces: `%%610` would become `%a0` and then `%A0` on the next
  // pass, which breaks idempotence (requirement 2.4). Shrunk counterexample from fast-check:
  // `http://münchen/?%%610`.
  const safe = s.replace(/%(?![0-9a-fA-F]{2})/g, '%25');
  return safe.replace(/%([0-9a-fA-F]{2})/g, (_m, hex: string) => {
    const code = parseInt(hex, 16);
    const isUnreserved =
      (code >= 0x41 && code <= 0x5a) || // A-Z
      (code >= 0x61 && code <= 0x7a) || // a-z
      (code >= 0x30 && code <= 0x39) || // 0-9
      code === 0x2d || // -
      code === 0x2e || // .
      code === 0x5f || // _
      code === 0x7e; // ~
    return isUnreserved ? String.fromCharCode(code) : `%${hex.toUpperCase()}`;
  });
}

function buildMatcher(patterns: readonly string[]): (name: string) => boolean {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const p of patterns) {
    const lower = p.toLowerCase();
    if (lower.endsWith('*')) prefixes.push(lower.slice(0, -1));
    else exact.add(lower);
  }
  return (name) => {
    const lower = name.toLowerCase();
    return exact.has(lower) || prefixes.some((pre) => lower.startsWith(pre));
  };
}

/** Name of a raw query pair, percent-decoded where possible so `%75tm_source` still matches. */
function paramName(pair: string): string {
  const eq = pair.indexOf('=');
  const raw = eq === -1 ? pair : pair.slice(0, eq);
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

function stripTracking(query: string, isTracking: (name: string) => boolean): string {
  if (query === '') return '';
  return query
    .split('&')
    .filter((pair) => pair !== '' && !isTracking(paramName(pair)))
    .join('&');
}

export function normalizeUrl(raw: string, options: NormalizeOptions = {}): NormalizeResult {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: `Cannot parse URL: ${JSON.stringify(raw)}` };
  }
  const isTracking = buildMatcher(options.trackingParams ?? DEFAULT_TRACKING_PARAMS);

  // `host` is lowercase, punycoded, and omits the default port. `protocol` includes the colon.
  const userinfo =
    url.username === '' && url.password === ''
      ? ''
      : `${url.username}${url.password === '' ? '' : `:${url.password}`}@`;
  // Opaque-path schemes (mailto:, data:) have no authority; `host` is empty for them.
  const hasAuthority = url.host !== '' || url.protocol === 'file:';
  const origin = hasAuthority ? `${url.protocol}//${userinfo}${url.host}` : url.protocol;

  const path = canonicalizePercent(url.pathname);
  const query = stripTracking(canonicalizePercent(url.search.slice(1)), isTracking);
  const fragment = canonicalizePercent(url.hash.slice(1));

  const docUrl = `${origin}${path}${query === '' ? '' : `?${query}`}`;
  return fragment === '' ? { ok: true, docUrl } : { ok: true, docUrl, fragment };
}
