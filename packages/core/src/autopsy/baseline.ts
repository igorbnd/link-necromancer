/**
 * The archived copy of a link as it looked when it was added, loaded once per link and shared by
 * the autopsy (tier 2) and the resurrect stage. Failures are results here: a missing or
 * unreachable archive means "no baseline", never an exception.
 */
import type { ArchiveSnapshot, LinkRef } from '../model/types.js';
import type { Archive } from '../providers/types.js';

export interface Baseline {
  /** The snapshot with its page attached when the content could be read. */
  readonly snapshot?: ArchiveSnapshot;
  /** Set when the archive could not be reached, as opposed to having no capture. */
  readonly error?: string;
}

export async function loadBaseline(archive: Archive, link: LinkRef): Promise<Baseline> {
  try {
    const when = link.addedAt !== undefined ? new Date(link.addedAt) : undefined;
    const snap = await (when !== undefined && !Number.isNaN(when.getTime())
      ? archive.nearest(link.docUrl, when)
      : archive.nearest(link.docUrl));
    if (!snap) return {};
    const page = await archive.fetchSnapshot(snap);
    return { snapshot: page ? { ...snap, page } : snap };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
