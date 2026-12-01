import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Edit } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../program.js';
import { writePatch } from './patch.js';

const url = 'https://old.example.com/x';
const next = 'https://new.example.com/x';
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });

const edit = (file: string, text: string): Edit => {
  const byteStart = Buffer.byteLength(text.slice(0, text.indexOf(url)));
  return { file, byteStart, byteEnd: byteStart + url.length, expected: url, replacement: next };
};

describe('writePatch with real git', () => {
  let root: string;
  let out: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'necro-patch-'));
    out = await mkdtemp(join(tmpdir(), 'necro-patch-out-'));
    execFileSync('git', ['init', '-q'], { cwd: root });
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  });

  const a = `# A\r\n[l](${url})\r\nkeep  \r\n`;
  const b = `x\n${url}\nlast`;

  async function seed() {
    await mkdir(join(root, 'docs'));
    await writeFile(join(root, 'a.md'), a);
    await writeFile(join(root, 'docs', 'b.md'), b);
  }

  it('writes a patch that `git apply --check` accepts, leaving the tree untouched', async () => {
    await seed();
    const target = join(out, 'sub', 'fix.patch');
    const result = await writePatch(
      { root, edits: [edit('a.md', a), edit('docs/b.md', b)], target },
      { cwd: out },
    );
    expect(result.written).toBe(target);
    expect(result.files).toEqual(['a.md', 'docs/b.md']);
    const patch = await readFile(target, 'utf8');
    expect(patch).toContain('--- a/docs/b.md\n+++ b/docs/b.md\n');
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(a);
    expect(await readFile(join(root, 'docs', 'b.md'), 'utf8')).toBe(b);

    const check = git(root, 'apply', '--check', target);
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);

    expect(git(root, 'apply', target).status).toBe(0);
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(a.replace(url, next));
    expect(await readFile(join(root, 'docs', 'b.md'), 'utf8')).toBe(b.replace(url, next));
  });

  it('fails as a whole on a changed tree and applies nothing', async () => {
    await seed();
    const target = join(out, 'fix.patch');
    await writePatch(
      { root, edits: [edit('a.md', a), edit('docs/b.md', b)], target },
      { cwd: out },
    );
    // The second file changed after the patch was made; the first is still fine.
    const changed = b.replace(url, 'https://other.example.com/y');
    await writeFile(join(root, 'docs', 'b.md'), changed);

    expect(git(root, 'apply', '--check', target).status).not.toBe(0);
    expect(git(root, 'apply', target).status).not.toBe(0);
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(a);
    expect(await readFile(join(root, 'docs', 'b.md'), 'utf8')).toBe(changed);
  });

  it('writes no file when there is nothing to change', async () => {
    await seed();
    const target = join(out, 'none.patch');
    const result = await writePatch({ root, edits: [], target }, { cwd: out });
    expect(result.written).toBeUndefined();
    await expect(readFile(target)).rejects.toThrow();
  });

  it('resolves a relative target against cwd', async () => {
    await seed();
    const result = await writePatch(
      { root, edits: [edit('a.md', a)], target: 'rel.patch' },
      { cwd: out },
    );
    expect(result.written).toBe(join(out, 'rel.patch'));
  });
});

describe('necro fix --patch', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'necro-patchcmd-'));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('is accepted, exits 0 and creates no patch file when nothing is fixable', async () => {
    await writeFile(join(root, 'a.md'), `[a](${url})\n`);
    const failing = () => ({
      deps: {
        fs: {
          list: () => Promise.resolve(['a.md']),
          read: () => Promise.resolve(new Uint8Array()),
        },
        http: { get: () => Promise.reject(new Error('offline')) },
        archive: {
          nearest: () => Promise.reject(new Error('offline')),
          fetchSnapshot: () => Promise.reject(new Error('offline')),
        },
      },
      cache: undefined,
      root,
    });
    const text: string[] = [];
    const code = await run(
      ['fix', root, '--patch', join(root, 'p.diff')],
      { stdout: (t) => text.push(t), stderr: () => undefined },
      {
        env: {},
        buildProviders: failing as never,
        git: { dirtyFiles: () => Promise.reject(new Error('guard must not run')) },
      } as never,
    );
    expect(code).toBe(0);
    expect(text.join('')).toContain('No changes to write');
    await expect(readFile(join(root, 'p.diff'))).rejects.toThrow();
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(`[a](${url})\n`);
  });
});
