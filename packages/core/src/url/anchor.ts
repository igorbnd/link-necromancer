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
