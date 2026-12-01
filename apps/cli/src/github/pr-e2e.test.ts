/**
 * End-to-end `necro fix --pr` against a stateful in-memory GitHub (necro-cli task 4.11,
 * requirements 4.4 and 4.7).
 *
 * The fake keeps real refs, blobs, trees, commits and pull requests, and logs every call. Two
 * runs drive `run(['fix', ..., '--pr'])` on copies of the haunted repo from the replay cache:
 * the first must make the exact ordered call sequence (one tree, one commit, one ref, one PR);
 * the second, from the same base state with the same edit set, must make no mutating call.
 *

 * The fake lives in `fake-github.test-util.ts` (shared with the 6.5 acceptance test). Drift guard: every fake method takes the parameter type of the matching `@octokit/rest` method
 * and returns a `Pick` of its response `data`, and the fake is typed as the production
 * `GitHubClient`. The `Octokit` class is also checked to be assignable to `GitHubClient`. A signature
 * change in Octokit or in the writer's client interface fails `pnpm typecheck`.
 */
/* eslint-disable @typescript-eslint/require-await -- fake async git info */
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  replayDeps,
} from '../../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';
import { baseState, blobSha, createFakeGitHub, git } from './fake-github.test-util.js';
import { TOKEN_ENV_VAR } from './token.js';

const FAKE_TOKEN = 'fake-marker-not-a-real-value';
const replay = (o: BuildProvidersOptions) => replayDeps(o.root);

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
