/**
 * End-to-end `necro fix --pr` against a stateful in-memory GitHub (necro-cli task 4.11,
 * requirements 4.4 and 4.7).
 *
 * The fake keeps real refs, blobs, trees, commits and pull requests, and logs every call. Two
 * runs drive `run(['fix', ..., '--pr'])` on copies of the haunted repo from the replay cache:
 * the first must make the exact ordered call sequence (one tree, one commit, one ref, one PR);
 * the second, from the same base state with the same edit set, must make no mutating call.
 *
 * Drift guard: every fake method takes the parameter type of the matching `@octokit/rest` method
 * and returns a `Pick` of its response `data`, and the fake is typed as the production
 * `GitHubClient`. The `Octokit` class is also checked to be assignable to `GitHubClient`. A signature
 * change in Octokit or in the writer's client interface fails `pnpm typecheck`.
 */
/* eslint-disable @typescript-eslint/require-await -- fake async client */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Octokit } from '@octokit/rest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  replayDeps,
} from '../../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';
import type { GitHubClient } from './client.js';
import type { OpenPull } from './pr-writer.js';
import { TOKEN_ENV_VAR } from './token.js';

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
const blobSha = (bytes: Uint8Array): string => sha1(`blob ${bytes.byteLength}\0`, bytes);

const notFound = (what: string) => Object.assign(new Error(`${what} not found`), { status: 404 });

function createFakeGitHub(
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

// ---- The test -------------------------------------------------------------------------------

const FAKE_TOKEN = 'fake-marker-not-a-real-value';
const replay = (o: BuildProvidersOptions) => replayDeps(o.root);
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });

let built: { dir: string; cleanup: () => void };
let tmp: string;
let work: string;
beforeEach(async () => {
  built = buildHauntedRepo();
  tmp = await mkdtemp(join(tmpdir(), 'necro-pr-e2e-'));
  work = join(tmp, 'repo');
  await cp(built.dir, work, { recursive: true });
});
afterEach(async () => {
  built.cleanup();
  await rm(tmp, { recursive: true, force: true });
});

async function baseState(dir: string) {
  const files: Array<{ path: string; mode: string; bytes: Uint8Array }> = [];
  for (const line of git(dir, 'ls-files', '-s').trim().split('\n')) {
    const [mode, , rest] = line.split(' ');
    const path = (rest ?? '').split('\t')[1];
    if (mode && path) files.push({ path, mode, bytes: await readFile(join(dir, path)) });
  }
  return files;
}

describe('necro fix --pr against a stateful fake GitHub (replay)', () => {
  it('first run makes the exact write sequence; an unchanged rerun makes no mutating call', async () => {
    const fake = createFakeGitHub(await baseState(work));
    const treeBefore = new Set(fake.trees.keys());
    const out: string[] = [];
    const err: string[] = [];
    const io = { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) };
    const deps = {
      env: { [TOKEN_ENV_VAR]: FAKE_TOKEN },
      buildProviders: replay,
      githubClient: () => fake.client,
      gitInfo: async () => ({ originUrl: 'git@github.com:o/r.git', prefix: '' }),
      now: () => new Date('2026-12-01T00:00:00Z'),
    };

    // ---- Run 1 ----
    const code1 = await run(['fix', work, '--cache', 'replay', '--pr'], io, deps);
    expect(code1, err.join('')).toBe(ExitCode.Ok);

    const changed = git(work, 'diff', '--name-only').trim().split('\n').filter(Boolean);
    expect(changed.length).toBeGreaterThan(0);

    const expectedSequence = [
      'repos.get', // resolve repo + default branch
      'repos.get', // token scope check
      'git.getRef', // base branch SHA
      'pulls.list', // open PR on the computed branch
      'pulls.list', // open PR from the same edit set on another day
      'git.getCommit', // base tree SHA
      'git.getTree', // modes from the base tree
      ...changed.map(() => 'git.createBlob'), // one blob per changed file
      'git.createTree',
      'git.createCommit',
      'git.createRef',
      'pulls.create',
    ];
    expect(fake.calls).toEqual(expectedSequence);
    expect(fake.mutating()).toEqual([
      ...changed.map(() => 'git.createBlob'),
      'git.createTree',
      'git.createCommit',
      'git.createRef',
      'pulls.create',
    ]);

    // State: exactly one new commit on one new branch and one PR, built on the base commit.
    expect(fake.newCommits()).toBe(1);
    expect(fake.pulls).toHaveLength(1);
    const newTrees = [...fake.trees.keys()].filter((k) => !treeBefore.has(k));
    expect(newTrees).toHaveLength(1);
    const branches = [...fake.refs.keys()].filter((r) => r !== 'heads/main');
    expect(branches).toHaveLength(1);
    expect(branches[0]).toMatch(/^heads\/necro\/fix-2026-12-01-[0-9a-f]+$/);
    const head = fake.commits.get(fake.refs.get(branches[0]!)!)!;
    expect(head.parents).toEqual([fake.baseCommit]);
    expect(fake.pulls[0]?.head.ref).toBe(branches[0]!.replace(/^heads\//, ''));

    // The new tree holds the post-fix bytes of every changed file and nothing else changed.
    const pushed = new Map(fake.trees.get(head.tree)!.map((e) => [e.path, e.sha]));
    const baseTree = new Map(
      fake.trees.get(fake.commits.get(fake.baseCommit)!.tree)!.map((e) => [e.path, e.sha]),
    );
    for (const path of changed) {
      expect(pushed.get(path)).toBe(blobSha(await readFile(join(work, path))));
      expect(pushed.get(path)).not.toBe(baseTree.get(path));
    }
    for (const [path, sha] of baseTree) {
      if (!changed.includes(path)) expect(pushed.get(path)).toBe(sha);
    }
    expect(out.join('')).toContain('https://github.com/o/r/pull/1');
    expect(`${out.join('')}${err.join('')}`).not.toContain(FAKE_TOKEN);

    // ---- Run 2: tree back at the base state, same edit set ----
    git(work, 'checkout', '--', '.');
    expect(git(work, 'status', '--porcelain')).toBe('');
    fake.calls.length = 0;
    out.length = 0;
    err.length = 0;

    const code2 = await run(['fix', work, '--cache', 'replay', '--pr'], io, deps);
    expect(code2, err.join('')).toBe(ExitCode.Ok);
    expect(fake.mutating()).toEqual([]);
    expect(fake.calls).toEqual([
      'repos.get',
      'repos.get',
      'git.getRef', // base
      'pulls.list', // finds the open PR on the computed branch
      'git.getRef', // branch head
      'git.getCommit',
      'git.getTree',
    ]);
    expect(fake.newCommits()).toBe(1);
    expect(fake.pulls).toHaveLength(1);
    expect(out.join('')).toContain('https://github.com/o/r/pull/1');
  });
});
