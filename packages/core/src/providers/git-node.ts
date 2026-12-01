/** Node `Git` over a local working tree. Only the Node host imports this module. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Git } from './types.js';

const run = promisify(execFile);

async function git(root: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await run('git', args, { cwd: root, maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  } catch {
    return undefined;
  }
}

/**
 * Paths from `git status --porcelain -z`, which are relative to the repository top level.
 * A rename or copy entry (`R  new\0old`) names both paths; both are reported.
 */
export function parsePorcelainZ(out: string): string[] {
  const parts = out.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? '';
    if (entry.length < 4) continue;
    paths.push(entry.slice(3));
    if (entry[0] === 'R' || entry[0] === 'C' || entry[1] === 'R' || entry[1] === 'C') {
      const from = parts[++i];
      if (from) paths.push(from);
    }
  }
  return paths;
}

export function nodeGit(root: string): Required<Git> {
  return {
    async dirtyFiles() {
      const status = await git(root, ['status', '--porcelain', '-z', '--untracked-files=all']);
      if (status === undefined) return undefined;
      const prefix = ((await git(root, ['rev-parse', '--show-prefix'])) ?? '').trim();
      return parsePorcelainZ(status)
        .filter((p) => p.startsWith(prefix))
        .map((p) => p.slice(prefix.length));
    },
    blamePorcelain: (file) => git(root, ['blame', '--porcelain', '--', file]),
    async isShallow() {
      return (await git(root, ['rev-parse', '--is-shallow-repository']))?.trim() === 'true';
    },
    async changedFiles(base) {
      const out = await git(root, ['diff', '--name-only', '-z', `${base}...HEAD`]);
      return out === undefined ? undefined : out.split('\0').filter(Boolean);
    },
  };
}
