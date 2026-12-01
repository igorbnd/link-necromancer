import GitHubSlugger, { slug } from 'github-slugger';

import type { PageContent } from '../model/types.js';

/**
 * GitHub-compatible heading anchors (requirement 7.5), delegated to `github-slugger`
 * rather than a hand-rolled slug function. Runtime-neutral: no Node built-ins.
 */

/** Slug of a single heading, ignoring duplicates. */
export function slugify(heading: string): string {
  return slug(heading);
}

/**
 * Slugs for headings in document order. Duplicates get GitHub's `-1`, `-2` suffixes,
 * so the result has the same length and order as the input.
 */
export function headingSlugs(headings: readonly string[]): string[] {
  const slugger = new GitHubSlugger();
  return headings.map((h) => slugger.slug(h));
}

/** Slugs for every heading on a page; empty when the page has none. */
export function pageAnchors(page: Pick<PageContent, 'headings'> | undefined): string[] {
  return page ? headingSlugs(page.headings) : [];
}

export interface AnchorOutcome {
  /** The fragment on the original link. */
  readonly original: string;
  /** Present only when the fragment had to change. */
  readonly repaired?: string;
  /** True when no heading on the new page could be matched, so the fragment is dropped. */
  readonly lost: boolean;
}

/**
 * Map a fragment to a heading on the replacement page (requirement 7.5). Tried in order:
 * the exact slug, then a case-insensitive slug, then the model's suggestion validated against
 * the page's real heading slugs. Anything else loses the fragment. A suggestion the page does
 * not contain is never trusted: the slug list is the oracle, the model is not.
 */
export function repairAnchor(
  fragment: string,
  page: Pick<PageContent, 'headings'> | undefined,
  suggestion?: string,
): AnchorOutcome {
  const slugs = pageAnchors(page);
  if (slugs.includes(fragment)) return { original: fragment, lost: false };

  const lower = fragment.toLowerCase();
  const ci = slugs.find((s) => s.toLowerCase() === lower);
  if (ci !== undefined) return { original: fragment, repaired: ci, lost: false };

  if (suggestion !== undefined && suggestion.trim() !== '') {
    const raw = suggestion.trim().replace(/^#/, '');
    const candidates = [raw, slugify(raw)];
    const hit = slugs.find((s) =>
      candidates.some((c) => c === s || c.toLowerCase() === s.toLowerCase()),
    );
    if (hit !== undefined) return { original: fragment, repaired: hit, lost: false };
  }
  return { original: fragment, lost: true };
}
