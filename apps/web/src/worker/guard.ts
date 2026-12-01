/**
 * The URL guard (graveyard-dashboard task 3): the only hard security boundary in this app.
 *
 * Every URL a visitor's repo can name is fetched by our Worker, so this is where a scan is
 * stopped from being used as a proxy. It is applied to the first request and, because the core
 * probe follows redirects itself with `redirect: 'manual'` and calls `fetch` once per hop, to
 * every `Location` as well.
 *
 * Workers cannot pin a connection to a resolved address, so two risks are NOT mitigated and are
 * documented in the README: a hostname that resolves to a private address, and an origin that
 * trusts Cloudflare's IP ranges. The tests at the bottom of `guard.test.ts` assert both, so the
 * residual risk stays visible. The platform itself refuses IP literals and has no metadata
 * service to reach.
 */

export type GuardResult =
  { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: GuardReason };

export type GuardReason =
  'unparseable' | 'scheme' | 'credentials' | 'ip-literal' | 'internal-host' | 'port';

const ALLOWED_PORTS = new Set(['', '80', '443']);
/** Suffixes that name machines on a private network. */
const INTERNAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.intranet',
  '.lan',
  '.home',
  '.corp',
];

function isIpLiteral(host: string): boolean {
  // The URL parser has already normalized `2130706433` and `0x7f.1` to dotted form.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  // IPv6 hostnames keep their brackets in `URL.hostname`.
  return host.startsWith('[') || host.includes(':');
}

export function checkUrl(raw: string): GuardResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'unparseable' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'credentials' };

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIpLiteral(host)) return { ok: false, reason: 'ip-literal' };
  if (
    host === 'localhost' ||
    INTERNAL_SUFFIXES.some((s) => host.endsWith(s)) ||
    // A bare single-label host ("intranet", "router") only resolves inside a private network.
    !host.includes('.')
  ) {
    return { ok: false, reason: 'internal-host' };
  }
  // Only the default web ports: it keeps a scan from probing arbitrary services by port.
  if (!ALLOWED_PORTS.has(url.port)) return { ok: false, reason: 'port' };
  return { ok: true, url };
}

export class UrlBlockedError extends Error {
  readonly reason: GuardReason;
  constructor(reason: GuardReason) {
    super(`URL blocked by the dashboard guard (${reason})`);
    // The core error classifier maps this name to `blocked`.
    this.name = 'BlockedError';
    this.reason = reason;
  }
}

export class ByteBudgetError extends Error {
  constructor() {
    super('Scan byte budget exceeded');
    this.name = 'BlockedError';
  }
}

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

export interface ByteBudget {
  readonly maxBytes: number;
  used: number;
  exceeded: boolean;
}

export function createBudget(maxBytes: number): ByteBudget {
  return { maxBytes, used: 0, exceeded: false };
}

/**
 * Wrap `fetch` so every request passes the guard and every body counts against the scan's total
 * byte budget (task 3.5). Redirects are never delegated: the caller must pass
 * `redirect: 'manual'` and follow `Location` itself, which re-enters this function per hop
 * (tasks 3.3 and 3.4). A request that asks `fetch` to follow redirects is refused.
 */
export function guardedFetch(inner: FetchFn, budget: ByteBudget): FetchFn {
  return async (input, init) => {
    const verdict = checkUrl(input);
    if (!verdict.ok) throw new UrlBlockedError(verdict.reason);
    if (init.redirect !== 'manual') {
      throw new Error(
        'guardedFetch requires redirect: "manual"; redirects are followed by the caller',
      );
    }
    if (budget.exceeded) throw new ByteBudgetError();

    const res = await inner(input, init);
    if (!res.body) return res;

    // Count bytes with a pull-based stream rather than `pipeThrough`, so cancelling the counted
    // body cancels the upstream body directly and never waits for it to drain.
    const upstream = res.body.getReader();
    const counted = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await upstream.read();
        if (done) {
          controller.close();
          return;
        }
        budget.used += value.byteLength;
        if (budget.used > budget.maxBytes) {
          budget.exceeded = true;
          void upstream.cancel().catch(() => undefined);
          controller.error(new ByteBudgetError());
          return;
        }
        controller.enqueue(value);
      },
      cancel(reason) {
        void upstream.cancel(reason).catch(() => undefined);
      },
    });
    return new Response(counted, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };
}
