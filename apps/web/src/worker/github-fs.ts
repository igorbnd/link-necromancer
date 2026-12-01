/**
 * `FileSystem` over the GitHub REST API (graveyard-dashboard task 2): a recursive tree listing,
 * then file contents by path at a fixed commit. There is no `write` method, so "the dashboard
 * cannot modify a repository" is structural, not a policy.
 *
 * The token is the server's own read-only token, sent only to api.github.com. It never appears in
 * an error message and never reaches the client.
 */
import type { FileSystem } from '@necro/core';
import type { FetchFn } from './guard.js';

export interface GithubFsOptions {
  readonly owner: string;
  readonly repo: string;
  /** Commit SHA the whole scan is pinned to. */
  readonly sha: string;
  readonly token?: string;
  readonly fetch: FetchFn;
  /** Only paths with one of these extensions are listed. */
  readonly extensions?: readonly string[];
  /** Restrict to a subdirectory, without a leading or trailing slash. */
  readonly subdirectory?: string;
  /** Files listed at most. Beyond this the listing is cut and `capped` is set. */
  readonly maxFiles: number;
  /** Largest single file read, in bytes. Bigger files are skipped. */
  readonly maxFileBytes?: number;
}

export class GithubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GithubError';
    this.status = status;
  }
}

interface TreeResponse {
  truncated?: boolean;
  tree?: { path?: string; type?: string; size?: number }[];
}

const DEFAULT_EXTENSIONS = ['.md', '.markdown', '.mdx'];

export interface GithubFs extends FileSystem {
  /** True when GitHub itself truncated the tree. What it returned was still scanned. */
  readonly treeTruncated: boolean;
  /** True when more matching files existed than `maxFiles`. */
  readonly capped: boolean;
  /** Matching files found before the cap. */
  readonly matched: number;
}

export function githubHeaders(token: string | undefined, accept: string): Record<string, string> {
  return {
    Accept: accept,
    'User-Agent': 'link-necromancer-dashboard',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function createGithubFs(o: GithubFsOptions): GithubFs {
  const exts = (o.extensions ?? DEFAULT_EXTENSIONS).map((e) => e.toLowerCase());
  const sub = o.subdirectory?.replace(/^\/+|\/+$/g, '');
  const maxFileBytes = o.maxFileBytes ?? 512 * 1024;
  const state = { treeTruncated: false, capped: false, matched: 0 };
  let sizes = new Map<string, number>();

  async function api(url: string, accept: string): Promise<Response> {
    // `redirect: 'manual'` keeps the guard's contract; GitHub answers directly for these routes.
    const res = await o.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: githubHeaders(o.token, accept),
    });
    return res;
  }

  return {
    get treeTruncated() {
      return state.treeTruncated;
    },
    get capped() {
      return state.capped;
    },
    get matched() {
      return state.matched;
    },

    async list() {
      const url = `https://api.github.com/repos/${o.owner}/${o.repo}/git/trees/${o.sha}?recursive=1`;
      const res = await api(url, 'application/vnd.github+json');
      if (!res.ok) throw new GithubError(res.status, `GitHub tree listing failed (${res.status})`);
      const body = (await res.json()) as TreeResponse;
      state.treeTruncated = body.truncated === true;

      const paths: string[] = [];
      sizes = new Map();
      for (const e of body.tree ?? []) {
        if (e.type !== 'blob' || !e.path) continue;
        if (sub && !e.path.startsWith(`${sub}/`)) continue;
        if (!exts.some((x) => e.path!.toLowerCase().endsWith(x))) continue;
        paths.push(e.path);
        if (typeof e.size === 'number') sizes.set(e.path, e.size);
      }
      paths.sort();
      state.matched = paths.length;
      state.capped = paths.length > o.maxFiles;
      return paths.slice(0, o.maxFiles);
    },

    async read(path) {
      const size = sizes.get(path);
      if (size !== undefined && size > maxFileBytes) {
        throw new GithubError(413, `${path} is larger than ${maxFileBytes} bytes and was skipped`);
      }
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      const url = `https://api.github.com/repos/${o.owner}/${o.repo}/contents/${encoded}?ref=${o.sha}`;
      const res = await api(url, 'application/vnd.github.raw+json');
      if (!res.ok)
        throw new GithubError(res.status, `GitHub could not read ${path} (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

/** What `POST /api/scan` needs to know about a repository before it starts a job. */
export interface RepoRef {
  readonly owner: string;
  readonly repo: string;
  readonly ref?: string;
}

const NAME = /^[A-Za-z0-9._-]{1,100}$/;
/** `.` and `..` match NAME but are path traversal, not names. */
const isName = (s: string): boolean => NAME.test(s) && s !== '.' && s !== '..';

/** `owner/repo`, `github.com/owner/repo`, or a full URL, optionally `/tree/<ref>`. */
export function parseRepoInput(input: string): RepoRef | undefined {
  let s = input.trim();
  if (!s) return undefined;
  s = s.replace(/^git@github\.com:/, 'https://github.com/');
  if (/^https?:\/\//i.test(s) || /^github\.com\//i.test(s)) {
    let url: URL;
    try {
      url = new URL(/^https?:/i.test(s) ? s : `https://${s}`);
    } catch {
      return undefined;
    }
    if (
      url.hostname.toLowerCase() !== 'github.com' &&
      url.hostname.toLowerCase() !== 'www.github.com'
    )
      return undefined;
    s = url.pathname.replace(/^\/+/, '');
  }
  const parts = s
    .replace(/\.git$/, '')
    .split('/')
    .filter(Boolean);
  const [owner, repo, kind, ...rest] = parts;
  if (!owner || !repo || !isName(owner) || !isName(repo)) return undefined;
  const ref = kind === 'tree' && rest.length > 0 ? rest.join('/') : undefined;
  return { owner, repo, ...(ref ? { ref } : {}) };
}

/** Resolve a ref (or the default branch) to a commit SHA, validating that the repo is public. */
export async function resolveCommit(
  o: Pick<GithubFsOptions, 'owner' | 'repo' | 'token' | 'fetch'> & { ref?: string },
): Promise<{ sha: string; ref: string }> {
  const fetchJson = async (url: string): Promise<unknown> => {
    const res = await o.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: githubHeaders(o.token, 'application/vnd.github+json'),
    });
    if (res.status === 404)
      throw new GithubError(404, 'Repository or ref not found, or the repository is private.');
    if (res.status === 403 || res.status === 429)
      throw new GithubError(429, 'GitHub rate limit reached. Try again shortly.');
    if (!res.ok) throw new GithubError(res.status, `GitHub returned ${res.status}`);
    return res.json();
  };
  const base = `https://api.github.com/repos/${o.owner}/${o.repo}`;
  const repo = (await fetchJson(base)) as { private?: boolean; default_branch?: string };
  if (repo.private === true)
    throw new GithubError(404, 'Repository or ref not found, or the repository is private.');
  const ref = o.ref ?? repo.default_branch ?? 'HEAD';
  const commit = (await fetchJson(`${base}/commits/${encodeURIComponent(ref)}`)) as {
    sha?: string;
  };
  if (!commit.sha || !/^[0-9a-f]{40}$/.test(commit.sha))
    throw new GithubError(502, 'GitHub returned no commit for that ref.');
  return { sha: commit.sha, ref };
}
