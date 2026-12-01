import { describe, expect, it } from 'vitest';
import { DEFAULT_PR_TITLE, openPullRequest } from './pr-writer.js';
import type { PrWriterClient, PrWriterInput } from './pr-writer.js';

type Call = { name: string; args: Record<string, unknown> };

function fakeClient(
  options: {
    tree?: Array<{ path: string; mode: string; type: string }>;
    truncated?: boolean;
    failAt?: string;
    failStatus?: number;
  } = {},
) {
  const calls: Call[] = [];
  const step = <T>(name: string, args: Record<string, unknown>, value: T): Promise<T> => {
    calls.push({ name, args });
    if (options.failAt === name) {
      return Promise.reject(
        Object.assign(new Error('secret-body'), { status: options.failStatus ?? 500 }),
      );
    }
    return Promise.resolve(value);
  };
  let blobs = 0;
  const client: PrWriterClient = {
    git: {
      getRef: (a) => step('getRef', a, { data: { object: { sha: 'basecommit' } } }),
      getCommit: (a) => step('getCommit', a, { data: { tree: { sha: 'basetree' } } }),
      getTree: (a) =>
        step('getTree', a, {
          data: {
            truncated: options.truncated ?? false,
            tree: options.tree ?? [
              { path: 'a.md', mode: '100644', type: 'blob' },
              { path: 'bin/run.sh', mode: '100755', type: 'blob' },
              { path: 'link.md', mode: '120000', type: 'blob' },
              { path: 'bin', mode: '040000', type: 'tree' },
            ],
          },
        }),
      createBlob: (a) => step('createBlob', a, { data: { sha: `blob${++blobs}` } }),
      createTree: (a) => step('createTree', a, { data: { sha: 'newtree' } }),
      createCommit: (a) => step('createCommit', a, { data: { sha: 'newcommit' } }),
      createRef: (a) => step('createRef', a, { data: {} }),
    },
    pulls: {
      create: (a) =>
        step('pulls.create', a, { data: { html_url: 'https://github.com/o/r/pull/7', number: 7 } }),
    },
  };
  return { client, calls };
}

const crlf = new Uint8Array([0x61, 0x0d, 0x0a, 0xef, 0xbb, 0xbf, 0x00, 0xff]);
const input = (over: Partial<PrWriterInput> = {}): PrWriterInput => ({
  owner: 'o',
  repo: 'r',
  base: 'main',
  branch: 'necro/fix-x',
  files: [
    { path: 'a.md', content: crlf },
    { path: 'bin/run.sh', content: new Uint8Array([1, 2]) },
  ],
  commitMessage: 'necro: resurrect 2 dead links',
  body: 'body',
  ...over,
});

describe('openPullRequest', () => {
  it('runs the sequence in order: one tree, one commit, one ref, one PR', async () => {
    const { client, calls } = fakeClient();
    const result = await openPullRequest(client, input());
    expect(result).toMatchObject({
      ok: true,
      url: 'https://github.com/o/r/pull/7',
      number: 7,
      branch: 'necro/fix-x',
    });
    expect(calls.map((c) => c.name)).toEqual([
      'getRef',
      'getCommit',
      'getTree',
      'createBlob',
      'createBlob',
      'createTree',
      'createCommit',
      'createRef',
      'pulls.create',
    ]);
    const commit = calls.find((c) => c.name === 'createCommit')?.args;
    expect(commit).toMatchObject({ tree: 'newtree', parents: ['basecommit'] });
    expect(calls.find((c) => c.name === 'createRef')?.args).toMatchObject({
      ref: 'refs/heads/necro/fix-x',
      sha: 'newcommit',
    });
  });

  it('sends exact bytes as base64 and keeps the base-tree modes', async () => {
    const { client, calls } = fakeClient();
    await openPullRequest(client, input());
    const blob = calls.find((c) => c.name === 'createBlob')?.args;
    expect(blob).toMatchObject({ encoding: 'base64' });
    expect(new Uint8Array(Buffer.from(blob?.['content'] as string, 'base64'))).toEqual(crlf);
    const tree = calls.find((c) => c.name === 'createTree')?.args;
    expect(tree?.['base_tree']).toBe('basetree');
    expect(tree?.['tree']).toEqual([
      { path: 'a.md', mode: '100644', type: 'blob', sha: 'blob1' },
      { path: 'bin/run.sh', mode: '100755', type: 'blob', sha: 'blob2' },
    ]);
  });

  it('uses --pr-title when given and a default otherwise', async () => {
    const a = fakeClient();
    await openPullRequest(a.client, input({ title: 'Mine' }));
    expect(a.calls.at(-1)?.args).toMatchObject({
      title: 'Mine',
      head: 'necro/fix-x',
      base: 'main',
      body: 'body',
    });
    const b = fakeClient();
    await openPullRequest(b.client, input());
    expect(b.calls.at(-1)?.args).toMatchObject({ title: DEFAULT_PR_TITLE });
  });

  it('returns a result, with no mutating call, for a file missing from the base tree or a symlink', async () => {
    for (const path of ['nope.md', 'link.md']) {
      const { client, calls } = fakeClient();
      const r = await openPullRequest(client, input({ files: [{ path, content: crlf }] }));
      expect(r).toMatchObject({ ok: false, kind: 'unsupported-file', exitCode: 3 });
      expect(calls.some((c) => c.name === 'createCommit' || c.name === 'createRef')).toBe(false);
    }
  });

  it('refuses a truncated base tree rather than guessing modes', async () => {
    const { client } = fakeClient({ truncated: true });
    expect(await openPullRequest(client, input())).toMatchObject({ ok: false, step: 'base-tree' });
  });

  it('reports an existing branch as ref-exists (seam for 4.5/4.6) and opens no PR', async () => {
    const { client, calls } = fakeClient({ failAt: 'createRef', failStatus: 422 });
    const r = await openPullRequest(client, input());
    expect(r).toMatchObject({ ok: false, step: 'ref', kind: 'ref-exists', status: 422 });
    expect(calls.some((c) => c.name === 'pulls.create')).toBe(false);
  });

  it.each([
    'getRef',
    'getCommit',
    'getTree',
    'createBlob',
    'createTree',
    'createCommit',
    'pulls.create',
  ])('turns an API failure at %s into a result without leaking the response', async (failAt) => {
    const { client } = fakeClient({ failAt, failStatus: 403 });
    const r = await openPullRequest(client, input());
    expect(r).toMatchObject({ ok: false, kind: 'api-error', status: 403 });
    expect(JSON.stringify(r)).not.toContain('secret-body');
  });
});
