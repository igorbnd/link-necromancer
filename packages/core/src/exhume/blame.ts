/**
 * Link age from git history (requirement 3).
 *
 * One `git blame --porcelain` pass per file, indexed by final line number. Parsing is pure so it
 * is tested against captured output; running git is the host's job (the `Git` provider).
 */
import type { Git } from '../providers/types.js';

export interface LineBlame {
  /** ISO 8601 in UTC. */
  readonly addedAt: string;
  readonly commit: string;
}

const HEADER = /^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$/;
const UNCOMMITTED = /^0+$/;

/**
 * Porcelain format: a header line `<sha> <orig-line> <final-line> [<group-size>]`, then `key value`
 * lines (only the first time a commit appears), then the source line prefixed with a tab.
 * Lines after the first of a group repeat the header and the tab line only.
 */
export function parseBlamePorcelain(output: string): Map<number, LineBlame> {
  const byCommit = new Map<string, number>();
  const lines = new Map<number, LineBlame>();
  let sha: string | undefined;
  let finalLine = 0;
  for (const line of output.split('\n')) {
    if (line.startsWith('\t')) {
      if (sha !== undefined && !UNCOMMITTED.test(sha)) {
        const time = byCommit.get(sha);
        if (time !== undefined) {
          lines.set(finalLine, { addedAt: new Date(time * 1000).toISOString(), commit: sha });
        }
      }
      sha = undefined;
      continue;
    }
    const header = HEADER.exec(line);
    if (header && sha === undefined) {
      sha = header[1];
      finalLine = Number(header[2]);
      continue;
    }
    if (sha !== undefined && line.startsWith('author-time ')) {
      byCommit.set(sha, Number(line.slice('author-time '.length)));
    }
  }
  return lines;
}

export async function blameFile(
  git: Git,
  file: string,
): Promise<Map<number, LineBlame> | undefined> {
  try {
    const out = await git.blamePorcelain(file);
    return out === undefined ? undefined : parseBlamePorcelain(out);
  } catch {
    return undefined;
  }
}

export const SHALLOW_WARNING =
  'This clone is shallow: link dates may be truncated to the shallow boundary.';
