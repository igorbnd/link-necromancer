/**
 * Pure view logic for the graveyard: filtering, sorting, summaries and the verdict-to-visual
 * mapping. Components only render what this returns, so the behaviour is testable without a DOM.
 */
import type { JsonLink } from '@necro/core/report';
import { VERDICTS, type Verdict } from '@necro/core/report';

export interface Visual {
  readonly icon: string;
  readonly label: string;
  readonly variant: string;
  /** What the picture means, for assistive technology and for people who cannot see colour. */
  readonly description: string;
}

/** Design, "Verdict to visual mapping". Icon plus text badge: colour is never the only carrier. */
export const VISUALS: Record<Verdict, Visual> = {
  ALIVE: { icon: '🌱', label: 'ALIVE', variant: 'alive', description: 'living ground' },
  RESURRECTED: {
    icon: '👻',
    label: 'RESURRECTED',
    variant: 'resurrected',
    description: 'a ghost rising from an open grave',
  },
  ARCHIVED: { icon: '⚱️', label: 'ARCHIVED', variant: 'archived', description: 'a sealed crypt' },
  DRIFTED: { icon: '🪦', label: 'DRIFTED', variant: 'drifted', description: 'a cracked tombstone' },
  PARKED: {
    icon: '🏚️',
    label: 'PARKED',
    variant: 'parked',
    description: 'a tombstone with a for-sale sign',
  },
  SOFT_404: {
    icon: '🕳️',
    label: 'SOFT_404',
    variant: 'soft404',
    description: 'a hollow tombstone',
  },
  UNRESOLVED: {
    icon: '🪦',
    label: 'UNRESOLVED',
    variant: 'unresolved',
    description: 'a plain tombstone',
  },
};

export type SortKey = 'file' | 'verdict' | 'score';

export interface Filters {
  readonly verdicts: ReadonlySet<Verdict>;
  readonly causes: ReadonlySet<string>;
  readonly showAlive: boolean;
}

export const NO_FILTERS: Filters = { verdicts: new Set(), causes: new Set(), showAlive: false };

/** The score a card shows: the successor's confidence, or the best suggestion's. */
export function scoreOf(l: JsonLink): number | undefined {
  return l.fix?.successor?.score ?? l.verifications[0]?.score;
}

export function applyFilters(links: readonly JsonLink[], f: Filters): JsonLink[] {
  return links.filter((l) => {
    // ALIVE links are collapsed by default (requirement 4.5), unless asked for by name.
    if (l.verdict === 'ALIVE' && !f.showAlive && !f.verdicts.has('ALIVE')) return false;
    if (f.verdicts.size > 0 && !f.verdicts.has(l.verdict)) return false;
    if (f.causes.size > 0 && !f.causes.has(l.cause)) return false;
    return true;
  });
}

export function sortLinks(links: readonly JsonLink[], by: SortKey): JsonLink[] {
  const order = new Map(VERDICTS.map((v, i) => [v, i]));
  const cmpFile = (a: JsonLink, b: JsonLink): number =>
    a.file.localeCompare(b.file) || a.line - b.line;
  const out = [...links];
  if (by === 'file') return out.sort(cmpFile);
  if (by === 'verdict') {
    return out.sort(
      (a, b) => (order.get(a.verdict) ?? 0) - (order.get(b.verdict) ?? 0) || cmpFile(a, b),
    );
  }
  // Highest score first; links with no score go last.
  return out.sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1) || cmpFile(a, b));
}

export function causesIn(links: readonly JsonLink[]): string[] {
  return [...new Set(links.map((l) => l.cause))].sort();
}

/** Needs a human: flagged, or a suggestion not strong enough to apply (requirement 4.6). */
export const isFix = (l: JsonLink): boolean => l.fix !== undefined;
export const needsHuman = (l: JsonLink): boolean => l.needsHuman;

export function describeLocation(l: JsonLink): string {
  return `${l.file}:${l.line}`;
}

/** The fix's new URL, or the best suggestion's, plus which of the two it is. */
export function successorOf(l: JsonLink): { url: string; kind: 'fix' | 'suggestion' } | undefined {
  if (l.fix) return { url: l.fix.edit.replacement, kind: 'fix' };
  const s = l.verifications.find((v) => v.rejected !== 'malformed-response' && v.score > 0);
  return s ? { url: s.url, kind: 'suggestion' } : undefined;
}

/** `20210922140500` to `2021-09-22 14:05 UTC`. */
export function formatTimestamp(ts: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(ts);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]} UTC` : ts;
}
