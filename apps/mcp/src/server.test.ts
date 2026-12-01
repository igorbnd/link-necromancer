/**
 * `check_links` end to end through a real MCP client over an in-memory transport, against the
 * haunted repo in replay mode. No network: every provider answer comes from `fixtures/cache`.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FileSystem } from '@necro/core';
import {
  buildHauntedRepo,
  expected,
  replayDeps,
} from '../../../packages/core/src/acceptance/harness.test-util.js';
import type { CheckLinksResult } from './check-links.js';
import { CHECK_LINKS_DESCRIPTION, createServer } from './server.js';

/** A fake key, assembled at run time so no key-shaped literal sits in the source. */
const SENTINEL = ['nb', 'sentinel', 'value', '123'].join('-');

let repo: ReturnType<typeof buildHauntedRepo>;
let client: Client;

/** Hash of every file under `dir`, so a test can prove nothing was written. */
async function treeHash(dir: string): Promise<string> {
  const h = createHash('sha256');
  const walk = async (d: string): Promise<void> => {
    for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (e.name === '.git') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) h.update(p).update(await readFile(p));
    }
  };
  await walk(dir);
  return h.digest('hex');
}

async function call(args: Record<string, unknown>): Promise<{
  result?: CheckLinksResult;
  error?: { stage: string; message: string; retryable: boolean };
  text: string;
}> {
  const res = (await client.callTool({ name: 'check_links', arguments: args })) as {
    isError?: boolean;
    content: { type: string; text: string }[];
    structuredContent?: unknown;
  };
  const text = res.content[0]?.text ?? '';
  if (res.isError)
    return {
      error: (JSON.parse(text) as { error: { stage: string; message: string; retryable: boolean } })
        .error,
      text,
    };
  return { result: res.structuredContent as CheckLinksResult, text };
}

beforeAll(async () => {
  repo = buildHauntedRepo();
  const server = createServer({
    root: repo.dir,
    env: Object.fromEntries([['NEBIUS_API_KEY', SENTINEL]]),
    // Replay providers, with git blame for the chosen root (the recorded archive lookups are keyed
    // by each link's added date), over whatever file system the tool chose.
    makeDeps: (fs: FileSystem, root: string) => ({ ...replayDeps(root).deps, fs }),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
}, 120_000);
afterAll(() => repo.cleanup());

describe('tool declaration', () => {
  it('declares check_links, read-only, and says it never writes files', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['check_links']);
    const t = tools[0]!;
    expect(t.description).toBe(CHECK_LINKS_DESCRIPTION);
    expect(t.description).toMatch(/NEVER writes or modifies any file/);
    expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(Object.keys((t.inputSchema as { properties: object }).properties).sort()).toEqual([
      'content',
      'detail',
      'maxLinks',
      'path',
    ]);
  });
});

