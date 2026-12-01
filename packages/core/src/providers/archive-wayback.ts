/**
 * Wayback Machine `Archive` provider (tasks 8.1 and 8.2).
 *
 * `nearest` asks the CDX server for the 200 OK HTML capture closest to the link's added date, or
 * the oldest one when the date is unknown (requirement 3.3). When CDX returns nothing or fails,
 * the availability API gets one try.
 *
 * `fetchSnapshot` always reads the `id_` URL. The plain snapshot URL injects the Wayback toolbar
 * and rewrites links, which would skew every similarity score.
 *
 * Transient failures (network, 429, 5xx) throw, so the cache never stores them as "no snapshot".
 * A definite answer, even an empty one, returns normally.
 */
import type { ArchiveSnapshot, PageContent } from '../model/types.js';
import type { Limiter } from '../probe/limiter.js';
import type { FetchLike } from '../probe/client.js';
import type { Archive, HttpClient } from './types.js';

export const CDX_ENDPOINT = 'https://web.archive.org/cdx/search/cdx';
export const AVAILABILITY_ENDPOINT = 'https://archive.org/wayback/available';
const WAYBACK_HOST = 'web.archive.org';

export class ArchiveUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveUnavailableError';
  }
}

export interface WaybackOptions {
  readonly fetch: FetchLike;
  /** Uncached client used to read snapshot content. The Archive wrapper caches the parsed result. */
  readonly http: HttpClient;
  readonly userAgent: string;
  readonly timeoutMs?: number;
  readonly limiter?: Limiter;
}

/** `YYYYMMDDhhmmss` in UTC, the Wayback timestamp format. */
export function waybackTimestamp(d: Date): string {
  return d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

export function snapshotFor(url: string, timestamp: string, status = 200): ArchiveSnapshot {
  return {
    url: `https://web.archive.org/web/${timestamp}/${url}`,
    rawUrl: `https://web.archive.org/web/${timestamp}id_/${url}`,
    timestamp,
    status,
  };
}

/** Rows of `output=json`: a header row, then one array per capture. */
function parseCdx(body: unknown): { timestamp: string; status: number }[] {
  if (!Array.isArray(body) || body.length < 2) return [];
  const header = body[0] as unknown;
  if (!Array.isArray(header)) return [];
  const ti = header.indexOf('timestamp');
  const si = header.indexOf('statuscode');
  if (ti < 0 || si < 0) return [];
  const rows: { timestamp: string; status: number }[] = [];
  for (const row of body.slice(1) as unknown[]) {
    if (!Array.isArray(row)) continue;
    const timestamp = row[ti] as unknown;
    const status = Number(row[si]);
    if (typeof timestamp === 'string' && /^\d{14}$/.test(timestamp))
      rows.push({ timestamp, status });
  }
  return rows;
}

/** The capture whose timestamp is nearest `target`, or the first when there is no target. */
export function pickNearest(
  rows: readonly { timestamp: string; status: number }[],
  target?: string,
): { timestamp: string; status: number } | undefined {
  const ok = rows.filter((r) => r.status === 200);
  if (target === undefined) return ok[0];
  const t = Number(target);
  return ok.reduce<{ timestamp: string; status: number } | undefined>(
    (best, r) =>
      best === undefined || Math.abs(Number(r.timestamp) - t) < Math.abs(Number(best.timestamp) - t)
        ? r
        : best,
    undefined,
  );
}

export function createWaybackArchive(o: WaybackOptions): Archive {
  const timeoutMs = o.timeoutMs ?? 20_000;

  async function getJson(url: string): Promise<unknown> {
    const run = async (): Promise<unknown> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await o.fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'User-Agent': o.userAgent, Accept: 'application/json' },
        });
        if (res.status === 429 || res.status >= 500) {
          throw new ArchiveUnavailableError(`Wayback returned ${res.status}`);
        }
        if (!res.ok) return undefined;
        const text = await res.text();
        // An empty body is how CDX answers "no captures".
        return text.trim() === '' ? [] : (JSON.parse(text) as unknown);
      } catch (err) {
        if (err instanceof ArchiveUnavailableError) throw err;
        if (err instanceof SyntaxError) return undefined;
        throw new ArchiveUnavailableError(
          `Wayback request failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        clearTimeout(timer);
      }
    };
    return o.limiter ? o.limiter.run(WAYBACK_HOST, run) : run();
  }

  async function viaCdx(url: string, target?: string): Promise<ArchiveSnapshot | null> {
    const q = new URLSearchParams({
      url,
      output: 'json',
      fl: 'timestamp,statuscode,mimetype',
      limit: '10',
    });
    q.append('filter', 'statuscode:200');
    q.append('filter', 'mimetype:text/html');
    if (target !== undefined) {
      q.set('sort', 'closest');
      q.set('closest', target);
    }
    const pick = pickNearest(parseCdx(await getJson(`${CDX_ENDPOINT}?${q.toString()}`)), target);
    return pick ? snapshotFor(url, pick.timestamp, pick.status) : null;
  }

  async function viaAvailability(url: string, target?: string): Promise<ArchiveSnapshot | null> {
    const q = new URLSearchParams({ url });
    if (target !== undefined) q.set('timestamp', target);
    const body = (await getJson(`${AVAILABILITY_ENDPOINT}?${q.toString()}`)) as
      | {
          archived_snapshots?: {
            closest?: { available?: boolean; timestamp?: string; status?: string };
          };
        }
      | undefined;
    const closest = body?.archived_snapshots?.closest;
    if (!closest?.available || !closest.timestamp || !/^\d{14}$/.test(closest.timestamp))
      return null;
    const status = Number(closest.status ?? '200');
    return status === 200 ? snapshotFor(url, closest.timestamp, status) : null;
  }

  return {
    async nearest(url, when) {
      const target = when ? waybackTimestamp(when) : undefined;
      let primaryError: unknown;
      try {
        const hit = await viaCdx(url, target);
        if (hit) return hit;
      } catch (err) {
        primaryError = err;
      }
      try {
        return await viaAvailability(url, target);
      } catch (err) {
        // Both paths failed transiently: do not report "no snapshot".
        throw primaryError ?? err;
      }
    },

    async fetchSnapshot(snapshot): Promise<PageContent | null> {
      const res = await o.http.get(snapshot.rawUrl);
      if (!res.ok || !res.page) return null;
      return res.page;
    },
  };
}
