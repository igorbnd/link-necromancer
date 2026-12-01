/**
 * Command-level tests for `necro fix` (task 3.5), driven through `run()` against a copy of the
 * haunted repo. Providers replay `fixtures/cache` through core's replay harness (the CLI's own
 * provider builder is bypassed because it needs live credentials to construct the model client),
 * so no network is reachable.
 */
import { execFileSync } from 'node:child_process';
import { appendFile, cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editFor } from '@necro/core';
import type { RunReport } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  replayDeps,
} from '../../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';
import type { GitHubClient } from '../github/client.js';
import { TOKEN_ENV_VAR } from '../github/token.js';

/** A marker the tests assert never reaches any output. Not a credential. */
const FAKE_TOKEN = 'fake-marker-not-a-real-value';

const replay = (o: BuildProvidersOptions) => replayDeps(o.root);

/** Every tracked-or-untracked file under dir (excluding .git), as path -> bytes. */
async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = join(rel, e.name);
      if (e.isDirectory()) await walk(p);
      else out.set(p, (await readFile(join(dir, p))).toString('base64'));
    }
  };
  await walk('');
  return out;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });

let built: { dir: string; cleanup: () => void };
let work: string;
let tmp: string;
beforeEach(async () => {
  built = buildHauntedRepo();
  tmp = await mkdtemp(join(tmpdir(), 'necro-fix-'));
  work = join(tmp, 'repo');
  await cp(built.dir, work, { recursive: true });
});
afterEach(async () => {
  built.cleanup();
  await rm(tmp, { recursive: true, force: true });
});

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
  };
}

const common = (onReport?: (r: RunReport) => void) => ({
  env: {},
  buildProviders: replay,
  ...(onReport ? { onReport } : {}),
});