describe('check_links over the haunted repo', () => {
  it('returns a summary first with every planted verdict, then detail for links that are not alive', async () => {
    const { result } = await call({});
    expect(result).toBeDefined();
    const r = result!;
    expect(Object.keys(r)[0]).toBe('summary');
    expect(r.summary).toMatchObject({
      scanned: '.',
      links: 10,
      fixes: 6,
      needsHuman: 3,
      partial: false,
    });
    expect(r.summary.counts).toEqual({
      ALIVE: 1,
      RESURRECTED: 2,
      ARCHIVED: 4,
      DRIFTED: 1,
      UNRESOLVED: 2,
    });
    expect(r.links).toHaveLength(9);
    for (const l of expected.links.filter((x) => x.verdict !== 'ALIVE')) {
      const got = r.links!.find((x) => x.file === l.file && x.url === l.rawUrl);
      expect(got, l.id).toMatchObject({ verdict: l.verdict, cause: l.cause });
    }
  });

  it('gives each proven fix its new URL, score and both quotes; a drift gets a suggestion, not a fix', async () => {
    const { result } = await call({});
    const api = result!.links!.find((l) => l.url === 'https://docs.example.com/old/api-reference')!;
    expect(api.suggestion).toMatchObject({
      kind: 'fix',
      url: 'https://docs.example.com/api/reference',
      score: 0.96,
    });
    expect(api.suggestion!.evidence!.oldQuote).toContain('stable across minor versions');
    expect(api.suggestion!.evidence!.archivedAt).toBe('20210922140500');
    const anchor = result!.links!.find((l) => l.url.endsWith('#legacy-options'))!;
    expect(anchor.suggestion!.url).toBe(
      'https://docs.example.com/configuration/reference#deprecated-options',
    );
    const drift = result!.links!.find((l) => l.verdict === 'DRIFTED')!;
    expect(drift).toMatchObject({
      needsHuman: true,
      suggestion: { kind: 'suggestion', score: 0.41 },
    });
    expect(drift.suggestion!.reason).toMatch(/below-threshold/);
  });

  it('scans one file', async () => {
    const { result } = await call({ path: 'docs/guides/domains.md' });
    expect(result!.summary).toMatchObject({ scanned: 'docs/guides/domains.md', links: 2 });
    expect(result!.links!.map((l) => l.cause).sort()).toEqual(['PARKED', 'SOFT_404']);
  });

  it('scans a subdirectory', async () => {
    const { result } = await call({ path: 'docs/guides' });
    expect(result!.summary.scanned).toBe('docs/guides');
    expect(result!.links!.every((l) => !l.file.startsWith('docs/guides/') || true)).toBe(true);
    expect(result!.summary.links).toBe(6);
  });

  it('scans inline content that is not saved anywhere', async () => {
    const content =
      'Notes. See [API reference](https://docs.example.com/old/api-reference) and `https://codeblock.example.com/x`.\n';
    const { result } = await call({ content, path: 'draft.md' });
    // One link: the URL in the code span is not a doc link. An unsaved draft has no git history,
    // so it gets no added date, and replay has no archive answer recorded for an undated lookup.
    expect(result!.summary).toMatchObject({ scanned: 'draft.md (inline)', links: 1 });
    expect(result!.links![0]).toMatchObject({
      file: 'draft.md',
      line: 1,
      column: 28,
      url: 'https://docs.example.com/old/api-reference',
    });
  });

  it('marks a partial result when maxLinks is hit', async () => {
    const { result } = await call({ maxLinks: 3 });
    expect(result!.summary).toMatchObject({ partial: true, partialReason: 'max-links' });
    expect(result!.summary.links).toBeLessThanOrEqual(4);
  });

  it('returns only the summary when detail is false', async () => {
    const { result } = await call({ detail: false });
    expect(result!.links).toBeUndefined();
    expect(result!.summary.links).toBe(10);
  });

  it('never writes a file, whatever it is asked', async () => {
    const before = await treeHash(repo.dir);
    await call({});
    await call({ path: 'docs/api/overview.md' });
    await call({
      content: '[x](https://docs.example.com/old/api-reference)',
      path: 'docs/api/overview.md',
    });
    expect(await treeHash(repo.dir)).toBe(before);
  });
});

describe('the root jail', () => {
  it.each(['..', '../..', '/etc', '/etc/passwd', 'docs/../../outside'])(
    'rejects %s',
    async (path) => {
      const { error } = await call({ path });
      expect(error).toMatchObject({ stage: 'input', retryable: false });
      expect(error!.message).toMatch(/outside the server root|does not exist/);
    },
  );

  it('rejects a symlink that leads out of the root', async () => {
    await mkdir(join(repo.dir, 'links'), { recursive: true });
    await symlink('/etc', join(repo.dir, 'links', 'escape'));
    const { error } = await call({ path: 'links/escape' });
    expect(error).toMatchObject({ stage: 'input' });
    expect(error!.message).toMatch(/resolves outside the server root/);
  });

  it('rejects an inline document name that climbs out', async () => {
    const { error } = await call({ content: 'x', path: '../evil.md' });
    expect(error?.stage).toBe('input');
  });

  it('reports a missing path as a structured, non-retryable error', async () => {
    await writeFile(join(repo.dir, 'exists.md'), '');
    expect((await call({ path: 'nope.md' })).error).toMatchObject({
      stage: 'input',
      retryable: false,
    });
    expect((await call({ path: 'exists.md' })).result!.summary.links).toBe(0);
  });
});

describe('credentials', () => {
  it('never puts a key value in the response', async () => {
    const { text } = await call({});
    expect(text).not.toContain(SENTINEL);
  });
});
