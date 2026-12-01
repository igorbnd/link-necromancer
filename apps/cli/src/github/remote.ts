/**
 * Resolve the GitHub repository a `--pr` run targets (necro-cli requirement 4.2).
 *
 * `parseGitHubRemote` is pure. `resolveRepo` asks an injected Octokit-like client for the default
 * branch. Expected conditions (non-GitHub host, unparsable URL, API failure) are results with
 * `exitCode: 2`, never exceptions. Remote URLs can embed credentials, so the userinfo is never
 * kept in a parsed value or in any message.
 */
import { ExitCode } from '../exit.js';

export interface GitHubRepoRef {
  readonly owner: string;
  readonly repo: string;
}

export type ParseRemoteResult =
  | { readonly ok: true; readonly ref: GitHubRepoRef }
  | { readonly ok: false; readonly reason: 'not-github' | 'invalid'; readonly host?: string };

export interface RemoteError {
  readonly ok: false;
  readonly exitCode: typeof ExitCode.ConfigError;
  readonly message: string;
}

export interface ResolvedRepo extends GitHubRepoRef {
  readonly defaultBranch: string;
}

/** The one Octokit method this module needs, so tests inject a plain object. */
export interface RepoClient {
  readonly repos: {
    get(params: { owner: string; repo: string }): Promise<{ data: { default_branch: string } }>;
  };
}

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
const SEGMENT = /^[A-Za-z0-9_.-]+$/;

function toRef(path: string): GitHubRepoRef | undefined {
  const parts = path.replace(/^\/+/, '').replace(/\/+$/, '').split('/');
  if (parts.length !== 2) return undefined;
  const owner = parts[0];
  const repo = (parts[1] ?? '').replace(/\.git$/i, '');
  if (owner === undefined || !SEGMENT.test(owner) || !SEGMENT.test(repo)) return undefined;
  if (repo === '.' || repo === '..' || owner === '.' || owner === '..') return undefined;
  return { owner, repo };
}

/** Parses https, ssh:// and scp-style (`git@github.com:o/r`) remotes, with or without `.git`. */
export function parseGitHubRemote(remoteUrl: string): ParseRemoteResult {
  const url = remoteUrl.trim();
  let host: string;
  let path: string;
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(url);
  if (scp !== null && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    host = scp[1] ?? '';
    path = scp[2] ?? '';
  } else {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(parsed.protocol)) {
      return { ok: false, reason: 'invalid' };
    }
    host = parsed.hostname;
    path = parsed.pathname;
  }
  host = host.toLowerCase();
  if (!GITHUB_HOSTS.has(host)) return { ok: false, reason: 'not-github', host };
  const ref = toRef(path);
  return ref === undefined ? { ok: false, reason: 'invalid' } : { ok: true, ref };
}

const fail = (message: string): RemoteError => ({
  ok: false,
  exitCode: ExitCode.ConfigError,
  message,
});

export async function resolveRepo(options: {
  /** URL of `origin`, or undefined when the repository has none. */
  readonly remoteUrl: string | undefined;
  readonly client: RepoClient;
}): Promise<({ readonly ok: true } & ResolvedRepo) | RemoteError> {
  if (options.remoteUrl === undefined || options.remoteUrl.trim() === '') {
    return fail('necro: --pr needs a git remote named "origin", but none is configured');
  }
  const parsed = parseGitHubRemote(options.remoteUrl);
  if (!parsed.ok) {
    if (parsed.reason === 'not-github') {
      return fail(
        `necro: origin points at ${parsed.host ?? 'a non-GitHub host'}; --pr supports GitHub only (other git hosts are a non-goal)`,
      );
    }
    return fail('necro: could not read a GitHub owner and repository from the origin remote URL');
  }
  const { owner, repo } = parsed.ref;
  try {
    const { data } = await options.client.repos.get({ owner, repo });
    if (typeof data.default_branch !== 'string' || data.default_branch === '') {
      return fail(`necro: GitHub returned no default branch for ${owner}/${repo}`);
    }
    return { ok: true, owner, repo, defaultBranch: data.default_branch };
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    const detail = typeof status === 'number' ? ` (HTTP ${status})` : '';
    return fail(`necro: could not read ${owner}/${repo} from the GitHub API${detail}`);
  }
}
