/**
 * Local git facts `--pr` needs: the `origin` URL and the scanned directory's path inside the
 * repository (so edit paths, which are relative to the scan root, become repo-relative).
 * Read-only git commands; nothing is pushed.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface GitInfo {
  /** URL of `origin`, undefined when there is none or the directory is not a repository. */
  readonly originUrl: string | undefined;
  /** Scan root relative to the repository top level, `/`-separated, with trailing `/` or `''`. */
  readonly prefix: string;
}

async function git(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    return (await run('git', args, { cwd })).stdout.trim();
  } catch {
    return undefined;
  }
}

export async function readGitInfo(root: string): Promise<GitInfo> {
  const [originUrl, prefix] = await Promise.all([
    git(root, ['remote', 'get-url', 'origin']),
    git(root, ['rev-parse', '--show-prefix']),
  ]);
  return {
    originUrl: originUrl === '' ? undefined : originUrl,
    prefix: prefix ?? '',
  };
}
