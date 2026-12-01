/**
 * Unified diff over before/after bytes of an edited file. Shared by `--dry-run` (3.3) and
 * `--patch` (3.4).
 *
 * Line endings are preserved: lines are split after `\n`, so a CRLF file keeps its `\r` inside the
 * diff line, and a final line with no terminator gets the standard `\ No newline at end of file`
 * marker. Core edits replace a URL span and never add or remove a line break, so the two sides
 * have the same number of lines and only the lines holding an edited URL differ. If the line
 * counts do differ (not expected), the common head and tail are trimmed and the middle is
 * replaced as one block.
 */

export interface FileChange {
  readonly file: string;
  readonly before: Uint8Array;
  readonly after: Uint8Array;
}

/** Context lines around each change, as in `diff -u`. */
const CONTEXT = 3;

const decoder = new TextDecoder('utf-8');

const splitLines = (bytes: Uint8Array): string[] => {
  const text = decoder.decode(bytes);
  if (text === '') return [];
  const lines = text.split(/(?<=\n)/);
  return lines;
};

interface Range {
  readonly start: number; // index in `before`
  readonly endBefore: number;
  readonly startAfter: number;
  readonly endAfter: number;
}

function changedRanges(a: readonly string[], b: readonly string[]): Range[] {
  if (a.length === b.length) {
    const ranges: Range[] = [];
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      const last = ranges[ranges.length - 1];
      if (last && last.endBefore === i) {
        ranges[ranges.length - 1] = { ...last, endBefore: i + 1, endAfter: i + 1 };
      } else ranges.push({ start: i, endBefore: i + 1, startAfter: i, endAfter: i + 1 });
    }
    return ranges;
  }
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  return [{ start: head, endBefore: a.length - tail, startAfter: head, endAfter: b.length - tail }];
}

const body = (prefix: string, line: string): string =>
  line.endsWith('\n') ? `${prefix}${line}` : `${prefix}${line}\n\\ No newline at end of file\n`;

/** The diff of one file, or `''` when the bytes are identical. */
export function unifiedDiff(change: FileChange): string {
  const a = splitLines(change.before);
  const b = splitLines(change.after);
  const ranges = changedRanges(a, b);
  if (ranges.length === 0) return '';

  // Merge ranges whose context would overlap into one hunk.
  const groups: Range[][] = [];
  for (const r of ranges) {
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    if (g && prev && r.start - prev.endBefore <= CONTEXT * 2) g.push(r);
    else groups.push([r]);
  }

  let out = `--- a/${change.file}\n+++ b/${change.file}\n`;
  for (const g of groups) {
    const first = g[0] as Range;
    const last = g[g.length - 1] as Range;
    const from = Math.max(0, first.start - CONTEXT);
    const toBefore = Math.min(a.length, last.endBefore + CONTEXT);
    const offset = first.startAfter - first.start; // after-index minus before-index
    const fromAfter = from + offset;
    const lines: string[] = [];
    let cursor = from;
    let countBefore = 0;
    let countAfter = 0;
    for (const r of g) {
      for (; cursor < r.start; cursor++) {
        lines.push(body(' ', a[cursor] as string));
        countBefore++;
        countAfter++;
      }
      for (let i = r.start; i < r.endBefore; i++) {
        lines.push(body('-', a[i] as string));
        countBefore++;
      }
      for (let i = r.startAfter; i < r.endAfter; i++) {
        lines.push(body('+', b[i] as string));
        countAfter++;
      }
      cursor = r.endBefore;
    }
    for (; cursor < toBefore; cursor++) {
      lines.push(body(' ', a[cursor] as string));
      countBefore++;
      countAfter++;
    }
    const startB = countBefore === 0 ? from : from + 1;
    const startA = countAfter === 0 ? fromAfter : fromAfter + 1;
    out += `@@ -${startB},${countBefore} +${startA},${countAfter} @@\n${lines.join('')}`;
  }
  return out;
}

/** Diffs for all changed files, sorted by path. */
export function renderUnifiedDiff(changes: readonly FileChange[]): string {
  return [...changes]
    .sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : 0))
    .map(unifiedDiff)
    .join('');
}
