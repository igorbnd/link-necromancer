/**
 * Stateful in-memory GitHub shared by the `necro fix --pr` end-to-end tests (necro-cli 4.11 and
 * 6.5), plus the small git helpers they use to seed it from a working copy.
 *
 * The fake keeps real refs, blobs, trees, commits and pull requests, and logs every call. Drift
 * guard: every fake method takes the parameter type of the matching `@octokit/rest` method and
 * returns a `Pick` of its response `data`, and the fake is typed as the production `GitHubClient`.
 */
/* eslint-disable @typescript-eslint/require-await -- fake async client */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Octokit } from '@octokit/rest';
import { expect } from 'vitest';
import type { GitHubClient } from './client.js';
import type { OpenPull } from './pr-writer.js';

// ---- Drift guards (compile time) ------------------------------------------------------------

/** The production client interface must be satisfied by the real Octokit. */
export const octokitIsAGitHubClient = (o: Octokit): GitHubClient => o;

type Fn = (...args: never[]) => unknown;
type Params<F extends Fn> = NonNullable<Parameters<F>[0]>;
type Data<F extends Fn> = Awaited<ReturnType<F>> extends { data: infer D } ? D : never;
type Reply<F extends Fn, K extends keyof Data<F>> = Promise<{ data: Pick<Data<F>, K> }>;

// ---- Stateful fake GitHub -------------------------------------------------------------------

const MUTATING = new Set([
  'git.createBlob',
  'git.createTree',
  'git.createCommit',
  'git.createRef',
  'git.updateRef',
  'pulls.create',
  'pulls.update',
]);

interface TreeEntry {
  path: string;
  mode: string;
  type: 'blob';
  sha: string;
}

const sha1 = (...parts: Array<string | Uint8Array>): string => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p);
  return h.digest('hex');
};
export const blobSha = (bytes: Uint8Array): string => sha1(`blob ${bytes.byteLength}\0`, bytes);

const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { status: 404 });

