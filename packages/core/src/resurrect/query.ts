/**
 * Search query construction (task 11.2, requirements 6.2 and 6.6).
 *
 * Priority: the archived page's title, then the link text, then the heading the link sits under.
 * Only the first is strong evidence. When the archive had nothing, the query comes from the
 * source file and the evidence is marked weaker.
 */
import type { LinkRef, PageContent } from '../model/types.js';

export interface SearchQuery {
  readonly query: string;
  /** True when the archived page was unavailable and the query came from the source file. */
  readonly weak: boolean;
}

export function buildQuery(
  link: LinkRef,
  archived: PageContent | undefined,
): SearchQuery | undefined {
  const fromArchive = archived?.title?.trim();
  if (fromArchive) return { query: fromArchive, weak: false };
  const fromLink = link.linkText?.trim();
  if (fromLink) return { query: fromLink, weak: true };
  const fromHeading = link.enclosingHeading?.trim();
  if (fromHeading) return { query: fromHeading, weak: true };
  return undefined;
}

/** The last two labels of a hostname. Naive on purpose: a public-suffix list is not worth a dependency here. */
export function registrableDomain(host: string): string {
  return host.split('.').slice(-2).join('.');
}

/** Search scopes in order: the host, its registrable domain when different, then everywhere. */
export function searchScopes(
  docUrl: string,
  preferSameDomain: boolean,
): (readonly string[] | undefined)[] {
  if (!preferSameDomain) return [undefined];
  let host: string;
  try {
    host = new URL(docUrl).hostname;
  } catch {
    return [undefined];
  }
  const reg = registrableDomain(host);
  return reg !== host ? [[host], [reg], undefined] : [[host], undefined];
}
