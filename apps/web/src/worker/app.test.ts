/* eslint-disable @typescript-eslint/require-await -- fake fetch is async by contract */
import { describe, expect, it } from 'vitest';
import type { FetchFn } from './guard.js';
import { createApp } from './app.js';
import { memoryKv } from './kv.js';
import type { JobEnv } from './scan-job.js';
import { stepFinalize, stepPlan } from './scan-job.js';

const SHA = 'c'.repeat(40);
const ID = '11111111-1111-4111-8111-111111111111';

const github =
  (over: { status?: number; priv?: boolean } = {}): FetchFn =>
  async (url) => {
    const p = new URL(url).pathname;
    if (over.status) return new Response('', { status: over.status });
    if (p === '/repos/o/r')
      return Response.json({ private: over.priv === true, default_branch: 'main' });
    if (p.includes('/commits/')) return Response.json({ sha: SHA });
    if (p.includes('/git/trees/'))
      return Response.json({ tree: [{ path: 'a.md', type: 'blob', size: 30 }] });
    if (p.includes('/contents/')) return new Response('[x](https://x.example.com/p)\n');
    return new Response('', { status: 404 });
  };

function setup(fetch: FetchFn = github(), rate = { perMinute: 3, perHour: 20 }) {
  const kv = memoryKv();
  const env: JobEnv = { kv, fetch, plan: 'free', githubToken: 'ghp_tokensecret' };
  const started: string[] = [];
  const app = createApp({
    env: () => env,
    start: async (id) => void started.push(id),
    newId: () => ID,
    rateLimits: rate,
  });
  return { app, env, kv, started };
}
const post = (app: ReturnType<typeof setup>['app'], body: unknown, ip = '9.9.9.9') =>
  app.request('/api/scan', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
  });

describe('POST /api/scan', () => {
  it('starts a job and returns its id', async () => {
    const s = setup();
    const res = await post(s.app, { repo: 'o/r' });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ jobId: ID });
    expect(s.started).toEqual([ID]);
    expect(await s.kv.get(`job:${ID}`)).toContain(SHA);
  });

  it('accepts a full URL with a ref and a subdirectory', async () => {
    const s = setup();
    const res = await post(s.app, {
      repo: 'https://github.com/o/r/tree/dev',
      subdirectory: '/docs/',
    });
    expect(res.status).toBe(202);
    const meta = JSON.parse((await s.kv.get(`job:${ID}`)) as string) as {
      ref: string;
      subdirectory: string;
    };
    expect(meta.subdirectory).toBe('docs');
    expect(meta.ref).toBe('dev');
  });

  it.each([
    ['not a repo', { repo: 'nonsense' }],
    ['another host', { repo: 'https://gitlab.com/o/r' }],
    ['a missing field', {}],
    ['a non-string', { repo: 42 }],
  ])('rejects %s as not_github, with advice about the CLI', async (_n, body) => {
    const s = setup();
    const res = await post(s.app, body);
    expect(res.status).toBe(400);
    const j = (await res.json()) as { error: string; message: string };
    expect(j.error).toBe('not_github');
    // Names the other hosts and gives a command that works (not npx: the CLI is not on npm).
    expect(j.message).toMatch(/GitLab, Bitbucket, other git hosts/);
    expect(j.message).toContain('pnpm necro scan');
    expect(j.message).not.toContain('npx');
    expect(s.started).toEqual([]);
  });

  it('rejects malformed JSON and a traversal subdirectory', async () => {
    const s = setup();
    expect((await post(s.app, '{nope')).status).toBe(400);
    expect((await post(s.app, { repo: 'o/r', subdirectory: '../etc' })).status).toBe(400);
    expect((await post(s.app, { repo: 'o/r', subdirectory: 'a/../../b' })).status).toBe(400);
  });

  it('answers 404 for a missing or private repository, without saying which, and suggests the CLI', async () => {
    for (const f of [github({ status: 404 }), github({ priv: true })]) {
      const res = await post(setup(f).app, { repo: 'o/r' });
      expect(res.status).toBe(404);
      const j = (await res.json()) as { error: string; message: string };
      expect(j.error).toBe('repo_not_found');
      expect(j.message).toMatch(/private/);
      expect(j.message).toMatch(/necro scan/);
    }
  });

  it('maps GitHub rate limiting to 503 and other failures to 502', async () => {
    expect((await post(setup(github({ status: 403 })).app, { repo: 'o/r' })).status).toBe(503);
    expect((await post(setup(github({ status: 500 })).app, { repo: 'o/r' })).status).toBe(502);
  });

  it('rate limits per IP with Retry-After, and does not start a job', async () => {
    const s = setup(github(), { perMinute: 2, perHour: 20 });
    expect((await post(s.app, { repo: 'o/r' })).status).toBe(202);
    expect((await post(s.app, { repo: 'o/r' })).status).toBe(202);
    const res = await post(s.app, { repo: 'o/r' });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await res.json()) as { error: string }).error).toBe('rate_limited');
    expect(s.started).toHaveLength(2);
    expect((await post(s.app, { repo: 'o/r' }, '8.8.8.8')).status).toBe(202);
  });

  it('counts malformed requests against the limit too', async () => {
    const s = setup(github(), { perMinute: 2, perHour: 20 });
    await post(s.app, { repo: 'nope' });
    await post(s.app, { repo: 'nope' });
    expect((await post(s.app, { repo: 'o/r' })).status).toBe(429);
  });

  it('never echoes the server token or internal errors', async () => {
    const boom: FetchFn = async () => {
      throw new Error('connect failed with ghp_tokensecret');
    };
    const res = await post(setup(boom).app, { repo: 'o/r' });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('ghp_tokensecret');
  });
});

