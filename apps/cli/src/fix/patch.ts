/**
 * `necro fix --patch <file>` (necro-cli requirements 5.1, 5.2).
 *
 * Plans the edit set with `planTree` (no write to the tree), renders it with `renderUnifiedDiff`
 * and writes the diff to one file. Paths in the diff are `a/<file>` and `b/<file>`, relative to
 * the scanned root, so `git apply <file>` from that root applies it. `git apply` is atomic: if
 * any hunk no longer matches, nothing is applied.
 *
 * An empty diff is not written, because `git apply` rejects an empty patch file.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { renderUnifiedDiff } from './diff.js';
import { nodeTreeIo, planTree } from './apply.js';
import type { FixFileOutcome, TreeIo } from './apply.js';
import type { Edit } from '@necro/core';

export interface PatchResult {
  /** Absolute path of the patch file, or undefined when there was nothing to write. */
  readonly written: string | undefined;
  readonly files: readonly string[];
  readonly outcomes: readonly FixFileOutcome[];
}

export interface PatchDeps {
  readonly cwd: string;
  readonly treeIo?: TreeIo;
  /** Injected for tests. Defaults to creating parent directories and writing the file. */
  readonly writeFile?: (path: string, text: string) => Promise<void>;
}

const defaultWrite = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
};

export async function writePatch(
  options: { readonly root: string; readonly edits: readonly Edit[]; readonly target: string },
  deps: PatchDeps,
): Promise<PatchResult> {
  const plan = await planTree(
    { root: options.root, edits: options.edits },
    deps.treeIo ?? nodeTreeIo,
  );
  const diff = renderUnifiedDiff(plan.changes);
  const files = plan.changes.map((c) => c.file).sort();
  if (diff === '') return { written: undefined, files, outcomes: plan.outcomes };
  const path = resolve(deps.cwd, options.target);
  await (deps.writeFile ?? defaultWrite)(path, diff);
  return { written: path, files, outcomes: plan.outcomes };
}
