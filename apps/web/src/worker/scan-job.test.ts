/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import type { Archive, HttpClient, ProbeResult, ScanDeps } from '@necro/core';
import type { FetchFn } from './guard.js';
import { memoryKv } from './kv.js';
import {
  CAPS,
  createJob,
  failJob,
  getMeta,
  jobPatch,
  jobView,
  planBatches,
  stepBatch,
  stepFinalize,
  stepPlan,
  type JobEnv,
} from './scan-job.js';

const SHA = 'b'.repeat(40);
const PAGE = {
  title: 'Docs | Gravel',
  headings: ['Intro'],
  mainText:
    'Gravel is a static site toolkit that turns a folder of Markdown files into a fast website. Install it with your package manager, then run the init command to scaffold a project and the build command to render every page.',
  textLength: 220,
};

/** A GitHub that serves the given files at one commit. */
function github(files: Record<string, string>, over: { truncated?: boolean } = {}): FetchFn {
  return async (url) => {
    const u = new URL(url);
    if (u.pathname === '/repos/o/r')
      return Response.json({ private: false, default_branch: 'main' });
    if (u.pathname === '/repos/o/r/commits/main') return Response.json({ sha: SHA });
    if (u.pathname.includes('/git/trees/')) {
      return Response.json({
        truncated: over.truncated === true,
        tree: Object.entries(files).map(([path, text]) => ({
          path,
          type: 'blob',
          size: text.length,
        })),
      });
    }
    const m = /\/contents\/(.+)$/.exec(u.pathname);
    const file = m ? files[decodeURIComponent(m[1] as string)] : undefined;
    return file === undefined ? new Response('', { status: 404 }) : new Response(file);
  };
}

const env = (files: Record<string, string>, over: Partial<JobEnv> = {}, ghOver = {}): JobEnv => ({
  kv: memoryKv(),
  fetch: github(files, ghOver),
  plan: 'free',
  ...over,
});

const probe = (url: string, over: Partial<ProbeResult> = {}): ProbeResult => ({
  docUrl: url,
  ok: true,
  status: 200,
  redirectChain: [],
  finalUrl: url,
  bodyTruncated: false,
  page: PAGE,
  elapsedMs: 1,
  fromCache: false,
  ...over,
});
const noArchive: Archive = { nearest: async () => null, fetchSnapshot: async () => null };
const deps = (http: HttpClient): ScanDeps => ({
  fs: { list: async () => [], read: async () => new Uint8Array() },
  http,
  archive: noArchive,
});

const md = (n: number, prefix = 'p') =>
  Array.from({ length: n }, (_, i) => `[l${i}](https://${prefix}${i}.example.com/page)`).join(
    '\n',
  ) + '\n';

describe('planBatches', () => {
  const m = (o: Record<string, string[]>) => new Map(Object.entries(o));
  it('splits the unique URLs, in order, into batches of at most the budget', () => {
    expect(planBatches(m({ a: ['1', '2'], b: ['3'], c: ['4', '5'] }), 2)).toEqual([
      { urls: ['1', '2'], files: ['a'] },
      { urls: ['3', '4'], files: ['b', 'c'] },
      { urls: ['5'], files: ['c'] },
    ]);
  });
  it('splits one file with many links across several steps (the free plan allows 50 subrequests per step)', () => {
    const batches = planBatches(m({ a: ['1', '2', '3', '4', '5'] }), 2);
    expect(batches.map((b) => b.urls)).toEqual([['1', '2'], ['3', '4'], ['5']]);
    expect(batches.every((b) => b.files.join() === 'a')).toBe(true);
  });
  it('counts a repeated URL once, and lists every file that holds it', () => {
    expect(planBatches(m({ a: ['1', '2'], b: ['1', '2'], c: ['3'] }), 2)).toEqual([
      { urls: ['1', '2'], files: ['a', 'b'] },
      { urls: ['3'], files: ['c'] },
    ]);
  });
  it('never exceeds the budget in any batch', () => {
    for (const n of [1, 2, 3, 7]) {
      const batches = planBatches(m({ a: Array.from({ length: 23 }, (_, i) => `u${i}`) }), n);
      expect(batches.every((b) => b.urls.length <= n)).toBe(true);
      expect(batches.flatMap((b) => b.urls)).toHaveLength(23);
    }
  });
  it('is empty with no links', () => expect(planBatches(new Map(), 5)).toEqual([]));
});

