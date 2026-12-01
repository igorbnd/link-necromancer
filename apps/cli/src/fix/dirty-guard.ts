/**
 * Dirty-tree guard for `necro fix` (necro-cli requirement 6.1).
 *
 * Intersects the files with uncommitted changes (`git status --porcelain`, through the injected
 * `Git` provider) with the files the fix would edit. Only a real overlap blocks: unrelated local
 * changes do not. `--allow-dirty` bypasses the check without asking git at all.
 *
 * A directory that is not a git working tree has no notion of "uncommitted", so there is nothing
 * to guard and the result says so (`not-a-repo`), which the command prints. The guard runs before
 * any write.
 */
import type { Git } from '@necro/core';

export type DirtyGuardResult =
  | { readonly kind: 'ok' }
  | { readonly kind: 'bypassed' }
  | { readonly kind: 'not-a-repo' }
  | { readonly kind: 'blocked'; readonly overlap: readonly string[] };

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '');

/** Pure intersection; sorted, de-duplicated, in the spelling of `editFiles`. */
export function overlapOf(dirty: readonly string[], editFiles: readonly string[]): string[] {
  const dirtySet = new Set(dirty.map(norm));
  return [...new Set(editFiles.filter((f) => dirtySet.has(norm(f))))].sort();
}

export async function checkDirtyTree(options: {
  readonly git: Pick<Git, 'dirtyFiles'> | undefined;
  readonly editFiles: readonly string[];
  readonly allowDirty: boolean;
}): Promise<DirtyGuardResult> {
  if (options.allowDirty) return { kind: 'bypassed' };
  if (options.editFiles.length === 0) return { kind: 'ok' };
  const dirty = await options.git?.dirtyFiles?.().catch(() => undefined);
  if (dirty === undefined) return { kind: 'not-a-repo' };
  const overlap = overlapOf(dirty, options.editFiles);
  return overlap.length > 0 ? { kind: 'blocked', overlap } : { kind: 'ok' };
}

export function renderDirtyRefusal(overlap: readonly string[]): string {
  return [
    `necro: refusing to edit ${overlap.length} file${overlap.length === 1 ? '' : 's'} with uncommitted changes (nothing was changed):`,
    ...overlap.map((f) => `  ${f}`),
    'Commit or stash them, or pass --allow-dirty to edit them anyway.',
  ].join('\n');
}

export const NOT_A_REPO_NOTICE =
  'necro: not a git working tree, so there is no dirty-tree guard; files will be edited in place';
