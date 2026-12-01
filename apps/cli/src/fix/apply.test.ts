import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Edit, LinkResult } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../program.js';
import { applyToTree, selectEdits } from './apply.js';

let base: string;
let root: string;
let outside: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'necro-fix-'));
  root = join(base, 'repo');
  outside = join(base, 'outside');
  await mkdir(root);
  await mkdir(outside);
});
afterEach(() => rm(base, { recursive: true, force: true }));

const text = '[a](https://old.example.com/x)\r\nkeep  \r\n';
const url = 'https://old.example.com/x';
const edit = (file: string): Edit => ({
  file,
  byteStart: 4,
  byteEnd: 4 + url.length,
  expected: url,
  replacement: 'https://new.example.com/x',
});

describe('applyToTree', () => {
  it('rewrites only the URL bytes, and a second run changes nothing', async () => {
    await writeFile(join(root, 'a.md'), text);
    const first = await applyToTree({ root, edits: [edit('a.md')] });
    expect(first.changed).toEqual(['a.md']);
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(
      text.replace(url, 'https://new.example.com/x'),
    );
    const second = await applyToTree({ root, edits: [edit('a.md')] });
    expect(second.changed).toEqual([]);
    expect(second.outcomes[0]?.status).toBe('already-applied');
  });

  it('leaves a stale file untouched', async () => {
    await writeFile(join(root, 'a.md'), 'changed since the scan, long enough for the span\n');
    const r = await applyToTree({ root, edits: [edit('a.md')] });
    expect(r.outcomes[0]?.status).toBe('stale');
    expect(r.changed).toEqual([]);
  });

  it('rejects ../ and absolute paths as results, without touching the file', async () => {
    await writeFile(join(outside, 'o.md'), text);
    const r = await applyToTree({
      root,
      edits: [edit('../outside/o.md'), edit(join(outside, 'o.md'))],
    });
    expect(r.outcomes.map((o) => o.status)).toEqual(['outside-root', 'outside-root']);
    expect(await readFile(join(outside, 'o.md'), 'utf8')).toBe(text);
  });

  it('rejects a symlinked file and a symlinked directory that point outside', async () => {
    await writeFile(join(outside, 'o.md'), text);
    await symlink(join(outside, 'o.md'), join(root, 'link.md'));
    await symlink(outside, join(root, 'dir'));
    const r = await applyToTree({ root, edits: [edit('link.md'), edit('dir/o.md')] });
    expect(r.outcomes.map((o) => o.status)).toEqual(['outside-root', 'outside-root']);
    expect(r.changed).toEqual([]);
    expect(await readFile(join(outside, 'o.md'), 'utf8')).toBe(text);
  });

  it('still applies a contained edit alongside a rejected one', async () => {
    await writeFile(join(root, 'a.md'), text);
    const r = await applyToTree({ root, edits: [edit('../x.md'), edit('a.md')] });
    expect(r.changed).toEqual(['a.md']);
  });
});

describe('selectEdits', () => {
  const result = (score: number, verdict: 'RESURRECTED' | 'ARCHIVED'): LinkResult =>
    ({
      link: {
        file: 'a.md',
        byteStart: 4,
        byteEnd: 4 + url.length,
        rawUrl: url,
        docUrl: url,
      },
      verdict,
      action: 'replace',
      condition: { cause: 'HTTP_ERROR', snapshot: { url: 'https://web.archive.org/web/1id_/x' } },
      best: { score, candidate: { url: 'https://new.example.com/x' } },
    }) as unknown as LinkResult;

  it('keeps results at or above the threshold and drops those below', () => {
    expect(selectEdits({ results: [result(0.8, 'RESURRECTED')] }, 0.8)).toHaveLength(1);
    expect(selectEdits({ results: [result(0.79, 'RESURRECTED')] }, 0.8)).toHaveLength(0);
  });
});

describe('necro fix command', () => {
  const failing = (o: { root: string }) => ({
    deps: {
      fs: { list: () => Promise.resolve(['a.md']), read: () => Promise.resolve(new Uint8Array()) },
      http: { get: () => Promise.reject(new Error('offline')) },
      archive: {
        nearest: () => Promise.reject(new Error('offline')),
        fetchSnapshot: () => Promise.reject(new Error('offline')),
      },
    },
    cache: undefined,
    root: o.root,
  });
  const io = { stdout: () => undefined, stderr: () => undefined };

  it('refuses flags it cannot honour yet instead of writing', async () => {
    await writeFile(join(root, 'a.md'), text);
    for (const flag of [['--dry-run'], ['--pr'], ['--patch', 'x.diff']]) {
      const code = await run(['fix', root, ...flag], io, { env: {} });
      expect(code).toBe(2);
    }
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(text);
  });

  it('accepts --allow-dirty and leaves an unfixable tree untouched, exit 0', async () => {
    await writeFile(join(root, 'a.md'), text);
    const out: string[] = [];
    const code = await run(
      ['fix', root, '--allow-dirty'],
      { stdout: (t) => out.push(t), stderr: () => undefined },
      { env: {}, buildProviders: failing as never },
    );
    expect(code).toBe(0);
    expect(await readFile(join(root, 'a.md'), 'utf8')).toBe(text);
    expect(out.join('')).toContain('Applied 0 fixes');
  });
});
