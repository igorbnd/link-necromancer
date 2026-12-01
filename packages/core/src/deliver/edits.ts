/**
 * Byte-exact edits (task 14.1, requirement 8). The second invariant: a fix rewrites the URL span
 * and leaves every other byte of the file untouched.
 *
 * Edits are byte spans with an `expected`-bytes guard, applied per file in descending order.
 * Application is all-or-nothing per file, which is what makes it idempotent and safe:
 *
 *   1. every edit already sits at its shifted position  -> nothing to do ("already applied")
 *   2. every edit's `expected` bytes sit at its span      -> splice them all
 *   3. anything else (stale bytes, overlap, bad span)     -> change nothing, say why
 *
 * Case 1 is checked first, so a second run is a no-op even when a replacement happens to start
 * with the bytes it replaced. Byte offsets move when anything earlier in the file changes, so a
 * partly stale set cannot be trusted: a partial apply is worse than none.
 */
import type { Edit, LinkResult } from '../model/types.js';
import { repairAnchor } from '../url/anchor.js';

const enc = new TextEncoder();

export type SkipReason = 'stale' | 'overlap' | 'invalid-span';

export interface FileOutcome {
  readonly file: string;
  readonly status: 'applied' | 'already-applied' | SkipReason;
  /** Why the file was left alone, for the report. */
  readonly note?: string;
}