describe('the caps', () => {
  it('free is tighter than paid on every knob but bytes', () => {
    expect(CAPS.free.maxLinks).toBeLessThan(CAPS.paid.maxLinks);
    expect(CAPS.free.batchLinks).toBeLessThan(CAPS.paid.batchLinks);
    expect(CAPS.free.maxFiles).toBeLessThan(CAPS.paid.maxFiles);
    expect(CAPS.free.maxBytes).toBe(CAPS.paid.maxBytes);
  });
});

describe('job lifecycle', () => {
  it('createJob pins the ref to a commit and stores a queued job', async () => {
    const e = env({});
    const meta = await createJob(e, { owner: 'o', repo: 'r' }, 'job1');
    expect(meta).toMatchObject({
      id: 'job1',
      sha: SHA,
      ref: 'main',
      status: 'queued',
      plan: 'free',
    });
    expect(await getMeta(e, 'job1')).toEqual(meta);
  });

  it('plan reads the files once, finds links and splits batches', async () => {
    const e = env({ 'README.md': md(3, 'a'), 'docs/guide.md': md(3, 'b'), 'src/x.ts': 'ignored' });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    const meta = await stepPlan(e, 'j');
    expect(meta).toMatchObject({ stage: 'scan', linksFound: 6, batchesDone: 0 });
    expect(meta.batches?.map((b) => b.files)).toEqual([
      ['README.md'],
      ['README.md', 'docs/guide.md'],
      ['docs/guide.md'],
    ]);
    expect(meta.batches?.map((b) => b.urls.length)).toEqual([2, 2, 2]);
    expect(meta.partial).toBeUndefined();
    expect(await e.kv.get('src:j:README.md')).toContain('https://a0.example.com/page');
  });

  it('plan stops at the link cap and names it', async () => {
    const e = env({ 'README.md': md(25) });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    const meta = await stepPlan(e, 'j');
    expect(meta.truncated).toBe('max-links');
    expect(meta.partial?.join(' ')).toMatch(/first 10 unique links.*CLI/);
    expect(meta.linksFound).toBe(25);
  });

  it('plan flags a tree GitHub truncated, and a file cap', async () => {
    const e = env({ 'README.md': md(1) }, {}, { truncated: true });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    expect((await stepPlan(e, 'j')).partial?.[0]).toMatch(/truncated the repository tree/);

    const many = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`d/f${i}.md`, `[x](https://h${i}.example.com/)`]),
    );
    const e2 = env(many);
    await createJob(e2, { owner: 'o', repo: 'r' }, 'j');
    const m2 = await stepPlan(e2, 'j');
    expect(m2.truncated).toBe('max-links');
    expect(m2.partial?.join(' ')).toMatch(/first 40 of 60 Markdown files/);
  });

  it('runs batches through core scan, merges them, and exposes a partial report mid-run', async () => {
    const e = env({ 'a.md': md(2, 'a'), 'b.md': md(2, 'b') });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    const meta = await stepPlan(e, 'j');
    expect(meta.batches).toHaveLength(2);
    expect(meta.batches?.map((b) => b.urls.length)).toEqual([2, 2]);

    const http: HttpClient = {
      get: async (u) =>
        u.includes('b0.') ? probe(u, { ok: false, status: 404, page: undefined }) : probe(u),
    };
    await stepBatch(e, 'j', 0, deps(http));
    const mid = await jobView(e, 'j');
    expect(mid?.job).toMatchObject({
      status: 'running',
      stage: 'scan',
      batches: 2,
      batchesDone: 1,
    });
    expect(mid?.report?.complete).toBe(false);
    expect(mid?.report?.links).toHaveLength(2);

    await stepBatch(e, 'j', 1, deps(http));
    const report = await stepFinalize(e, 'j');
    expect(report.complete).toBe(true);
    expect(report.links.map((l) => l.url)).toEqual([
      'https://a0.example.com/page',
      'https://a1.example.com/page',
      'https://b0.example.com/page',
      'https://b1.example.com/page',
    ]);
    expect(report.summary.counts).toMatchObject({ ALIVE: 3, UNRESOLVED: 1 });
    expect(report.summary.needsHuman).toBe(1);
    expect(report.repo).toEqual({ owner: 'o', name: 'r', ref: 'main', sha: SHA });
    expect((await jobView(e, 'j'))?.job.status).toBe('done');
  });

  it('states degraded mode when keys are absent', async () => {
    const e = env({ 'a.md': md(1) });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    await stepPlan(e, 'j');
    await stepBatch(e, 'j', 0, deps({ get: async (u) => probe(u) }));
    const r = await stepFinalize(e, 'j');
    expect(r.degraded).toMatchObject({ llm: true, search: true });
    expect(r.degraded.reasons.join(' ')).toMatch(/NEBIUS_API_KEY/);
  });

  it('records a failure with its stage, keeping earlier results readable', async () => {
    const e = env({ 'a.md': md(1) });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    await stepPlan(e, 'j');
    await failJob(e, 'j', 'scan', 'x'.repeat(1000));
    const v = await jobView(e, 'j');
    expect(v?.job.status).toBe('failed');
    expect(v?.job.error?.stage).toBe('scan');
    expect(v?.job.error?.message.length).toBe(300);
  });

  it('an empty repository is an empty report, not an error', async () => {
    const e = env({ 'README.md': 'No links here.\n' });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    const meta = await stepPlan(e, 'j');
    expect(meta.batches).toEqual([]);
    const r = await stepFinalize(e, 'j');
    expect(r.links).toEqual([]);
    expect(r.complete).toBe(true);
  });

  it('returns undefined for an unknown job', async () => {
    expect(await jobView(env({}), 'nope')).toBeUndefined();
  });

  it('never puts file contents or credentials in the API view', async () => {
    const e = env(
      { 'a.md': `SECRET-BODY-TEXT ${md(1)}` },
      { githubToken: 'ghp_tokensecret', nebiusApiKey: 'nb_keysecret' },
    );
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    await stepPlan(e, 'j');
    await stepBatch(e, 'j', 0, deps({ get: async (u) => probe(u) }));
    await stepFinalize(e, 'j');
    const body = JSON.stringify(await jobView(e, 'j'));
    expect(body).not.toContain('SECRET-BODY-TEXT');
    expect(body).not.toContain('ghp_tokensecret');
    expect(body).not.toContain('nb_keysecret');
  });
});

