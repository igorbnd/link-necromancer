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
import type { RunReport } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  replayDeps,
} from '../../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';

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
});
