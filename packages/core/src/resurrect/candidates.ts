/**
 * Stage 4: candidate discovery (task 11.3, requirements 6.1 to 6.6).
 *
 * Two sources are verified against the original: the redirect target the probe already followed,
 * and web search hits. The archive snapshot is the third source in the spec, but it is the old
 * page itself, so there is nothing to verify; it travels on the `Condition` and the verdict
 * precedence uses it as the fallback.
 *
 * A candidate that looks parked or like an error page is dropped here, before any model call.
 * Missing search is a supported mode: the redirect target alone is used and the run says so.
 */
import type { ResolvedConfig } from '../config/schema.js';
import { tier1 } from '../autopsy/heuristics.js';
import type { Candidate, LinkRef, PageContent, ProbeResult } from '../model/types.js';
import type { HttpClient, Search, SearchHit } from '../providers/types.js';
import { normalizeUrl } from '../url/normalize.js';
import { buildQuery, searchScopes } from './query.js';

export interface CandidateDeps {
  readonly http: HttpClient;
  /** Absent means degraded discovery (requirement 6.5). */
  readonly search?: Search;
}

export interface CandidateResult {
  readonly candidates: Candidate[];
  /** The query came from the source file, not the archive, so evidence is weaker (requirement 6.6). */
  readonly weakQuery: boolean;
  readonly searched: boolean;
  /** Provider failures, recorded instead of thrown. One bad stage never aborts a link. */
  readonly errors: string[];
}

function isSiteRoot(url: string): boolean {
  try {
    const u = new URL(url);
    return u.pathname === '/' || u.pathname === '';
  } catch {
    return false;
  }
}

function usable(
  page: PageContent | undefined,
  url: string,
  cfg: Pick<ResolvedConfig['autopsy'], 'thinContentFloorChars'>,
): page is PageContent {
  if (!page) return false;
  return tier1({ url, page }, cfg).cause === undefined;
}

export async function findCandidates(
  deps: CandidateDeps,
  link: LinkRef,
  probe: ProbeResult | undefined,
  archived: PageContent | undefined,
  config: Pick<ResolvedConfig, 'resurrect' | 'autopsy' | 'normalize'>,
): Promise<CandidateResult> {
  const max = config.resurrect.maxCandidates;
  const norm = (u: string): string | undefined => {
    const r = normalizeUrl(u, { trackingParams: config.normalize.trackingParams });
    return r.ok ? r.docUrl : undefined;
  };
  const seen = new Set<string>([link.docUrl]);
  const candidates: Candidate[] = [];
  const errors: string[] = [];

  // Source 1: where the live request ended up (requirement 6.1).
  if (
    probe?.ok &&
    probe.finalUrl &&
    probe.finalUrl !== probe.docUrl &&
    !isSiteRoot(probe.finalUrl)
  ) {
    const url = norm(probe.finalUrl);
    if (url && !seen.has(url) && usable(probe.page, url, config.autopsy)) {
      seen.add(url);
      candidates.push({ url, source: 'redirect', page: probe.page });
    }
  }

  // Source 2: search.
  const q = buildQuery(link, archived);
  let searched = false;
  const weakQuery = q?.weak ?? false;
  if (deps.search && q && candidates.length < max) {
    searched = true;
    try {
      let hits: { hit: SearchHit; rank: number }[] = [];
      for (const scope of searchScopes(link.docUrl, config.resurrect.preferSameDomain)) {
        const res = await deps.search.search(q.query, {
          ...(scope ? { includeDomains: scope } : {}),
          maxResults: max,
        });
        hits = res
          .map((hit, i) => ({ hit, rank: i + 1 }))
          .filter(({ hit }) => {
            const u = norm(hit.url);
            return u !== undefined && !seen.has(u) && !new URL(u).hostname.endsWith('archive.org');
          });
        if (hits.length > 0) break;
      }

      const picked: { url: string; rank: number }[] = [];
      for (const { hit, rank } of hits) {
        const u = norm(hit.url) as string;
        if (seen.has(u) || candidates.length + picked.length >= max) continue;
        seen.add(u);
        picked.push({ url: u, rank });
      }

      if (picked.length > 0) {
        let pages: Record<string, PageContent> = {};
        try {
          pages = await deps.search.extract(picked.map((p) => p.url));
        } catch (err) {
          errors.push(`extract: ${err instanceof Error ? err.message : String(err)}`);
        }
        for (const p of picked) {
          let page: PageContent | undefined = pages[p.url];
          // Requirement 6.4: fall back to a direct probe when extract has nothing, and also when
          // the link has a fragment but extract returned no headings to repair it against.
          if (!page || (link.fragment !== undefined && page.headings.length === 0)) {
            const direct = (await deps.http.get(p.url)).page;
            if (direct) page = page ? { ...page, headings: direct.headings } : direct;
          }
          if (usable(page, p.url, config.autopsy)) {
            candidates.push({ url: p.url, source: 'search', searchRank: p.rank, page });
          }
        }
      }
    } catch (err) {
      errors.push(`search: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { candidates: candidates.slice(0, max), weakQuery, searched, errors };
}
