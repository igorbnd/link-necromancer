import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Edit } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../program.js';
import { nodeTreeIo, planTree } from './apply.js';
import { renderUnifiedDiff, unifiedDiff } from './diff.js';

const enc = (s: string) => new TextEncoder().encode(s);
const url = 'https://old.example.com/x';
const next = 'https://new.example.com/x';

describe('unifiedDiff', () => {
  it('touches only the edited line, keeps CRLF, and marks a missing final newline', () => {
    const before = `a\r\nb\r\nc\r\n[l](${url})\r\nd\r\ne\r\nf\r\ng`;
    const after = before.replace(url, next);
    expect(unifiedDiff({ file: 'a.md', before: enc(before), after: enc(after) })).toBe(
      `--- a/a.md\n+++ b/a.md\n@@ -1,7 +1,7 @@\n a\r\n b\r\n c\r\n-[l](${url})\r\n+[l](${next})\r\n d\r\n e\r\n f\r\n`,
    );
    const tail = unifiedDiff({ file: 'a.md', before: enc(url), after: enc(next) });
    expect(tail).toContain(`-${url}\n\\ No newline at end of file\n+${next}\n\\ No newline`);
  });

  it('is empty for identical bytes and splits distant edits into two hunks', () => {
    expect(unifiedDiff({ file: 'a', before: enc('x\n'), after: enc('x\n') })).toBe('');
    const filler = Array.from({ length: 20 }, (_, i) => `l${i}\n`).join('');
    const before = `${url}\n${filler}${url}\n`;
    const d = renderUnifiedDiff([
      { file: 'a.md', before: enc(before), after: enc(before.replaceAll(url, next)) },
    ]);
    expect(d.match(/^@@/gm)).toHaveLength(2);
    expect(d.match(/^[-+](?![-+])/gm)).toHaveLength(4);
  });
});

describe('--dry-run', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'necro-dry-'));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const text = `[a](${url})\r\nkeep  \r\n`;
  const edit: Edit = {
    file: 'a.md',
    byteStart: 4,
    byteEnd: 4 + url.length,
    expected: url,
    replacement: next,
  };

  it('plans a diff from the edit set without writing', async () => {
    await mkdir(join(root, 'sub'));
    await writeFile(join(root, 'a.md'), text);
    const writes: string[] = [];
    const plan = await planTree(
      { root, edits: [edit] },
      { ...nodeTreeIo, writeFile: (p) => (writes.push(p), Promise.resolve()) },
    );
    expect(writes).toEqual([]);
    expect(plan.changes).toHaveLength(1);
    expect(renderUnifiedDiff(plan.changes)).toBe(
      `--- a/a.md\n+++ b/a.md\n@@ -1,2 +1,2 @@\n-[a](${url})\r\n+[a](${next})\r\n keep  \r\n`,
    );
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(text);
  });

  it('leaves the tree byte-identical and needs no dirty-guard', async () => {
    await writeFile(join(root, 'a.md'), text);
    const before = await readdir(root);
    const out: string[] = [];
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
    const code = await run(
      ['fix', root, '--dry-run'],
      { stdout: (t) => out.push(t), stderr: () => undefined },
      {
        env: {},
        buildProviders: failing as never,
        git: { dirtyFiles: () => Promise.reject(new Error('guard must not run')) },
        treeIo: {
          ...nodeTreeIo,
          writeFile: () => Promise.reject(new Error('dry run must not write')),
        },
      } as never,
    );
    expect(code).toBe(0);
    expect(out.join('')).toContain('Dry run: 0 fixes would change 0 files. Nothing was written.');
    expect(await readdir(root)).toEqual(before);
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(text);
  });
});
