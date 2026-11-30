/**
 * Task 6.10: extraction against the haunted repo, with a real git history built by build.sh.
 * No network: exhume reads files and runs local git only.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import { nodeFileSystem } from '../providers/fs-node.js';
import { nodeGit } from '../providers/git-node.js';
import { exhume, type ExhumeResult } from './index.js';

const HAUNTED = fileURLToPath(new URL('../../../../fixtures/haunted-repo', import.meta.url));
const expected = JSON.parse(readFileSync(join(HAUNTED, 'expected.json'), 'utf8')) as {
  links: { id: string; file: string; rawUrl: string }[];
  notExtracted: { file: string; rawUrl: string }[];
};

/** Added dates from the fixture README's planted-case table. */
const ADDED: Record<string, string> = {
  healthy: '2023-02-20',
  'hard-404-successor': '2021-09-15',
  'dns-failure-2019-snapshot': '2019-03-12',
  'dns-failure-readme': '2019-03-12',
  parked: '2021-09-15',
  'soft-404': '2021-09-15',
  'content-drift': '2020-06-04',
  'unresolved-reference-style': '2020-06-04',
  'unresolved-autolink': '2020-06-04',
  'renamed-anchor': '2021-09-15',
};

let dir: string;
let result: ExhumeResult;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'haunted-'));
  execFileSync('bash', [join(HAUNTED, 'build.sh'), dir], { stdio: 'ignore' });
  result = await exhume({ fs: nodeFileSystem(dir), git: nodeGit(dir) }, NecroConfig.parse({}));
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('exhume over the haunted repo', () => {
  it('finds exactly the planted links, no more and no fewer', () => {
    const got = result.links.map((l) => `${l.file} ${l.rawUrl}`).sort();
    const want = expected.links.map((l) => `${l.file} ${l.rawUrl}`).sort();
    expect(got).toEqual(want);
  });

  it('reports no file errors or warnings', () => {
    expect(result.fileErrors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('does not extract the URL in the fenced code block', () => {
    for (const n of expected.notExtracted) {
      expect(result.links.some((l) => l.rawUrl === n.rawUrl)).toBe(false);
    }
  });

  it('skips the repo-internal links as relative', () => {
    const relative = result.skipped.filter((s) => s.reason === 'relative');
    expect(relative.length).toBeGreaterThan(0);
    expect(result.skipped.every((s) => s.reason === 'relative')).toBe(true);
  });

  it('gives every link a byte span that reads back as its raw URL', () => {
    for (const l of result.links) {
      const bytes = readFileSync(join(dir, l.file));
      expect(bytes.subarray(l.byteStart, l.byteEnd).toString('utf8'), l.id).toBe(l.rawUrl);
    }
  });

  it('dates each link from the commit that added its line', () => {
    for (const e of expected.links) {
      const link = result.links.find((l) => l.file === e.file && l.rawUrl === e.rawUrl);
      expect(link?.addedAt?.slice(0, 10), e.id).toBe(ADDED[e.id]);
    }
  });

  it('keeps the fragment apart from the document URL', () => {
    const l = result.links.find((x) => x.rawUrl.endsWith('#legacy-options'));
    expect(l).toMatchObject({
      docUrl: 'https://docs.example.com/config/reference',
      fragment: 'legacy-options',
    });
  });

  it('classifies reference and autolink contexts', () => {
    const ctx = (url: string) => result.links.find((l) => l.rawUrl === url)?.context;
    expect(ctx('https://forum.example.org/gravel-users/welcome-thread')).toBe('md-reference');
    expect(ctx('https://community.example.org/gravel/call-notes-2020')).toBe('md-autolink');
  });
});
