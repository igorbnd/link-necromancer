import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PR_TITLE,
  MAX_API_MESSAGE_LENGTH,
  gitBlobSha,
  openPullRequest,
  sanitizeApiMessage,
} from './pr-writer.js';
import type { OpenPull } from './pr-writer.js';
import type { PrWriterClient, PrWriterInput } from './pr-writer.js';

type Call = { name: string; args: Record<string, unknown> };

function fakeClient(
  options: {
    tree?: Array<{ path: string; mode: string; type: string }>;
    truncated?: boolean;
    failAt?: string;
    failStatus?: number;
    /** Per-call statuses by call name, consumed in order (undefined entry = success). */
    statuses?: Record<string, Array<number | undefined>>;
    /** Message on injected errors (default 'secret-body'). */
    errorMessage?: string;
    /** Open PRs returned by pulls.list; the head filter is applied like GitHub does. */
    pulls?: OpenPull[];
    /** Blob SHAs on the existing branch head, by path. */
    branchBlobs?: Record<string, string>;
    /** Statuses for updateRef calls, in order (undefined entry = success). */
    updateRefStatuses?: Array<number | undefined>;
    /** When set, only these branches (and main) exist: getRef 404s for others, createRef 422s for these. */
    existingBranches?: string[];
    /** Make pulls.list(state=all) fail. */
    failAllList?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const step = <T>(name: string, args: Record<string, unknown>, value: T): Promise<T> => {
    calls.push({ name, args });
    const queued = options.statuses?.[name];
    if (queued !== undefined && queued.length > 0) {
      const status = queued.shift();
      if (status !== undefined) {
        return Promise.reject(
          Object.assign(new Error(options.errorMessage ?? 'secret-body'), { status }),
        );
      }
    }
    if (options.failAt === name) {
      return Promise.reject(
        Object.assign(new Error(options.errorMessage ?? 'secret-body'), {
          status: options.failStatus ?? 500,
        }),
      );
    }
    return Promise.resolve(value);
  };
  let blobs = 0;
  const client: PrWriterClient = {
    git: {
      getRef: (a) => {
        const name = a.ref.replace(/^heads\//, '');
        if (
          options.existingBranches &&
          name !== 'main' &&
          !options.existingBranches.includes(name)
        ) {
          calls.push({ name: 'getRef', args: a });
          return Promise.reject(Object.assign(new Error('nf'), { status: 404 }));
        }
        return step('getRef', a, {
          data: { object: { sha: a.ref === 'heads/main' ? 'basecommit' : 'branchhead' } },
        });
      },
      getCommit: (a) =>
        step('getCommit', a, {
          data: { tree: { sha: a.commit_sha === 'branchhead' ? 'branchtree' : 'basetree' } },
        }),
      getTree: (a) =>
        step('getTree', a, {
          data: {
            truncated: options.truncated ?? false,
            tree:
              a.tree_sha === 'branchtree'
                ? Object.entries(options.branchBlobs ?? {}).map(([path, sha]) => ({
                    path,
                    mode: '100644',
                    type: 'blob',
                    sha,
                  }))
                : (options.tree ?? [
                    { path: 'a.md', mode: '100644', type: 'blob' },
                    { path: 'bin/run.sh', mode: '100755', type: 'blob' },
                    { path: 'link.md', mode: '120000', type: 'blob' },
                    { path: 'bin', mode: '040000', type: 'tree' },
                  ]),
          },
        }),
      createBlob: (a) => step('createBlob', a, { data: { sha: `blob${++blobs}` } }),
      createTree: (a) => step('createTree', a, { data: { sha: 'newtree' } }),
      createCommit: (a) => step('createCommit', a, { data: { sha: 'newcommit' } }),
      createRef: (a) => {
        if (options.existingBranches?.includes(a.ref.replace(/^refs\/heads\//, ''))) {
          calls.push({ name: 'createRef', args: a });
          return Promise.reject(Object.assign(new Error('exists'), { status: 422 }));
        }
        return step('createRef', a, { data: {} });
      },
      updateRef: (a) => {
        const status = options.updateRefStatuses?.shift();
        if (status !== undefined) {
          calls.push({ name: 'updateRef', args: a });
          return Promise.reject(Object.assign(new Error('secret-body'), { status }));
        }
        return step('updateRef', a, { data: {} });
      },
    },
    pulls: {
      list: (a) => {
        if (a.state === 'all' && options.failAllList) {
          calls.push({ name: 'pulls.list', args: a });
          return Promise.reject(Object.assign(new Error('x'), { status: 500 }));
        }
        return step('pulls.list', a, {
          data: (options.pulls ?? []).filter(
            (p) =>
              (a.state === 'all' || (p.state ?? 'open') === 'open') &&
              (a.head === undefined || a.head === `${a.owner}:${p.head.ref}`),
          ),
        });
      },
      update: (a) => step('pulls.update', a, { data: {} }),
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
  maxBranchSuffix: 20,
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
      'pulls.list',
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
  ])('turns an API failure at %s into a result carrying the API message', async (failAt) => {
    const { client } = fakeClient({ failAt, failStatus: 403 });
    const r = await openPullRequest(client, input());
    expect(r).toMatchObject({ ok: false, kind: 'api-error', status: 403 });
    expect(JSON.stringify(r)).toContain('HTTP 403): secret-body');
  });

  describe('create-or-update (4.5, requirement 4.7)', () => {
    const MUTATING = new Set([
      'createBlob',
      'createTree',
      'createCommit',
      'createRef',
      'updateRef',
      'pulls.create',
      'pulls.update',
    ]);
    const mutating = (calls: Call[]) =>
      calls.filter((c) => MUTATING.has(c.name)).map((c) => c.name);
    const pull = (over: Partial<OpenPull> = {}): OpenPull => ({
      number: 5,
      html_url: 'https://github.com/o/r/pull/5',
      body: 'old body',
      head: { ref: 'necro/fix-x', repo: { full_name: 'o/r' } },
      base: { ref: 'main' },
      ...over,
    });
    const upToDate = {
      'a.md': gitBlobSha(crlf),
      'bin/run.sh': gitBlobSha(new Uint8Array([1, 2])),
    };

    it('computes git blob ids the way git hash-object does', () => {
      expect(gitBlobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
      expect(gitBlobSha(new TextEncoder().encode('hello\n'))).toBe(
        'ce013625030ba8dba906f756967f9e9ca394464a',
      );
    });

    it('same edit set, same body: zero mutating calls', async () => {
      const { client, calls } = fakeClient({
        pulls: [pull({ body: 'body' })],
        branchBlobs: upToDate,
      });
      const r = await openPullRequest(client, input());
      expect(r).toMatchObject({
        ok: true,
        action: 'unchanged',
        number: 5,
        commitSha: 'branchhead',
      });
      expect(mutating(calls)).toEqual([]);
    });

    it('same body except the run timestamp line: zero mutating calls (task 4.7)', async () => {
      const mk = (ts: string) => `## Body\n\n---\nRun timestamp: ${ts}\n`;
      const { client, calls } = fakeClient({
        pulls: [pull({ body: mk('2026-12-01T10:00:00.000Z') })],
        branchBlobs: upToDate,
      });
      const r = await openPullRequest(client, input({ body: mk('2026-12-02T09:00:00.000Z') }));
      expect(r).toMatchObject({ ok: true, action: 'unchanged' });
      expect(mutating(calls)).toEqual([]);
    });

    it('same edit set, new body: only the body PATCH', async () => {
      const { client, calls } = fakeClient({ pulls: [pull()], branchBlobs: upToDate });
      const r = await openPullRequest(client, input());
      expect(r).toMatchObject({ ok: true, action: 'updated' });
      expect(mutating(calls)).toEqual(['pulls.update']);
      expect(calls.find((c) => c.name === 'pulls.update')?.args).toMatchObject({
        pull_number: 5,
        body: 'body',
      });
    });

    it('changed edit set: new commit, plain ref update first, body PATCH, no new PR', async () => {
      const { client, calls } = fakeClient({
        pulls: [pull()],
        branchBlobs: { ...upToDate, 'a.md': 'stale' },
      });
      const r = await openPullRequest(client, input());
      expect(r).toMatchObject({ ok: true, action: 'updated', commitSha: 'newcommit' });
      expect(mutating(calls).filter((n) => n !== 'createBlob')).toEqual([
        'createTree',
        'createCommit',
        'updateRef',
        'pulls.update',
      ]);
      expect(calls.find((c) => c.name === 'updateRef')?.args).toMatchObject({
        ref: 'heads/necro/fix-x',
        sha: 'newcommit',
        force: false,
      });
    });

    it('retries with force on a non-fast-forward, for auto-named branches only', async () => {
      const stale = { ...upToDate, 'a.md': 'stale' };
      const auto = fakeClient({ pulls: [pull()], branchBlobs: stale, updateRefStatuses: [422] });
      const r = await openPullRequest(auto.client, input({ autoBranchHash: 'abc' }));
      expect(r).toMatchObject({ ok: true, action: 'updated' });
      expect(auto.calls.filter((c) => c.name === 'updateRef').map((c) => c.args.force)).toEqual([
        false,
        true,
      ]);

      const named = fakeClient({ pulls: [pull()], branchBlobs: stale, updateRefStatuses: [422] });
      const refused = await openPullRequest(named.client, input());
      expect(refused).toMatchObject({ ok: false, kind: 'not-fast-forward', step: 'update-ref' });
      expect(named.calls.filter((c) => c.name === 'updateRef')).toHaveLength(1);
      expect(named.calls.some((c) => c.name === 'pulls.update')).toBe(false);
    });

    const yesterday = 'necro/fix-2026-11-30-0123456789';
    const sameHash = () =>
      pull({ head: { ref: yesterday, repo: { full_name: 'o/r' } }, body: 'body' });

    it('cross-day: an open PR with the same hash suffix is updated, not duplicated', async () => {
      const { client, calls } = fakeClient({
        pulls: [sameHash()],
        branchBlobs: upToDate,
      });
      const r = await openPullRequest(
        client,
        input({ branch: 'necro/fix-2026-12-01-0123456789', autoBranchHash: '0123456789' }),
      );
      expect(r).toMatchObject({ ok: true, action: 'unchanged', branch: yesterday });
      expect(mutating(calls)).toEqual([]);
      expect(calls.find((c) => c.name === 'getRef' && c.args.ref !== 'heads/main')?.args.ref).toBe(
        `heads/${yesterday}`,
      );
    });

    it.each([
      ['a --branch override', { branch: 'my/branch' }, sameHash()],
      ['a different hash', { autoBranchHash: 'ffffffffff' }, sameHash()],
      [
        'a fork head',
        { autoBranchHash: '0123456789' },
        pull({ head: { ref: yesterday, repo: { full_name: 'fork/r' } } }),
      ],
      [
        'another base',
        { autoBranchHash: '0123456789' },
        pull({ head: { ref: yesterday, repo: { full_name: 'o/r' } }, base: { ref: 'dev' } }),
      ],
    ])('cross-day match is not used for %s', async (_n, over, p) => {
      const { client, calls } = fakeClient({ pulls: [p] });
      const r = await openPullRequest(
        client,
        input({ branch: 'necro/fix-2026-12-01-0123456789', ...over }),
      );
      expect(r).toMatchObject({ ok: true, action: 'created', number: 7 });
      expect(calls.some((c) => c.name === 'updateRef' || c.name === 'pulls.update')).toBe(false);
    });

    it.each(['pulls.list', 'updateRef', 'pulls.update'])(
      'turns an API failure at %s into a result',
      async (failAt) => {
        const { client } = fakeClient({
          pulls: [pull()],
          branchBlobs: { ...upToDate, 'a.md': 'stale' },
          failAt,
          failStatus: 403,
        });
        const r = await openPullRequest(client, input());
        expect(r).toMatchObject({ ok: false, kind: 'api-error', status: 403 });
        expect(JSON.stringify(r)).toContain('secret-body');
      },
    );
  });

  describe('taken branch with no open PR (4.6, requirement 4.8)', () => {
    const auto = 'necro/fix-2026-12-01-0123456789';
    const old = (over: Partial<OpenPull> = {}): OpenPull => ({
      number: 3,
      html_url: 'https://github.com/o/r/pull/3',
      body: '',
      state: 'closed',
      head: { ref: auto, repo: { full_name: 'o/r' } },
      base: { ref: 'main' },
      ...over,
    });
    const autoInput = (over: Partial<PrWriterInput> = {}) =>
      input({ branch: auto, autoBranchHash: '0123456789', ...over });

    it.each([
      ['closed', old()],
      ['merged', old({ merged_at: '2026-12-01T00:00:00Z' })],
    ])('opens a new PR on -2 for a %s PR, reusing the commit', async (_n, pr) => {
      const { client, calls } = fakeClient({ existingBranches: [auto], pulls: [pr] });
      const r = await openPullRequest(client, autoInput());
      expect(r).toMatchObject({ ok: true, action: 'created', branch: `${auto}-2`, number: 7 });
      expect(calls.filter((c) => c.name === 'createCommit')).toHaveLength(1);
      expect(calls.filter((c) => c.name === 'createRef').at(-1)?.args).toMatchObject({
        ref: `refs/heads/${auto}-2`,
        sha: 'newcommit',
      });
      expect(calls.at(-1)?.args).toMatchObject({ head: `${auto}-2` });
      expect(calls.some((c) => c.name === 'updateRef')).toBe(false);
      expect(
        calls.find((c) => c.name === 'pulls.list' && c.args.state === 'all')?.args,
      ).toMatchObject({ head: `o:${auto}` });
    });

    it('treats a branch with no PR at all the same way and skips taken suffixes', async () => {
      const { client } = fakeClient({ existingBranches: [auto, `${auto}-2`, `${auto}-3`] });
      const r = await openPullRequest(client, autoInput());
      expect(r).toMatchObject({ ok: true, branch: `${auto}-4` });
    });

    it('moves on when a suffix is taken between the check and createRef', async () => {
      const { client } = fakeClient({ existingBranches: [auto] });
      const raced = client.git.getRef.bind(client.git);
      let first = true;
      client.git.getRef = (a) => {
        if (a.ref === `heads/${auto}-2` && first) {
          first = false;
          return Promise.reject(Object.assign(new Error('nf'), { status: 404 }));
        }
        return raced(a);
      };
      const created = client.git.createRef.bind(client.git);
      client.git.createRef = (a) =>
        a.ref.endsWith('-2')
          ? Promise.reject(Object.assign(new Error('exists'), { status: 422 }))
          : created(a);
      expect(await openPullRequest(client, autoInput())).toMatchObject({
        ok: true,
        branch: `${auto}-3`,
      });
    });

    it('stops at the cap with suffix-exhausted and opens no PR', async () => {
      const { client, calls } = fakeClient({
        existingBranches: [auto, `${auto}-2`, `${auto}-3`],
      });
      const r = await openPullRequest(client, autoInput({ maxBranchSuffix: 3 }));
      expect(r).toMatchObject({ ok: false, kind: 'suffix-exhausted', exitCode: 3 });
      expect(calls.some((c) => c.name === 'pulls.create')).toBe(false);
    });

    it('does not suffix a --branch override: ref-exists, no PR, no ref move', async () => {
      const { client, calls } = fakeClient({ existingBranches: ['mine'] });
      const r = await openPullRequest(client, input({ branch: 'mine' }));
      expect(r).toMatchObject({ ok: false, kind: 'ref-exists', exitCode: 3 });
      expect(calls.some((c) => c.name === 'pulls.create' || c.name === 'updateRef')).toBe(false);
    });

    it('suffixes even when the closed-PR lookup fails (it is informational)', async () => {
      const { client } = fakeClient({ existingBranches: [auto], failAllList: true });
      expect(await openPullRequest(client, autoInput())).toMatchObject({
        ok: true,
        branch: `${auto}-2`,
      });
    });

    it('refuses to open a second PR if one became open during the run', async () => {
      const { client, calls } = fakeClient({ existingBranches: [auto] });
      const list = client.pulls.list.bind(client.pulls);
      client.pulls.list = (a) =>
        a.state === 'all' ? Promise.resolve({ data: [old({ state: 'open' })] }) : list(a);
      const r = await openPullRequest(client, autoInput());
      expect(r).toMatchObject({ ok: false, kind: 'ref-exists' });
      expect(calls.some((c) => c.name === 'pulls.create')).toBe(false);
    });

    it('finds an open PR on an earlier suffixed branch on the next run', async () => {
      const { client } = fakeClient({
        existingBranches: [auto, `${auto}-2`],
        pulls: [old({ state: 'open', head: { ref: `${auto}-2`, repo: { full_name: 'o/r' } } })],
        branchBlobs: {},
      });
      const r = await openPullRequest(client, autoInput());
      expect(r).toMatchObject({ ok: true, branch: `${auto}-2` });
      expect(r).not.toMatchObject({ action: 'created' });
    });
  });
});

describe('retry and race handling (4.10)', () => {
  const count = (calls: Call[], name: string) => calls.filter((c) => c.name === name).length;

  it.each(['createBlob', 'createTree', 'createCommit'])(
    'retries %s once after a 422 and then succeeds',
    async (name) => {
      const { client, calls } = fakeClient({ statuses: { [name]: [422] } });
      const r = await openPullRequest(client, input());
      expect(r).toMatchObject({ ok: true, action: 'created' });
      const expected = name === 'createBlob' ? 3 : 2;
      expect(count(calls, name)).toBe(expected);
    },
  );

  it.each([
    ['createBlob', 'blob'],
    ['createTree', 'tree'],
    ['createCommit', 'commit'],
  ])(
    '%s failing 422 twice exits 3 with the API message after exactly one retry',
    async (name, step) => {
      const { client, calls } = fakeClient({
        statuses: { [name]: [422, 422] },
        errorMessage: 'Validation Failed: bad tree',
      });
      const r = await openPullRequest(client, input());
      expect(r).toMatchObject({
        ok: false,
        exitCode: 3,
        kind: 'api-error',
        step,
        status: 422,
      });
      expect(JSON.stringify(r)).toContain('Validation Failed: bad tree');
      expect(count(calls, name)).toBe(2);
      expect(calls.some((c) => c.name === 'createRef')).toBe(false);
    },
  );

  it.each([
    ['createBlob', 401],
    ['createBlob', 404],
    ['createTree', 404],
    ['createCommit', 401],
    ['createCommit', 500],
  ])('does not retry %s on HTTP %i', async (name, status) => {
    const { client, calls } = fakeClient({ statuses: { [name]: [status] } });
    const r = await openPullRequest(client, input());
    expect(r).toMatchObject({ ok: false, exitCode: 3, status });
    expect(count(calls, name)).toBe(1);
  });

  describe('branch ref race on updateRef', () => {
    const auto = 'necro/fix-2026-12-01-0123456789';
    const existing = (): OpenPull => ({
      number: 5,
      html_url: 'https://github.com/o/r/pull/5',
      body: 'old',
      head: { ref: auto },
      base: { ref: 'main' },
    });
    const run = (statuses: Array<number | undefined>, over: Partial<PrWriterInput> = {}) => {
      const f = fakeClient({
        pulls: [existing()],
        branchBlobs: { 'a.md': 'stale' },
        updateRefStatuses: statuses,
      });
      return openPullRequest(
        f.client,
        input({ branch: auto, autoBranchHash: '0123456789', ...over }),
      ).then((r) => ({ r, calls: f.calls }));
    };

    it('re-reads the ref and retries once after a 409, then succeeds', async () => {
      const { r, calls } = await run([409]);
      expect(r).toMatchObject({ ok: true, action: 'updated' });
      const names = calls.map((c) => c.name);
      const first = names.indexOf('updateRef');
      expect(names.slice(first, first + 3)).toEqual(['updateRef', 'getRef', 'updateRef']);
      expect(count(calls, 'updateRef')).toBe(2);
    });

    it('a second 409 exits 3 with the API message and no third attempt', async () => {
      const { r, calls } = await run([409, 409]);
      expect(r).toMatchObject({ ok: false, exitCode: 3, step: 'update-ref', status: 409 });
      expect(count(calls, 'updateRef')).toBe(2);
      expect(calls.some((c) => c.name === 'pulls.update')).toBe(false);
    });

    it('a lost race on the forced update (422) re-reads and retries once', async () => {
      const { r, calls } = await run([422, 422]);
      expect(r).toMatchObject({ ok: true, action: 'updated' });
      const updates = calls.filter((c) => c.name === 'updateRef').map((c) => c.args.force);
      expect(updates).toEqual([false, true, true]);
    });

    it('a failed re-read ends the retry', async () => {
      const f = fakeClient({
        pulls: [existing()],
        branchBlobs: { 'a.md': 'stale' },
        updateRefStatuses: [409],
        statuses: { getRef: [undefined, undefined, 404] },
      });
      const r = await openPullRequest(
        f.client,
        input({ branch: auto, autoBranchHash: '0123456789' }),
      );
      expect(r).toMatchObject({ ok: false, step: 'update-ref', status: 404 });
      expect(f.calls.filter((c) => c.name === 'updateRef')).toHaveLength(1);
    });

    it.each([401, 404])('does not retry updateRef on HTTP %i', async (status) => {
      const { r, calls } = await run([status]);
      expect(r).toMatchObject({ ok: false, exitCode: 3, status });
      expect(count(calls, 'updateRef')).toBe(1);
    });

    it('a --branch override still reports not-fast-forward on 422 without retrying', async () => {
      const { r, calls } = await run([422], { autoBranchHash: undefined });
      expect(r).toMatchObject({ ok: false, kind: 'not-fast-forward' });
      expect(count(calls, 'updateRef')).toBe(1);
    });
  });

  describe('sanitised API messages', () => {
    // Built at runtime so no token-shaped literal sits in the source.
    const token = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
    it('never carries the token, in exact or GitHub-token form', async () => {
      const { client } = fakeClient({
        failAt: 'createBlob',
        failStatus: 401,
        errorMessage: `Bad credentials for ${token} and Bearer abcdefgh12345678 plus mytoken-value`,
      });
      const r = await openPullRequest(client, input({ token: 'mytoken-value' }));
      const text = JSON.stringify(r);
      expect(text).not.toContain(token);
      expect(text).not.toContain('abcdefgh12345678');
      expect(text).not.toContain('mytoken-value');
      expect(text).toContain('[redacted]');
    });
    it('caps length and strips control characters', () => {
      const msg = sanitizeApiMessage(new Error(`a\n\u0007b${'x'.repeat(1000)}`));
      expect(msg.length).toBeLessThanOrEqual(MAX_API_MESSAGE_LENGTH);
      expect([...msg].some((c) => c.charCodeAt(0) < 32)).toBe(false);
      expect(msg.startsWith('a b')).toBe(true);
    });
    it('is empty for errors without a message', () => {
      expect(sanitizeApiMessage({ status: 500 })).toBe('');
      expect(sanitizeApiMessage(undefined)).toBe('');
    });
  });
});
