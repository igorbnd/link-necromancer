/** Node `FileSystem` over a local directory. Only the Node host imports this module. */
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FileSystem } from './types.js';

const run = promisify(execFile);
const ALWAYS_SKIP = new Set(['.git']);
const NON_GIT_SKIP = new Set(['node_modules']);

async function walk(
  root: string,
  rel: string,
  skip: ReadonlySet<string>,
  out: string[],
): Promise<void> {
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  for (const e of entries) {
    if (ALWAYS_SKIP.has(e.name) || skip.has(e.name)) continue;
    const path = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) await walk(root, path, skip, out);
    else if (e.isFile()) out.push(path);
  }
}

async function gitListing(root: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await run(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: root, maxBuffer: 256 * 1024 * 1024 },
    );
    return stdout.split('\0').filter(Boolean);
  } catch {
    return undefined;
  }
}

export function nodeFileSystem(root: string): FileSystem {
  return {
    async list({ respectGitignore }) {
      if (respectGitignore) {
        const tracked = await gitListing(root);
        if (tracked) return [...new Set(tracked)].sort();
      }
      const out: string[] = [];
      await walk(root, '', respectGitignore ? NON_GIT_SKIP : new Set(), out);
      return out.sort();
    },
    async read(path) {
      return new Uint8Array(await readFile(join(root, path)));
    },
  };
}
