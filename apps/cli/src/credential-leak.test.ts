/**
 * No credential in any output path (necro-cli task 6.2, requirement 6.3).
 *
 * Sentinel values are set for the three credential variables, and every command that can
 * print or write something runs with and without `--verbose` and with the report on stdout
 * and in files. Providers and a fake GitHub throw errors that echo the sentinels (with
 * `Error.cause` chains), and one run has a failing report write. Everything observable is
 * collected: stdout, stderr, report files, the patch, and the PR body sent to GitHub. No
 * sentinel may appear anywhere.
 *
 * The sentinels are assembled at run time so no token-shaped literal sits in the source.
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpClient } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  replayDeps,
} from '../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from './exit.js';
import type { GitHubClient } from './github/client.js';
import { run } from './program.js';
import type { BuildProvidersOptions, Providers } from './providers.js';

const part = (...p: string[]): string => p.join('');
const SENTINELS = {
  NEBIUS_API_KEY: part('nb', 'x', '-sentinel-', 'A1b2C3d4E5'),
  TAVILY_API_KEY: part('tv', 'x', '-sentinel-', 'F6g7H8i9J0'),
  GITHUB_TOKEN: part('gh', 'x', '-sentinel-', 'K1l2M3n4O5'),
};
const ENV = { ...SENTINELS };
const ALL = Object.values(SENTINELS);
const echo = ALL.join(' ');

/** An error whose message and cause chain carry every credential. */
const leaky = (what: string): Error =>
  new Error(`${what} failed with ${echo}`, { cause: new Error(`inner ${echo}`) });

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });

let built: { dir: string; cleanup: () => void };
let tmp: string;
let n = 0;
beforeEach(async () => {
  built = buildHauntedRepo();
  tmp = await mkdtemp(join(tmpdir(), 'necro-leak-'));
});
afterEach(async () => {
  built.cleanup();
  await rm(tmp, { recursive: true, force: true });
});

/** Replay providers, except one link whose probe throws an error carrying the credentials. */
const replayWithLeakyLink = (o: BuildProvidersOptions): Providers => {
  const inner = replayDeps(o.root);
  const http: HttpClient = {
    get: (...args: Parameters<HttpClient['get']>) =>
      JSON.stringify(args[0]).includes('leak.invalid')
        ? Promise.reject(leaky('probe'))
        : inner.deps.http.get(...args),
  };
  return { deps: { ...inner.deps, http }, cache: inner.cache };
};

const throwingProviders = (o: BuildProvidersOptions): Providers => ({
  deps: {
    fs: replayDeps(o.root).deps.fs,
    http: { get: () => Promise.reject(leaky('http')) },
    archive: {
      nearest: () => Promise.reject(leaky('archive')),
      fetchSnapshot: () => Promise.reject(leaky('archive')),
    },
  },
  cache: undefined as never,
});

const buildThrows = (): Providers => {
  throw leaky('provider construction');
};

interface Github {
  readonly client: GitHubClient;
  readonly bodies: string[];
}

/** A GitHub whose every failure echoes the token. */
function failingGithub(failAt: 'repos.get' | 'git.getRef' | 'git.createBlob'): Github {
  const ok = <T>(value: T) => Promise.resolve(value);
  const fail = (name: string) => Promise.reject(leaky(`${name} (token ${SENTINELS.GITHUB_TOKEN})`));
  const client = {
    repos: {
      get: () =>
        failAt === 'repos.get'
          ? fail('repos.get')
          : ok({
              headers: { 'x-oauth-scopes': 'repo' },
              data: { default_branch: 'main', private: true, permissions: { push: true } },
            }),
    },
    git: {
      getRef: () =>
        failAt === 'git.getRef' ? fail('git.getRef') : ok({ data: { object: { sha: 'c0' } } }),
      getCommit: () => ok({ data: { tree: { sha: 't0' } } }),
      getTree: () => ok({ data: { truncated: false, tree: treeEntries } }),
      createBlob: () => fail('git.createBlob'),
    },
    pulls: { list: () => ok({ data: [] }) },
  } as unknown as GitHubClient;
  return { client, bodies: [] };
}
let treeEntries: Array<{ path: string; mode: string; type: 'blob'; sha: string }> = [];