describe('patch', () => {
  it('turns the fixes into a unified diff over the stored files, touching only the URL', async () => {
    const e = env({ 'a.md': 'See [old](https://old.example.com/page) now.\n' });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    await stepPlan(e, 'j');
    const archive: Archive = {
      nearest: async (url) => ({
        url: `https://web.archive.org/web/20200101000000/${url}`,
        rawUrl: `https://web.archive.org/web/20200101000000id_/${url}`,
        timestamp: '20200101000000',
        status: 200,
      }),
      fetchSnapshot: async () => ({
        ...PAGE,
        title: 'Old page',
        mainText: PAGE.mainText + ' Archived copy of the original page content.',
      }),
    };
    await stepBatch(e, 'j', 0, {
      ...deps({ get: async (u) => probe(u, { ok: false, status: 404, page: undefined }) }),
      archive,
    });
    const report = await stepFinalize(e, 'j');
    expect(report.links[0]).toMatchObject({ verdict: 'ARCHIVED', action: 'replace' });

    const patch = await jobPatch(e, 'j');
    expect(patch).toContain('--- a/a.md');
    expect(patch).toContain('-See [old](https://old.example.com/page) now.');
    expect(patch).toContain(
      '+See [old](https://web.archive.org/web/20200101000000/https://old.example.com/page) now.',
    );
  });

  it('is undefined until the scan is complete', async () => {
    const e = env({ 'a.md': md(1) });
    await createJob(e, { owner: 'o', repo: 'r' }, 'j');
    expect(await jobPatch(e, 'j')).toBeUndefined();
  });
});
