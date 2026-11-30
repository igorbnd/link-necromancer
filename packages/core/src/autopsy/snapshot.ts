/**
 * The "good snapshot" predicate (task 8.3): what the `ARCHIVED` verdict requires.
 *
 * An archived 404 is not an archive. A snapshot qualifies when it is a 200, has readable content
 * above the thin-content floor, and fires none of the error-page or parking signals.
 */
import type { ArchiveSnapshot } from '../model/types.js';
import { detectSignals } from './heuristics.js';

const DISQUALIFYING = new Set(['soft404-title', 'soft404-status-text', 'parked-provider']);

export function isGoodSnapshot(
  snapshot: ArchiveSnapshot | undefined,
  opts: { thinContentFloorChars: number },
): snapshot is ArchiveSnapshot & { page: NonNullable<ArchiveSnapshot['page']> } {
  if (!snapshot || snapshot.status !== 200 || !snapshot.page) return false;
  if (snapshot.page.textLength < opts.thinContentFloorChars) return false;
  const signals = detectSignals({ url: snapshot.rawUrl, page: snapshot.page }, opts);
  return !signals.some((s) => DISQUALIFYING.has(s));
}
