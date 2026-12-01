/**
 * Page similarity (requirement 5.3, task 9.2).
 *
 *   similarity = w.shingles * jaccard(5-gram shingles of main text)
 *              + w.title    * token overlap of titles
 *              + w.headings * overlap of heading sets
 *
 * A component with no data on one side (no title, no headings, no text) is left out and the
 * remaining weights are renormalized, so a page without headings is not penalized for it.
 * Pure and deterministic (requirement 5.8).
 */
import type { PageContent } from '../model/types.js';

const TOKEN = /[\p{L}\p{N}]+/gu;

export function tokens(text: string): string[] {
  return text.toLowerCase().match(TOKEN) ?? [];
}

/** Word n-gram shingles. A text shorter than `n` words yields one shingle of all its words. */
export function shingles(text: string, n: number): Set<string> {
  const words = tokens(text);
  const out = new Set<string>();
  if (words.length === 0) return out;
  if (words.length <= n) {
    out.add(words.join(' '));
    return out;
  }
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(' '));
  return out;
}

export function jaccard<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function tokenOverlap(a: string, b: string): number {
  return jaccard(new Set(tokens(a)), new Set(tokens(b)));
}

export function headingOverlap(a: readonly string[], b: readonly string[]): number {
  const norm = (hs: readonly string[]): Set<string> => new Set(hs.map((h) => tokens(h).join(' ')));
  return jaccard(norm(a), norm(b));
}

export interface SimilarityWeights {
  readonly shingles: number;
  readonly title: number;
  readonly headings: number;
}

export interface SimilarityOptions {
  readonly weights: SimilarityWeights;
  readonly shingleSize: number;
}

export interface SimilarityBreakdown {
  readonly score: number;
  readonly shingles?: number;
  readonly title?: number;
  readonly headings?: number;
}

export function similarity(
  a: PageContent,
  b: PageContent,
  o: SimilarityOptions,
): SimilarityBreakdown {
  const parts: { w: number; v: number; key: 'shingles' | 'title' | 'headings' }[] = [];
  const sa = shingles(a.mainText, o.shingleSize);
  const sb = shingles(b.mainText, o.shingleSize);
  if (sa.size > 0 && sb.size > 0)
    parts.push({ key: 'shingles', w: o.weights.shingles, v: jaccard(sa, sb) });
  if (a.title && b.title)
    parts.push({ key: 'title', w: o.weights.title, v: tokenOverlap(a.title, b.title) });
  if (a.headings.length > 0 && b.headings.length > 0) {
    parts.push({
      key: 'headings',
      w: o.weights.headings,
      v: headingOverlap(a.headings, b.headings),
    });
  }
  const total = parts.reduce((t, p) => t + p.w, 0);
  const score = total === 0 ? 0 : parts.reduce((t, p) => t + p.w * p.v, 0) / total;
  const out: { -readonly [K in keyof SimilarityBreakdown]: SimilarityBreakdown[K] } = { score };
  for (const p of parts) out[p.key] = p.v;
  return out;
}
