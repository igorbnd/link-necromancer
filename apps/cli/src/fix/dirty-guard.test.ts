import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeGit, parsePorcelainZ } from '@necro/core/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkDirtyTree, overlapOf, renderDirtyRefusal } from './dirty-guard.js';

describe('overlapOf', () => {
  it('intersects, sorts and de-duplicates', () => {
    expect(overlapOf(['b.md', 'z.md', 'a.md'], ['a.md', 'b.md', 'a.md', 'c.md'])).toEqual([
      'a.md',
      'b.md',
    ]);
  });
  it('treats ./ and backslashes as the same path', () => {
    expect(overlapOf(['docs/a.md'], ['./docs\\a.md'])).toEqual(['./docs\\a.md']);
  });
});

describe('parsePorcelainZ', () => {
  it('reads modified, untracked and both sides of a rename', () => {
    expect(parsePorcelainZ(' M a.md\0?? b.md\0R  new.md\0old.md\0A  c.md\0')).toEqual([
      'a.md',
      'b.md',
      'new.md',
      'old.md',
      'c.md',
    ]);
  });
});

describe('checkDirtyTree (fake git)', () => {
  const git = (dirty: string[] | undefined) => ({ dirtyFiles: () => Promise.resolve(dirty) });
  it('blocks only on an actual overlap', async () => {
    const blocked = await checkDirtyTree({
      git: git(['a.md', 'other.txt']),
      editFiles: ['a.md', 'b.md'],
      allowDirty: false,
    });
    expect(blocked).toEqual({ kind: 'blocked', overlap: ['a.md'] });
    const ok = await checkDirtyTree({
      git: git(['other.txt']),
      editFiles: ['a.md'],
      allowDirty: false,
    });
    expect(ok.kind).toBe('ok');
  });
  it('--allow-dirty bypasses without asking git', async () => {
    let asked = false;
    const r = await checkDirtyTree({
      git: {
        dirtyFiles: () => {
          asked = true;
          return Promise.resolve(['a.md']);
        },
      },
      editFiles: ['a.md'],
      allowDirty: true,
    });
    expect(r.kind).toBe('bypassed');
    expect(asked).toBe(false);
  });
  it('reports no guard when git cannot answer', async () => {
    expect(
      (await checkDirtyTree({ git: git(undefined), editFiles: ['a.md'], allowDirty: false })).kind,
    ).toBe('not-a-repo');
    expect(
      (await checkDirtyTree({ git: undefined, editFiles: ['a.md'], allowDirty: false })).kind,
    ).toBe('not-a-repo');
  });
  it('names every overlapping file in the refusal', () => {
    const text = renderDirtyRefusal(['a.md', 'docs/b.md']);
    expect(text).toContain('  a.md');
    expect(text).toContain('  docs/b.md');
    expect(text).toContain('--allow-dirty');
  });
});

describe('checkDirtyTree (real git)', () => {
  let base: string;
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      stdio: 'ignore',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
    });
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'necro-dirty-'));
  });
  afterEach(() => rm(base, { recursive: true, force: true }));

  it('flags a modified edit target, ignores unrelated changes, and strips the subdir prefix', async () => {
    sh(base, 'init', '-q');
    await mkdir(join(base, 'docs'));
    await writeFile(join(base, 'docs', 'a.md'), 'one\n');
    await writeFile(join(base, 'docs', 'b.md'), 'one\n');
    await writeFile(join(base, 'top.md'), 'one\n');
    sh(base, 'add', '.');
    sh(base, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');

    const root = join(base, 'docs');
    const git = nodeGit(root);
    expect(await git.dirtyFiles()).toEqual([]);

    await writeFile(join(base, 'top.md'), 'changed\n'); // outside the scanned root
    await writeFile(join(root, 'b.md'), 'changed\n');
    await writeFile(join(root, 'new.md'), 'untracked\n');
    expect((await git.dirtyFiles())?.slice().sort()).toEqual(['b.md', 'new.md']);

    expect(await checkDirtyTree({ git, editFiles: ['a.md'], allowDirty: false })).toEqual({
      kind: 'ok',
    });
    expect(await checkDirtyTree({ git, editFiles: ['a.md', 'b.md'], allowDirty: false })).toEqual({
      kind: 'blocked',
      overlap: ['b.md'],
    });
  });

  it('is not-a-repo outside a git working tree', async () => {
    const git = nodeGit(base);
    expect(await git.dirtyFiles()).toBeUndefined();
    expect((await checkDirtyTree({ git, editFiles: ['a.md'], allowDirty: false })).kind).toBe(
      'not-a-repo',
    );
  });
});
