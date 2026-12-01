/**
 * Working-tree application of the core edit set (necro-cli requirements 1.2, 6.2).
 *
 * This module does not edit bytes itself. It selects the edits, checks that every path stays
 * inside the scanned root, reads the files, hands them to core's `applyEdits` (byte spans with an
 * `expected`-bytes guard, all-or-nothing per file) and writes back only the files that changed.
 *
 * A path that escapes the root is a result (`outside-root`), never a throw, and the file is not
 * read or written. Containment is checked twice: lexically (`..`, absolute paths) and on the
 * real path (symlinks), so a link inside the tree pointing out of it is rejected as well.
 */
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { applyEdits, collectEdits } from '@necro/core';
import type { Edit, FileOutcome, RunReport } from '@necro/core';

export type FixStatus = FileOutcome['status'] | 'outside-root' | 'unreadable' | 'write-failed';

export interface FixFileOutcome {
  readonly file: string;
  readonly status: FixStatus;
  readonly note?: string;
}

export interface PlannedChange {
  readonly file: string;
  readonly path: string;
  readonly before: Uint8Array;
  readonly after: Uint8Array;
}

export interface FixPlan {
  /** Per-file outcomes for files that will not be written (rejected, stale, unreadable...). */
  readonly outcomes: readonly FixFileOutcome[];
  /** Files whose bytes would change. Nothing has been written. */
  readonly changes: readonly PlannedChange[];
}

export interface FixResult {
  readonly outcomes: readonly FixFileOutcome[];
  /** Files actually rewritten. */
  readonly changed: readonly string[];
}

export interface TreeIo {
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly writeFile: (path: string, data: Uint8Array) => Promise<void>;
  readonly realpath: (path: string) => Promise<string>;
}

export const nodeTreeIo: TreeIo = {
  readFile: async (p) => new Uint8Array(await readFile(p)),
  writeFile: (p, data) => writeFile(p, data),
  realpath: (p) => realpath(p),
};

/**
 * The edits to apply: those core derives from the report, keeping only results that clear
 * `threshold`. A RESURRECTED fix carries a verification score. An ARCHIVED fix has none (its
 * evidence is the snapshot itself), so the threshold does not apply to it.
 */
export function selectEdits(report: Pick<RunReport, 'results'>, threshold: number): Edit[] {
  const kept = report.results.filter(
    (r) => r.verdict !== 'RESURRECTED' || (r.best !== undefined && r.best.score >= threshold),
  );
  return collectEdits({ results: kept });
}

/** True when `target` is `root` or inside it. Both must already be absolute. */
const isInside = (root: string, target: string): boolean => {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

async function containedPath(
  io: TreeIo,
  root: string,
  realRoot: string,
  file: string,
): Promise<{ path: string } | { reason: string }> {
  const abs = resolve(root, file);
  if (isAbsolute(file) || !isInside(root, abs))
    return { reason: 'path is outside the scanned root' };
  let real: string;
  try {
    real = await io.realpath(abs);
  } catch {
    return { path: abs }; // missing file: reported as unreadable by the caller
  }
  if (!isInside(realRoot, real)) return { reason: 'path resolves outside the scanned root' };
  return { path: real };
}

/** Everything `applyToTree` does except the write. `--dry-run` and `--patch` use this. */
export async function planTree(
  options: { readonly root: string; readonly edits: readonly Edit[] },
  io: TreeIo = nodeTreeIo,
): Promise<FixPlan> {
  const root = resolve(options.root);
  let realRoot = root;
  try {
    realRoot = await io.realpath(root);
  } catch {
    // Keep the lexical root; reads below will fail as results.
  }

  const outcomes: FixFileOutcome[] = [];
  const paths = new Map<string, string>();
  const contents = new Map<string, Uint8Array>();
  const allowed: Edit[] = [];
  const decided = new Set<string>();

  for (const edit of options.edits) {
    if (decided.has(edit.file)) {
      if (paths.has(edit.file)) allowed.push(edit);
      continue;
    }
    decided.add(edit.file);
    const c = await containedPath(io, root, realRoot, edit.file);
    if ('reason' in c) {
      outcomes.push({ file: edit.file, status: 'outside-root', note: c.reason });
      continue;
    }
    try {
      contents.set(edit.file, await io.readFile(c.path));
    } catch {
      outcomes.push({ file: edit.file, status: 'unreadable', note: 'file could not be read' });
      continue;
    }
    paths.set(edit.file, c.path);
    allowed.push(edit);
  }

  const applied = applyEdits(contents, allowed);
  const changes: PlannedChange[] = [];
  for (const o of applied.outcomes) {
    const data = applied.files.get(o.file);
    const path = paths.get(o.file);
    const before = contents.get(o.file);
    if (data === undefined || path === undefined || before === undefined) {
      outcomes.push({ file: o.file, status: o.status, ...(o.note ? { note: o.note } : {}) });
      continue;
    }
    changes.push({ file: o.file, path, before, after: data });
  }
  return { outcomes, changes };
}

export async function applyToTree(
  options: { readonly root: string; readonly edits: readonly Edit[] },
  io: TreeIo = nodeTreeIo,
): Promise<FixResult> {
  const plan = await planTree(options, io);
  const outcomes: FixFileOutcome[] = [...plan.outcomes];
  const changed: string[] = [];
  for (const c of plan.changes) {
    try {
      await io.writeFile(c.path, c.after);
      changed.push(c.file);
      outcomes.push({ file: c.file, status: 'applied' });
    } catch {
      outcomes.push({ file: c.file, status: 'write-failed', note: 'file could not be written' });
    }
  }
  outcomes.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { outcomes, changed: changed.sort() };
}