export interface ApplyResult {
  /** New content, for files that changed. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly outcomes: readonly FileOutcome[];
}

/**
 * Characters that would end or corrupt a Markdown link destination in the three places a URL
 * can sit: `(...)`, `<...>` and bare text. Percent-encoding them keeps the URL equivalent.
 */
export function safeDestination(url: string): string {
  return url.replace(/[\s()<>\\`]/g, (c) =>
    encodeURIComponent(c).replace(/[()]/g, (p) => (p === '(' ? '%28' : '%29')),
  );
}

/** The URL a result should be rewritten to, or undefined when it should not be rewritten. */
export function replacementFor(result: LinkResult): string | undefined {
  const { link, verdict } = result;
  if (verdict === 'RESURRECTED' && result.best) {
    const a = result.best.anchor;
    const frag = a === undefined || a.lost ? undefined : (a.repaired ?? a.original);
    return safeDestination(result.best.candidate.url + (frag ? `#${frag}` : ''));
  }
  if (verdict === 'ARCHIVED' && result.condition.snapshot) {
    const snap = result.condition.snapshot;
    let frag: string | undefined;
    if (link.fragment !== undefined) {
      const a = repairAnchor(link.fragment, snap.page);
      frag = a.lost ? undefined : (a.repaired ?? a.original);
    }
    return safeDestination(snap.url + (frag ? `#${frag}` : ''));
  }
  return undefined;
}

/** Build the edit for a result. Only `replace` actions yield one (requirement 8.8). */
export function editFor(result: LinkResult): Edit | undefined {
  if (result.action !== 'replace') return undefined;
  const replacement = replacementFor(result);
  if (replacement === undefined) return undefined;
  const { link } = result;
  return {
    file: link.file,
    byteStart: link.byteStart,
    byteEnd: link.byteEnd,
    expected: link.rawUrl,
    replacement,
  };
}

function matches(buf: Uint8Array, at: number, want: Uint8Array): boolean {
  if (at < 0 || at + want.length > buf.length) return false;
  for (let i = 0; i < want.length; i++) if (buf[at + i] !== want[i]) return false;
  return true;
}

function splice(buf: Uint8Array, sorted: readonly Edit[]): Uint8Array {
  // Build forward from the original, so no offset needs adjusting.
  const parts: Uint8Array[] = [];
  let cursor = 0;
  for (const e of sorted) {
    parts.push(buf.subarray(cursor, e.byteStart), enc.encode(e.replacement));
    cursor = e.byteEnd;
  }
  parts.push(buf.subarray(cursor));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function applyToFile(
  file: string,
  buf: Uint8Array,
  edits: readonly Edit[],
  detectApplied: boolean,
): { outcome: FileOutcome; content?: Uint8Array } {
  const asc = [...edits].sort((a, b) => a.byteStart - b.byteStart || a.byteEnd - b.byteEnd);

  for (const e of asc) {
    if (
      !Number.isInteger(e.byteStart) ||
      !Number.isInteger(e.byteEnd) ||
      e.byteStart < 0 ||
      e.byteEnd < e.byteStart ||
      e.byteEnd > buf.length
    ) {
      // A span past the end of the file can also mean the file shrank, which is also stale.
      return {
        outcome: {
          file,
          status: 'invalid-span',
          note: `edit at ${e.byteStart}-${e.byteEnd} does not fit the file`,
        },
      };
    }
  }
  for (let i = 1; i < asc.length; i++) {
    if ((asc[i] as Edit).byteStart < (asc[i - 1] as Edit).byteEnd) {
      return { outcome: { file, status: 'overlap', note: 'edits overlap; none were applied' } };
    }
  }

  // 1. Already applied: each replacement sits where this edit would have put it.
  let shift = 0;
  let allApplied = detectApplied;
  for (const e of detectApplied ? asc : []) {
    const rep = enc.encode(e.replacement);
    if (!matches(buf, e.byteStart + shift, rep)) {
      allApplied = false;
      break;
    }
    shift += rep.length - enc.encode(e.expected).length;
  }
  if (allApplied) return { outcome: { file, status: 'already-applied' } };

  // 2. Every guard holds: splice.
  if (
    asc.every(
      (e) =>
        matches(buf, e.byteStart, enc.encode(e.expected)) &&
        enc.encode(e.expected).length === e.byteEnd - e.byteStart,
    )
  ) {
    return { outcome: { file, status: 'applied' }, content: splice(buf, asc) };
  }

  // 3. Stale.
  return {
    outcome: { file, status: 'stale', note: 'the file changed since the scan; re-run the scan' },
  };
}

export interface ApplyOptions {
  /**
   * Recognise a set whose replacements are already in place and leave the file alone. On by
   * default; this is what makes a second run a no-op. Undoing a patch turns it off, because an
   * inverse edit can look "already applied" when its replacement is a prefix of what it removes.
   */
  readonly detectApplied?: boolean;
}

/** Apply edits to in-memory files. Pure: nothing is written anywhere. */
export function applyEdits(
  files: ReadonlyMap<string, Uint8Array>,
  edits: readonly Edit[],
  options: ApplyOptions = {},
): ApplyResult {
  const byFile = new Map<string, Edit[]>();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);

  const out = new Map<string, Uint8Array>();
  const outcomes: FileOutcome[] = [];
  for (const [file, list] of [...byFile].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const buf = files.get(file);
    if (!buf) {
      outcomes.push({ file, status: 'stale', note: 'file not found' });
      continue;
    }
    const r = applyToFile(file, buf, list, options.detectApplied ?? true);
    outcomes.push(r.outcome);
    if (r.content) out.set(file, r.content);
  }
  return { files: out, outcomes };
}

/**
 * The edits that undo `edits` on a file they were applied to (requirement 8.6). Spans are
 * expressed in the patched file's coordinates, so
 * `applyEdits(patched, invertEdits(edits), { detectApplied: false })` restores the original byte for byte.
 */
export function invertEdits(edits: readonly Edit[]): Edit[] {
  const byFile = new Map<string, Edit[]>();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  const out: Edit[] = [];
  for (const list of byFile.values()) {
    const asc = [...list].sort((a, b) => a.byteStart - b.byteStart);
    let shift = 0;
    for (const e of asc) {
      const start = e.byteStart + shift;
      const repLen = enc.encode(e.replacement).length;
      out.push({
        file: e.file,
        byteStart: start,
        byteEnd: start + repLen,
        expected: e.replacement,
        replacement: e.expected,
      });
      shift += repLen - enc.encode(e.expected).length;
    }
  }
  return out;
}