/** A GitHub that accepts everything and records the PR body. */
function recordingGithub(): Github {
  const bodies: string[] = [];
  let blob = 0;
  const ok = <T>(value: T) => Promise.resolve(value);
  const client = {
    repos: {
      get: () =>
        ok({
          headers: { 'x-oauth-scopes': 'repo' },
          data: { default_branch: 'main', private: true, permissions: { push: true } },
        }),
    },
    git: {
      getRef: () => ok({ data: { object: { sha: 'c0' } } }),
      getCommit: () => ok({ data: { tree: { sha: 't0' } } }),
      getTree: () => ok({ data: { truncated: false, tree: treeEntries } }),
      createBlob: () => ok({ data: { sha: `b${++blob}` } }),
      createTree: () => ok({ data: { sha: 't1' } }),
      createCommit: () => ok({ data: { sha: 'c1' } }),
      createRef: () => ok({ data: {} }),
    },
    pulls: {
      list: () => ok({ data: [] }),
      create: (p: { body?: string }) => {
        bodies.push(p.body ?? '');
        return ok({ data: { html_url: 'https://github.com/o/r/pull/1', number: 1 } });
      },
    },
  } as unknown as GitHubClient;
  return { client, bodies };
}

interface Outcome {
  readonly code: number;
  readonly seen: string;
  readonly files: Record<string, string>;
}

interface Case {
  readonly name: string;
  readonly command: 'scan' | 'fix';
  readonly extra?: readonly string[];
  readonly providers?: (o: BuildProvidersOptions) => Providers;
  readonly github?: () => Github;
  /** Makes the report write fail with an error carrying the credentials. */
  readonly failWrite?: boolean;
  /** Use a tiny repo with one dead link instead of the haunted repo. */
  readonly tiny?: boolean;
}

async function runCase(c: Case, verbose: boolean, jsonStdout: boolean): Promise<Outcome> {
  const work = join(tmp, `repo-${++n}`);
  if (c.tiny) {
    await cp(built.dir, work, { recursive: true });
    for (const f of await readdir(work))
      if (f !== '.git') await rm(join(work, f), { recursive: true, force: true });
    await writeFile(join(work, 'README.md'), '[x](https://dead.example.com/a)\n');
  } else {
    await cp(built.dir, work, { recursive: true });
    await writeFile(join(work, 'leak.md'), '[l](http://leak.invalid/x)\n');
  }
  const out = join(tmp, `out-${n}`);
  const patch = join(out, 'fix.patch');
  treeEntries = [];
  if (!c.tiny) {
    for (const line of git(work, 'ls-files', '-s').trim().split('\n')) {
      const [mode, sha, rest] = line.split(' ');
      const path = (rest ?? '').split('\t')[1];
      if (mode && sha && path) treeEntries.push({ path, mode, type: 'blob', sha });
    }
  }

  const args = [
    c.command,
    work,
    '--cache',
    'replay',
    ...(jsonStdout
      ? ['--json', '-', '--markdown', join(out, 'r.md')]
      : ['--json', join(out, 'r.json'), '--markdown', join(out, 'r.md')]),
    ...(verbose ? ['--verbose'] : []),
    ...(c.extra ?? []).map((a) => (a === 'PATCH' ? patch : a)),
  ];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const github = c.github?.();
  const writes: Record<string, string> = {};
  const code = await run(
    args,
    { stdout: (t) => stdout.push(t), stderr: (t) => stderr.push(t) },
    {
      env: ENV,
      buildProviders: c.providers ?? replayWithLeakyLink,
      ...(github ? { githubClient: () => github.client } : {}),
      gitInfo: () => Promise.resolve({ originUrl: 'git@github.com:o/r.git', prefix: '' }),
      now: () => new Date('2026-12-01T00:00:00Z'),
      ...(c.failWrite
        ? {
            writeFile: (path: string) => {
              writes[path] = 'attempted';
              return Promise.reject(leaky(`write ${path}`));
            },
          }
        : {}),
    },
  );

  const files: Record<string, string> = {};
  const collect = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== '.git') await collect(p);
      } else files[p] = (await readFile(p)).toString('utf8');
    }
  };
  await collect(out);
  await collect(work);
  if (github) github.bodies.forEach((b, i) => (files[`pr-body-${i}`] = b));
  return { code, seen: `${stdout.join('')}\n${stderr.join('')}`, files };
}

