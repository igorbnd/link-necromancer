/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import type { FileSystem } from '../providers/types.js';
import { discoverFiles, globToRegExp } from './discover.js';

const files = [
  'README.md',
  'docs/a.md',
  'docs/deep/b.MDX',
  'docs/c.markdown',
  'docs/page.html',
  'src/index.ts',
  'notes/todo.txt',
  'vendor/lib/readme.md',
];
const fs = (seen?: { respectGitignore?: boolean }): FileSystem => ({
  async list(o) {
    if (seen) seen.respectGitignore = o.respectGitignore;
    return files;
  },
  read: async () => new Uint8Array(),
});
const base = { include: [], exclude: [], respectGitignore: true };

describe('globToRegExp', () => {
  it.each([
    ['docs/**', 'docs/a/b.md', true],
    ['docs/*.md', 'docs/a.md', true],
    ['docs/*.md', 'docs/deep/a.md', false],
    ['**/*.txt', 'notes/todo.txt', true],
    ['**/*.txt', 'todo.txt', true],
    ['vendor', 'vendor', true],
    ['*.md', 'docs/a.md', true],
    ['a?.md', 'ab.md', true],
    ['a?.md', 'a/.md', false],
    ['a.b', 'axb', false],
  ])('%s vs %s', (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });
});

describe('discoverFiles', () => {
  it('keeps Markdown extensions, case-insensitively, sorted', async () => {
    expect(await discoverFiles(fs(), base)).toEqual([
      'README.md',
      'docs/a.md',
      'docs/c.markdown',
      'docs/deep/b.MDX',
      'vendor/lib/readme.md',
    ]);
  });
  it('adds files matched by include globs', async () => {
    expect(await discoverFiles(fs(), { ...base, include: ['**/*.txt'] })).toContain(
      'notes/todo.txt',
    );
  });
  it('removes files matched by exclude globs', async () => {
    const got = await discoverFiles(fs(), { ...base, exclude: ['vendor/**'] });
    expect(got).not.toContain('vendor/lib/readme.md');
  });
  it('passes respectGitignore to the host', async () => {
    const seen: { respectGitignore?: boolean } = {};
    await discoverFiles(fs(seen), { ...base, respectGitignore: false });
    expect(seen.respectGitignore).toBe(false);
  });
  it('restricts to a changed-file set', async () => {
    expect(await discoverFiles(fs(), base, new Set(['docs/a.md', 'src/index.ts']))).toEqual([
      'docs/a.md',
    ]);
  });
});
