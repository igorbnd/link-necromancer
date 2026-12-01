/**
 * Tavily `Search` provider (task 11.1): `search` with optional domain restriction, then
 * `extract` for page text. Both are cached by the caller through `withCache`.
 *
 * Extract returns plain text, not HTML, so headings are only available when the text carries
 * markdown `#` lines. The search hit's title is remembered per URL and reused as the page title.
 * Failures throw, so the cache never stores a transient outage as "no results".
 */
import type { PageContent } from '../model/types.js';
import type { FetchLike } from '../probe/client.js';
import type { Search, SearchHit, SearchOptions } from './types.js';

export const TAVILY_BASE = 'https://api.tavily.com';

export class SearchUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchUnavailableError';
  }
}

export interface TavilyOptions {
  readonly apiKey: string;
  readonly fetch: FetchLike;
  readonly timeoutMs?: number;
  readonly maxMainTextChars?: number;
  readonly baseUrl?: string;
}

interface TavilySearchResponse {
  results?: { url?: string; title?: string; content?: string; score?: number }[];
}
interface TavilyExtractResponse {
  results?: { url?: string; raw_content?: string }[];
}

/** Plain text (possibly markdown) to a PageContent. */
export function pageFromText(
  raw: string,
  title: string | undefined,
  maxChars: number,
): PageContent {
  const headings: string[] = [];
  for (const line of raw.split('\n')) {
    const m = /^#{1,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) headings.push((m[1] as string).trim());
  }
  const text = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
  const t = title ?? headings[0];
  return { ...(t ? { title: t } : {}), headings, mainText: text, textLength: text.length };
}

export function createTavilySearch(o: TavilyOptions): Search {
  const base = o.baseUrl ?? TAVILY_BASE;
  const maxChars = o.maxMainTextChars ?? 20_000;
  const titles = new Map<string, string>();

  async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 30_000);
    try {
      const res = await o.fetch(`${base}${path}`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.apiKey}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new SearchUnavailableError(`Tavily ${path} returned ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof SearchUnavailableError) throw err;
      // Never include the request: it carries the key in a header the message must not echo.
      throw new SearchUnavailableError(
        `Tavily ${path} failed: ${err instanceof Error ? err.name : 'error'}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async search(query: string, opts: SearchOptions): Promise<SearchHit[]> {
      const res = await post<TavilySearchResponse>('/search', {
        query,
        max_results: opts.maxResults,
        search_depth: 'basic',
        ...(opts.includeDomains && opts.includeDomains.length > 0
          ? { include_domains: opts.includeDomains }
          : {}),
      });
      const hits: SearchHit[] = [];
      for (const r of res.results ?? []) {
        if (!r.url) continue;
        if (r.title) titles.set(r.url, r.title);
        hits.push({
          url: r.url,
          title: r.title ?? '',
          ...(r.content ? { snippet: r.content } : {}),
          ...(typeof r.score === 'number' ? { score: r.score } : {}),
        });
      }
      return hits;
    },

    async extract(urls: string[]): Promise<Record<string, PageContent>> {
      if (urls.length === 0) return {};
      const res = await post<TavilyExtractResponse>('/extract', { urls });
      const out: Record<string, PageContent> = {};
      for (const r of res.results ?? []) {
        if (r.url && r.raw_content)
          out[r.url] = pageFromText(r.raw_content, titles.get(r.url), maxChars);
      }
      return out;
    },
  };
}
