/* eslint-disable @typescript-eslint/require-await -- test doubles implement async interfaces */
import { describe, expect, it } from 'vitest';
import type { FetchFn } from './guard.js';
import { memoryKv } from './kv.js';
import { describeError, runScan, type StepRunner } from './run.js';
import { CAPS, createJob, getMeta, type JobEnv } from './scan-job.js';

const SHA = 'c'.repeat(40);
const FREE_SUBREQUESTS = 50;

/**
 * A model of the free plan that wrangler dev does not enforce: an invocation gets 50 external
 * subrequests, consecutive steps share one invocation, and a sleep starts a fresh one. Past the
 * limit `fetch` throws, the way workerd does.
 */
function freePlanRuntime(files: Record<string, string>) {
  const perInvocation: number[] = [0];
  const fetch: FetchFn = async (input) => {
    const i = perInvocation.length - 1;
    perInvocation[i] = (perInvocation[i] ?? 0) + 1;
    if ((perInvocation[i] ?? 0) > FREE_SUBREQUESTS) throw new Error('Too many subrequests.');
    const u = new URL(input);
    if (u.hostname === 'api.github.com') {
      if (u.pathname === '/repos/o/r')
        return Response.json({ private: false, default_branch: 'main' });
      if (u.pathname === '/repos/o/r/commits/main') return Response.json({ sha: SHA });
      if (u.pathname.includes('/git/trees/'))
        return Response.json({
          tree: Object.entries(files).map(([path, t]) => ({ path, type: 'blob', size: t.length })),
        });
      const m = /\/contents\/(.+)$/.exec(u.pathname);
      const f = m ? files[decodeURIComponent(m[1] as string)] : undefined;
      return f === undefined ? new Response('', { status: 404 }) : new Response(f);
    }
    if (u.pathname.endsWith('/models'))
      return Response.json({ object: 'list', data: [{ id: 'fast' }, { id: 'strong' }] });
    return new Response('gone', { status: 404 });
  };
  const step: StepRunner = {
    do: async <T>(_name: string, a: unknown, b?: () => Promise<T>): Promise<T> =>
      (b ?? (a as () => Promise<T>))(),
    sleep: async () => {
      perInvocation.push(0);
    },
  };
  return { fetch, step, perInvocation };
}

describe('runScan on the free plan', () => {
  it('keeps every invocation within 50 subrequests for a repo with more Markdown files than the cap', async () => {
    // Shaped like this repository: 52 Markdown files, links spread across them.
    const files = Object.fromEntries(
      Array.from({ length: 52 }, (_, i) => [
        `docs/f${String(i).padStart(2, '0')}.md`,
        `[l${i}](https://h${i}.example.com/page)`,
      ]),
    );
    const rt = freePlanRuntime(files);
    const env: JobEnv = {
      kv: memoryKv(),
      fetch: rt.fetch,
      plan: 'free',
      nebiusApiKey: 'test-key',
      classifierModel: 'fast',
      verifierModel: 'strong',
    };
    await createJob(env, { owner: 'o', repo: 'r' }, 'j');
    rt.perInvocation.push(0); // the workflow runs in its own invocation, not the POST's
    await runScan(env, 'j', rt.step);

    const meta = await getMeta(env, 'j');
    expect(meta?.error).toBeUndefined();
    expect(meta?.status).toBe('done');
    expect(meta?.partial?.join(' ')).toMatch(
      new RegExp(`first ${CAPS.free.maxFiles} of 52 Markdown files`),
    );
    expect(Math.max(...rt.perInvocation)).toBeLessThanOrEqual(FREE_SUBREQUESTS);
  });

  it('records the cause behind an SDK "Connection error."', () => {
    const err = new Error('Connection error.', { cause: new Error('Too many subrequests.') });
    expect(describeError(err)).toBe('Connection error. Cause: Too many subrequests.');
  });
});