export function createFakeGitHub(
  initial: ReadonlyArray<{ path: string; mode: string; bytes: Uint8Array }>,
) {
  const calls: string[] = [];
  const blobs = new Map<string, Uint8Array>();
  const trees = new Map<string, TreeEntry[]>();
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const refs = new Map<string, string>();
  const pulls: Array<OpenPull & { body: string; title: string }> = [];
  const log = (name: string): void => void calls.push(name);

  const baseEntries: TreeEntry[] = initial.map((f) => {
    const sha = blobSha(f.bytes);
    blobs.set(sha, f.bytes);
    return { path: f.path, mode: f.mode, type: 'blob', sha };
  });
  const baseTree = sha1('tree', JSON.stringify(baseEntries));
  trees.set(baseTree, baseEntries);
  const baseCommit = sha1('commit', baseTree);
  commits.set(baseCommit, { tree: baseTree, parents: [], message: 'base' });
  refs.set('heads/main', baseCommit);
  const baseCommitCount = commits.size;

  const client: GitHubClient = {
    repos: {
      get: async (_p: Params<Octokit['repos']['get']>) => {
        log('repos.get');
        return {
          headers: { 'x-oauth-scopes': 'repo' },
          data: { default_branch: 'main', private: true, permissions: { push: true } },
        };
      },
    },
    git: {
      getRef: async (
        p: Params<Octokit['git']['getRef']>,
      ): Reply<Octokit['git']['getRef'], 'object'> => {
        log('git.getRef');
        const sha = refs.get(p.ref);
        if (sha === undefined) throw notFound(p.ref);
        return { data: { object: { sha, type: 'commit', url: '' } } };
      },
      getCommit: async (
        p: Params<Octokit['git']['getCommit']>,
      ): Reply<Octokit['git']['getCommit'], 'tree'> => {
        log('git.getCommit');
        const c = commits.get(p.commit_sha);
        if (c === undefined) throw notFound(p.commit_sha);
        return { data: { tree: { sha: c.tree, url: '' } } };
      },
      getTree: async (
        p: Params<Octokit['git']['getTree']>,
      ): Reply<Octokit['git']['getTree'], 'tree' | 'truncated'> => {
        log('git.getTree');
        const t = trees.get(p.tree_sha);
        if (t === undefined) throw notFound(p.tree_sha);
        return { data: { truncated: false, tree: t.map((e) => ({ ...e })) } };
      },
      createBlob: async (
        p: Params<Octokit['git']['createBlob']>,
      ): Reply<Octokit['git']['createBlob'], 'sha'> => {
        log('git.createBlob');
        expect(p.encoding).toBe('base64');
        const bytes = Buffer.from(p.content, 'base64');
        const sha = blobSha(bytes);
        blobs.set(sha, bytes);
        return { data: { sha } };
      },
      createTree: async (
        p: Params<Octokit['git']['createTree']>,
      ): Reply<Octokit['git']['createTree'], 'sha'> => {
        log('git.createTree');
        const base = trees.get(p.base_tree ?? '');
        if (base === undefined) throw notFound('base_tree');
        const merged = new Map(base.map((e) => [e.path, e]));
        for (const e of p.tree) {
          if (e.path === undefined || e.sha == null || !blobs.has(e.sha)) {
            throw Object.assign(new Error('tree references a missing blob'), { status: 422 });
          }
          merged.set(e.path, {
            path: e.path,
            mode: e.mode ?? '100644',
            type: 'blob',
            sha: e.sha,
          });
        }
        const entries = [...merged.values()];
        const sha = sha1('tree', JSON.stringify(entries));
        trees.set(sha, entries);
        return { data: { sha } };
      },
      createCommit: async (
        p: Params<Octokit['git']['createCommit']>,
      ): Reply<Octokit['git']['createCommit'], 'sha'> => {
        log('git.createCommit');
        if (!trees.has(p.tree)) throw notFound(p.tree);
        const parents = p.parents ?? [];
        const sha = sha1('commit', p.tree, parents.join(','), p.message);
        commits.set(sha, { tree: p.tree, parents, message: p.message });
        return { data: { sha } };
      },
      createRef: async (p: Params<Octokit['git']['createRef']>) => {
        log('git.createRef');
        const name = p.ref.replace(/^refs\//, '');
        if (refs.has(name))
          throw Object.assign(new Error('Reference already exists'), { status: 422 });
        if (!commits.has(p.sha))
          throw Object.assign(new Error('Object does not exist'), { status: 422 });
        refs.set(name, p.sha);
        return { data: {} };
      },
      updateRef: async (p: Params<Octokit['git']['updateRef']>) => {
        log('git.updateRef');
        if (!refs.has(p.ref)) throw notFound(p.ref);
        refs.set(p.ref, p.sha);
        return { data: {} };
      },
    },
    pulls: {
      list: async (p: Params<Octokit['pulls']['list']>) => {
        log('pulls.list');
        const head = p.head?.split(':')[1];
        const wanted = (x: OpenPull): boolean =>
          (head === undefined || x.head.ref === head) && (p.state === 'all' || x.state === 'open');
        return { data: pulls.filter(wanted) };
      },
      create: async (p: Params<Octokit['pulls']['create']>) => {
        log('pulls.create');
        if (p.head === undefined || p.base === '' || !refs.has(`heads/${p.head}`)) {
          throw Object.assign(new Error('head branch does not exist'), { status: 422 });
        }
        const number = pulls.length + 1;
        const html_url = `https://github.com/o/r/pull/${number}`;
        pulls.push({
          number,
          html_url,
          state: 'open',
          merged_at: null,
          title: p.title ?? '',
          body: p.body ?? '',
          head: { ref: p.head, repo: { full_name: 'o/r' } },
          base: { ref: p.base },
        });
        return { data: { html_url, number } };
      },
      update: async (p: Params<Octokit['pulls']['update']>) => {
        log('pulls.update');
        const pr = pulls.find((x) => x.number === p.pull_number);
        if (pr === undefined) throw notFound(`pull ${p.pull_number}`);
        if (p.body !== undefined) pr.body = p.body;
        return { data: {} };
      },
    },
  };

  return {
    client,
    calls,
    mutating: () => calls.filter((c) => MUTATING.has(c)),
    blobs,
    trees,
    commits,
    refs,
    pulls,
    baseCommit,
    newCommits: () => commits.size - baseCommitCount,
  };
}

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });

export async function baseState(dir: string) {
  const files: Array<{ path: string; mode: string; bytes: Uint8Array }> = [];
  for (const line of git(dir, 'ls-files', '-s').trim().split('\n')) {
    const [mode, , rest] = line.split(' ');
    const path = (rest ?? '').split('\t')[1];
    if (mode && path) files.push({ path, mode, bytes: await readFile(join(dir, path)) });
  }
  return files;
}
