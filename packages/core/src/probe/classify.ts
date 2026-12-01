/**
 * Failure classification (requirement 4.3, task 7.2): map Node, undici and Workers errors onto
 * the network error kinds. Never collapses categories; anything unrecognised is `other`.
 *
 * Node's fetch wraps the real failure: `TypeError('fetch failed')` with the cause carrying the
 * errno code. The classifier walks the cause chain, then falls back to the message text, which is
 * all a Workers runtime gives.
 */
import type { NetworkErrorKind } from '../model/types.js';

const DNS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NODATA', 'EAI_NONAME', 'EAI_FAIL']);
const TIMEOUT = new Set([
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
]);
const RESET = new Set(['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'UND_ERR_SOCKET']);
const TLS_CODES = new Set([
  'EPROTO',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'HOSTNAME_MISMATCH',
]);

function codeKind(code: string): NetworkErrorKind | undefined {
  if (DNS.has(code)) return 'dns';
  if (TIMEOUT.has(code)) return 'timeout';
  if (RESET.has(code)) return 'connection-reset';
  if (
    TLS_CODES.has(code) ||
    code.startsWith('CERT_') ||
    code.startsWith('ERR_TLS_') ||
    code.startsWith('ERR_SSL_')
  )
    return 'tls';
  if (code === 'ERR_TOO_MANY_REDIRECTS') return 'too-many-redirects';
  return undefined;
}

function messageKind(message: string): NetworkErrorKind | undefined {
  const m = message.toLowerCase();
  if (/getaddrinfo|enotfound|eai_again|dns|name not resolved|could not resolve/.test(m))
    return 'dns';
  if (/certificate|\btls\b|\bssl\b|handshake/.test(m)) return 'tls';
  if (/timed? ?out|timeout/.test(m)) return 'timeout';
  if (
    /econnreset|econnrefused|connection (reset|refused|closed)|socket hang up|network connection lost/.test(
      m,
    )
  )
    return 'connection-reset';
  if (/too many redirects|redirect loop/.test(m)) return 'too-many-redirects';
  return undefined;
}

/** Errors and their causes, outermost first. Bounded so a cyclic cause cannot loop. */
function chain(err: unknown): unknown[] {
  const out: unknown[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 6 && cur !== undefined && cur !== null && !out.includes(cur); i++) {
    out.push(cur);
    if (typeof cur === 'object' && 'errors' in cur && Array.isArray(cur.errors)) {
      out.push(...(cur as { errors: unknown[] }).errors.slice(0, 4));
    }
    cur = typeof cur === 'object' ? (cur as { cause?: unknown }).cause : undefined;
  }
  return out;
}

export function classifyError(err: unknown): NetworkErrorKind {
  const links = chain(err);
  for (const e of links) {
    if (typeof e !== 'object' || e === null) continue;
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') {
      const k = codeKind(code);
      if (k) return k;
    }
    const name = (e as { name?: unknown }).name;
    if (name === 'TimeoutError') return 'timeout';
    // A host guard (the dashboard's SSRF guard) refused the request before it was sent.
    if (name === 'BlockedError') return 'blocked';
  }
  for (const e of links) {
    const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
    const k = message ? messageKind(message) : undefined;
    if (k) return k;
  }
  return 'other';
}