describe('necro fix on the haunted repo (replay)', () => {
  it('first run applies edits; the second run changes zero bytes and reports no fixes', async () => {
    const before = await snapshot(work);

    const first = capture();
    let report1: RunReport | undefined;
    const code1 = await run(['fix', work, '--cache', 'replay'], first.io, {
      ...common((r) => (report1 = r)),
    });
    expect(code1).toBe(ExitCode.Ok);
    expect(report1?.results.some((r) => r.verdict === 'RESURRECTED')).toBe(true);
    const afterFirst = await snapshot(work);
    expect(afterFirst).not.toEqual(before);
    expect(first.out.join('')).toMatch(/Applied [1-9]\d* fix/);

    // Commit so the second run sees a clean tree and the guard has nothing to say.
    git(work, 'add', '-A');
    git(work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'necro fix');

    const second = capture();
    const code2 = await run(['fix', work, '--cache', 'replay'], second.io, common());
    expect(code2).toBe(ExitCode.Ok);
    expect(second.out.join('')).toContain('Applied 0 fixes to 0 files.');
    expect(await snapshot(work)).toEqual(afterFirst);
    expect(git(work, 'status', '--porcelain')).toBe('');
  });

  it('necro scan output carries the evidence quotes and new URLs of every real fix', async () => {
    const c = capture();
    let report: RunReport | undefined;
    const code = await run(
      ['scan', work, '--cache', 'replay', '--no-color'],
      c.io,
      common((r) => (report = r)),
    );
    expect(code).toBe(ExitCode.Ok);
    const fixes = (report?.results ?? []).filter((r) => editFor(r) !== undefined);
    expect(fixes.length).toBeGreaterThan(0);
    const text = c.out.join('');
    const flat = (q: string): string => q.replace(/\s+/g, ' ').trim();
    for (const r of fixes) {
      expect(text).toContain(editFor(r)?.replacement);
      const ev = r.best?.evidence;
      if (ev && ev.oldQuote.trim() !== '') expect(text).toContain(`"${flat(ev.oldQuote)}"`);
      if (ev && ev.newQuote.trim() !== '') expect(text).toContain(`"${flat(ev.newQuote)}"`);
    }
    expect(text).toContain(`Evidence (${fixes.length})`);
    expect(text).toContain('Old page quote:');
  });
  it('--dry-run with real edits prints a diff and leaves every byte identical', async () => {
    const before = await snapshot(work);
    const c = capture();
    const code = await run(['fix', work, '--cache', 'replay', '--dry-run'], c.io, common());
    expect(code).toBe(ExitCode.Ok);
    const text = c.out.join('');
    expect(text).toMatch(/^[-+]{3} /m);
    expect(text).toMatch(/Dry run: [1-9]\d* fix/);
    expect(await snapshot(work)).toEqual(before);
    expect(git(work, 'status', '--porcelain')).toBe('');
  });

  it('refuses with exit 2 when an edited file is dirty, writes nothing, and --allow-dirty overrides', async () => {
    // Find which file would be edited, via a dry run.
    const probe = capture();
    await run(['fix', work, '--cache', 'replay', '--dry-run'], probe.io, common());
    const target = /^\+\+\+ b\/(.+)$/m.exec(probe.out.join(''))?.[1];
    expect(target).toBeDefined();
    // Dirty it without touching any URL (append a trailing line).
    await appendFile(join(work, target!), '\n<!-- local edit -->\n');
    const before = await snapshot(work);

    const c = capture();
    const code = await run(['fix', work, '--cache', 'replay'], c.io, common());
    expect(code).toBe(ExitCode.ConfigError);
    const err = c.err.join('');
    expect(err).toContain(target!);
    expect(err).toContain('--allow-dirty');
    expect(await snapshot(work)).toEqual(before);

    const forced = capture();
    const code2 = await run(
      ['fix', work, '--cache', 'replay', '--allow-dirty'],
      forced.io,
      common(),
    );
    expect(code2).toBe(ExitCode.Ok);
    expect(await snapshot(work)).not.toEqual(before);
  });

  it('--print-pr-body prints the real template after a local fix, and only then', async () => {
    const plain = capture();
    const probeCopy = join(tmp, 'plain');
    await cp(built.dir, probeCopy, { recursive: true });
    await run(['fix', probeCopy, '--cache', 'replay'], plain.io, common());
    expect(plain.out.join('')).not.toContain('### Applied fixes');

    const c = capture();
    const code = await run(['fix', work, '--cache', 'replay', '--print-pr-body'], c.io, common());
    expect(code).toBe(ExitCode.Ok);
    const text = c.out.join('');
    expect(text).toContain('### Applied fixes');
    expect(text).toContain('<details><summary>Evidence:');
    expect(text).toContain('Run timestamp: ');
  });

  /* eslint-disable @typescript-eslint/require-await -- fake async client */
  describe('--pr', () => {
    /** Fake GitHub whose base tree is the real `git ls-files -s` of the working copy. */
    function fakeGitHub(opts: { failBlob?: boolean; htmlUrl?: string } = {}) {
      const names: string[] = [];
      const blobs: string[] = [];
      let prArgs: Record<string, unknown> | undefined;
      const client = {
        repos: {
          get: async () => {
            names.push('repos.get');
            return {
              headers: { 'x-oauth-scopes': 'repo' },
              data: { default_branch: 'main', private: true },
            };
          },
        },
        git: {
          getRef: async () => ({ data: { object: { sha: 'c0' } } }),
          getCommit: async () => ({ data: { tree: { sha: 't0' } } }),
          getTree: async () => ({
            data: {
              truncated: false,
              tree: git(work, 'ls-files', '-s')
                .trim()
                .split('\n')
                .map((l) => {
                  const [mode, , rest] = l.split(' ');
                  return { mode, type: 'blob', path: (rest ?? '').split('\t')[1] };
                }),
            },
          }),
          createBlob: async (a: { content: string }) => {
            names.push('createBlob');
            if (opts.failBlob) throw Object.assign(new Error('x'), { status: 500 });
            blobs.push(a.content);
            return { data: { sha: `b${blobs.length}` } };
          },
          createTree: async () => ({ data: { sha: 't1' } }),
          createCommit: async () => {
            names.push('createCommit');
            return { data: { sha: 'c1' } };
          },
          createRef: async () => {
            names.push('createRef');
            return { data: {} };
          },
        },
        pulls: {
          list: async () => ({ data: [] }),
          create: async (a: Record<string, unknown>) => {
            names.push('pulls.create');
            prArgs = a;
            return {
              data: { html_url: opts.htmlUrl ?? 'https://github.com/o/r/pull/9', number: 9 },
            };
          },
        },
      } as unknown as GitHubClient;
      return { client, names, blobs, prArgs: () => prArgs };
    }
    const prDeps = (client: GitHubClient) => ({
      ...common(),
      env: { [TOKEN_ENV_VAR]: FAKE_TOKEN },
      githubClient: () => client,
      gitInfo: async () => ({ originUrl: 'git@github.com:o/r.git', prefix: '' }),
      now: () => new Date('2026-12-01T00:00:00Z'),
    });

    it('opens one PR with the post-fix bytes, then also applies the fixes locally', async () => {
      const fake = fakeGitHub();
      const before = await snapshot(work);
      const c = capture();
      const code = await run(
        ['fix', work, '--cache', 'replay', '--pr', '--pr-title', 'Raise the dead'],
        c.io,
        prDeps(fake.client),
      );
      expect(code).toBe(ExitCode.Ok);
      expect(c.out.join('')).toContain('Opened pull request #9: https://github.com/o/r/pull/9');
      expect(fake.names.filter((n) => n === 'createCommit')).toHaveLength(1);
      expect(fake.names.filter((n) => n === 'pulls.create')).toHaveLength(1);
      expect(fake.prArgs()).toMatchObject({
        title: 'Raise the dead',
        base: 'main',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        head: expect.stringMatching(/^necro\/fix-2026-12-01-[0-9a-f]{10}$/),
      });
      // Every uploaded blob is exactly a file now on disk.
      const after = await snapshot(work);
      expect(after).not.toEqual(before);
      const onDisk = new Set(after.values());
      expect(fake.blobs.length).toBeGreaterThan(0);
      for (const b of fake.blobs) expect(onDisk.has(b)).toBe(true);
      expect(JSON.stringify([c.out, c.err])).not.toContain(FAKE_TOKEN);
    });

    it('--dry-run with --pr makes no GitHub call and writes nothing', async () => {
      const fake = fakeGitHub();
      const before = await snapshot(work);
      const c = capture();
      const code = await run(
        ['fix', work, '--cache', 'replay', '--pr', '--dry-run'],
        c.io,
        prDeps(fake.client),
      );
      expect(code).toBe(ExitCode.Ok);
      expect(fake.names).toEqual([]);
      expect(await snapshot(work)).toEqual(before);
    });

    it('a failed PR exits 3 and leaves the working tree untouched', async () => {
      const fake = fakeGitHub({ failBlob: true });
      const before = await snapshot(work);
      const c = capture();
      const code = await run(['fix', work, '--cache', 'replay', '--pr'], c.io, prDeps(fake.client));
      expect(code).toBe(ExitCode.InternalError);
      expect(c.err.join('')).toContain('(blob)');
      expect(await snapshot(work)).toEqual(before);
    });

    it('--pr with zero applicable fixes makes no GitHub call, no branch, no PR, and lists what needs a human', async () => {
      // First run fixes the tree; after a commit the rescan finds nothing to apply.
      await run(['fix', work, '--cache', 'replay'], capture().io, common());
      git(work, 'add', '-A');
      git(work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'necro fix');
      const fake = fakeGitHub();
      const before = await snapshot(work);
      const c = capture();
      const code = await run(['fix', work, '--cache', 'replay', '--pr'], c.io, prDeps(fake.client));
      expect(code).toBe(ExitCode.Ok);
      expect(fake.names).toEqual([]); // no repos.get, blob, commit, ref or PR call
      const text = c.out.join('');
      expect(text).toContain('no branch or pull request was created');
      expect(text).toContain('### Needs a human');
      expect(text).toMatch(/\| (DRIFTED|PARKED|SOFT_404|UNRESOLVED) \|/);
      expect(await snapshot(work)).toEqual(before);
    });
    it('--pr with zero fixes still honours --fail-on', async () => {
      await run(['fix', work, '--cache', 'replay'], capture().io, common());
      git(work, 'add', '-A');
      git(work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'necro fix');
      const fake = fakeGitHub();
      const code = await run(
        [
          'fix',
          work,
          '--cache',
          'replay',
          '--pr',
          '--fail-on',
          'UNRESOLVED',
          'DRIFTED',
          'PARKED',
          'SOFT_404',
        ],
        capture().io,
        prDeps(fake.client),
      );
      expect(code).toBe(ExitCode.FailOnMatched);
      expect(fake.names).toEqual([]);
    });
    it('prints the PR URL on its own line on stderr, keeping stdout pure JSON, with --json -', async () => {
      const fake = fakeGitHub();
      const c = capture();
      const code = await run(
        ['fix', work, '--cache', 'replay', '--pr', '--json', '-'],
        c.io,
        prDeps(fake.client),
      );
      expect(code).toBe(ExitCode.Ok);
      const stdout = c.out.join('');
      expect(() => JSON.parse(stdout) as unknown).not.toThrow();
      expect(stdout).not.toContain('github.com/o/r/pull/9');
      expect(c.err.join('').split('\n')).toContain(
        'Opened pull request #9: https://github.com/o/r/pull/9',
      );
    });

    it('with --markdown - the PR URL also stays off stdout', async () => {
      const c = capture();
      await run(
        ['fix', work, '--cache', 'replay', '--pr', '--markdown', '-'],
        c.io,
        prDeps(fakeGitHub().client),
      );
      expect(c.out.join('')).not.toContain('Opened pull request');
      expect(c.err.join('')).toContain('Opened pull request #9: https://github.com/o/r/pull/9\n');
    });

    it('prints the number and a note, not the URL, when the API URL is not a plain github.com URL', async () => {
      const c = capture();
      const code = await run(
        ['fix', work, '--cache', 'replay', '--pr'],
        c.io,
        prDeps(fakeGitHub({ htmlUrl: `https://${FAKE_TOKEN}@github.com/o/r/pull/9` }).client),
      );
      expect(code).toBe(ExitCode.Ok);
      const text = c.out.join('');
      const line = text.split('\n').find((l) => l.startsWith('Opened pull request'));
      expect(line).toMatch(/^Opened pull request #9 \(/);
      expect(line).not.toContain('https://');
      expect(text).not.toContain('/o/r/pull/9');
      expect(JSON.stringify([c.out, c.err])).not.toContain(FAKE_TOKEN);
    });

    it('--pr with --patch is refused before any scan', async () => {
      const c = capture();
      const code = await run(
        ['fix', work, '--pr', '--patch', 'x.patch'],
        c.io,
        prDeps(fakeGitHub().client),
      );
      expect(code).toBe(ExitCode.ConfigError);
    });
  });
});
