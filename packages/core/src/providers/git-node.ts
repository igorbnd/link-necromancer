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

export function nodeGit(root: string): Git {
  return {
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