const cases: Case[] = [
  { name: 'scan (leaky probe)', command: 'scan' },
  {
    name: 'scan (every provider throws)',
    command: 'scan',
    providers: throwingProviders,
    tiny: true,
  },
  {
    name: 'scan (provider construction throws, exit 3)',
    command: 'scan',
    providers: buildThrows,
    tiny: true,
  },
  { name: 'fix', command: 'fix' },
  { name: 'fix --dry-run', command: 'fix', extra: ['--dry-run'] },
  { name: 'fix --patch', command: 'fix', extra: ['--patch', 'PATCH'] },
  { name: 'fix --print-pr-body', command: 'fix', extra: ['--print-pr-body'] },
  {
    name: 'fix (provider construction throws)',
    command: 'fix',
    providers: buildThrows,
    tiny: true,
  },
  { name: 'fix (report write fails)', command: 'fix', failWrite: true },
  { name: 'scan (report write fails)', command: 'scan', failWrite: true },
  {
    name: 'fix --pr (repos.get fails)',
    command: 'fix',
    extra: ['--pr'],
    github: () => failingGithub('repos.get'),
  },
  {
    name: 'fix --pr (getRef fails)',
    command: 'fix',
    extra: ['--pr'],
    github: () => failingGithub('git.getRef'),
  },
  {
    name: 'fix --pr (createBlob fails)',
    command: 'fix',
    extra: ['--pr'],
    github: () => failingGithub('git.createBlob'),
  },
  {
    name: 'fix --pr (succeeds, body recorded)',
    command: 'fix',
    extra: ['--pr'],
    github: recordingGithub,
  },
];

describe('no credential in any output path (6.3)', () => {
  for (const c of cases) {
    for (const verbose of [false, true]) {
      for (const jsonStdout of [false, true]) {
        const label = `${c.name} ${verbose ? 'with' : 'without'} --verbose, report ${jsonStdout ? 'on stdout' : 'in files'}`;
        it(label, async () => {
          const o = await runCase(c, verbose, jsonStdout);
          const haystacks: Array<[string, string]> = [
            ['stdout+stderr', o.seen],
            ...Object.entries(o.files),
          ];
          for (const [where, text] of haystacks) {
            for (const [name, value] of Object.entries(SENTINELS)) {
              expect(text.includes(value), `${name} leaked into ${where}`).toBe(false);
              expect(
                text.includes(encodeURIComponent(value)),
                `${name} (encoded) in ${where}`,
              ).toBe(false);
            }
          }
        });
      }
    }
  }

  it('is not vacuous: the leaky error reaches the report, redacted', async () => {
    const o = await runCase(
      { name: 'x', command: 'scan', providers: throwingProviders, tiny: true },
      false,
      false,
    );
    const json = Object.entries(o.files).find(([p]) => p.endsWith('r.json'))?.[1] ?? '';
    expect(json).toContain('[redacted]');
    expect(json).toContain('failed with');
  });

  it('is not vacuous: an internal error prints its message redacted, and a stack only under --verbose', async () => {
    const c: Case = { name: 'x', command: 'scan', providers: buildThrows, tiny: true };
    const quiet = await runCase(c, false, false);
    const loud = await runCase(c, true, false);
    expect(quiet.code).toBe(ExitCode.InternalError);
    expect(loud.code).toBe(ExitCode.InternalError);
    expect(quiet.seen).toContain('internal error: provider construction failed with [redacted]');
    expect(quiet.seen).not.toMatch(/\n\s+at /);
    expect(loud.seen).toMatch(/\n\s+at /);
    expect(loud.seen).toContain('caused by');
  });

  it('is not vacuous: --verbose prints stage timings and cache counts on stderr', async () => {
    const o = await runCase({ name: 'x', command: 'scan' }, true, true);
    expect(o.seen).toMatch(/verbose: stage exhume \d+ms/);
    expect(o.seen).toMatch(/verbose: cache hits=\d+ misses=\d+/);
  });

  it('is not vacuous: the PR body is captured and the run succeeds', async () => {
    const gh = recordingGithub();
    const o = await runCase(
      { name: 'x', command: 'fix', extra: ['--pr'], github: () => gh },
      false,
      false,
    );
    expect(o.code).toBe(ExitCode.Ok);
    expect(o.files['pr-body-0']).toContain('leak.invalid');
  });
});