describe('GET /api/scan/:id', () => {
  it('returns status and the report once planned and finalized', async () => {
    const s = setup();
    await post(s.app, { repo: 'o/r' });
    await stepPlan(s.env, ID);
    let res = await s.app.request(`/api/scan/${ID}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(((await res.json()) as { job: { stage: string } }).job.stage).toBe('scan');
    await stepFinalize(s.env, ID);
    res = await s.app.request(`/api/scan/${ID}`);
    const j = (await res.json()) as { job: { status: string }; report: { complete: boolean } };
    expect(j.job.status).toBe('done');
    expect(j.report.complete).toBe(true);
  });

  it('404s on an unknown id and on a malformed one without touching KV', async () => {
    const s = setup();
    expect((await s.app.request(`/api/scan/${ID}`)).status).toBe(404);
    expect((await s.app.request('/api/scan/..%2Fsecret')).status).toBe(404);
    expect((await s.app.request('/api/scan/not-a-uuid')).status).toBe(404);
  });

  it('never contains file contents or credentials', async () => {
    const s = setup();
    await post(s.app, { repo: 'o/r' });
    await stepPlan(s.env, ID);
    const body = await (await s.app.request(`/api/scan/${ID}`)).text();
    expect(body).not.toContain('ghp_tokensecret');
    expect(body).not.toContain('x.example.com/p)');
  });
});

describe('GET /api/scan/:id/patch', () => {
  it('is 409 until the scan finishes, and 404 for an unknown job', async () => {
    const s = setup();
    await post(s.app, { repo: 'o/r' });
    expect((await s.app.request(`/api/scan/${ID}/patch`)).status).toBe(409);
    expect((await s.app.request('/api/scan/bad/patch')).status).toBe(404);
  });

  it('serves an attachment once finished, even when there is nothing to fix', async () => {
    const s = setup();
    await post(s.app, { repo: 'o/r' });
    await stepPlan(s.env, ID);
    await stepFinalize(s.env, ID);
    const res = await s.app.request(`/api/scan/${ID}/patch`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('link-necromancer.patch');
  });
});

describe('health', () => {
  it('answers', async () => {
    expect(await (await setup().app.request('/api/health')).json()).toEqual({ ok: true });
  });
});
