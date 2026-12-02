/**
 * The HTTP API (graveyard-dashboard task 4): a Hono app with no Workers imports, so tests drive
 * it with `app.request()`. The entry point (`index.ts`) supplies the bindings.
 *
 *   POST /api/scan             start a job, return its id
 *   GET  /api/scan/:id         status plus the report so far
 *   GET  /api/scan/:id/patch   the fixes as a unified diff
 *
 * Responses never carry credentials or file contents (requirements 3.1, 3.5).
 */
import { Hono } from 'hono';
import { GithubError, parseRepoInput } from './github-fs.js';
import { checkRate, clientIp, DEFAULT_RATE_LIMITS, type RateLimits } from './ratelimit.js';
import { createJob, jobPatch, jobView, type JobEnv } from './scan-job.js';

export interface AppDeps {
  /** Build the per-request job environment from the Worker's bindings. */
  readonly env: () => JobEnv;
  /** Start the Workflow instance for a job. */
  readonly start: (id: string) => Promise<void>;
  readonly newId?: () => string;
  readonly rateLimits?: RateLimits;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SUBDIR = /^[A-Za-z0-9._\-/]{1,200}$/;

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.post('/api/scan', async (c) => {
    const env = deps.env();

    const rate = await checkRate(
      env.kv,
      clientIp(c.req.raw.headers),
      deps.rateLimits ?? DEFAULT_RATE_LIMITS,
    );
    if (!rate.ok) {
      c.header('Retry-After', String(rate.retryAfterSeconds));
      return c.json(
        {
          error: 'rate_limited',
          message: `Too many scans. Try again in ${rate.retryAfterSeconds} seconds.`,
          retryAfterSeconds: rate.retryAfterSeconds,
        },
        429,
      );
    }

    let body: { repo?: unknown; ref?: unknown; subdirectory?: unknown };
    try {
      body = await c.req.json<typeof body>();
    } catch {
      return c.json(
        { error: 'bad_request', message: 'Send a JSON body with a "repo" field.' },
        400,
      );
    }
    const repo = typeof body.repo === 'string' ? parseRepoInput(body.repo) : undefined;
    if (!repo) {
      return c.json(
        {
          error: 'not_github',
          message:
            'Enter a public GitHub repository as owner/repo or a github.com URL. For GitLab, Bitbucket, other git hosts or private repositories, run the command-line tool on a local clone (pnpm necro scan path/to/repo).',
        },
        400,
      );
    }
    const ref = typeof body.ref === 'string' && body.ref.trim() !== '' ? body.ref.trim() : repo.ref;
    const subdirectory =
      typeof body.subdirectory === 'string'
        ? body.subdirectory.trim().replace(/^\/+|\/+$/g, '')
        : '';
    if (subdirectory && (!SUBDIR.test(subdirectory) || subdirectory.split('/').includes('..'))) {
      return c.json(
        { error: 'bad_request', message: 'The subdirectory is not a valid path.' },
        400,
      );
    }

    const id = (deps.newId ?? (() => crypto.randomUUID()))();
    try {
      await createJob(
        env,
        { ...repo, ...(ref ? { ref } : {}), ...(subdirectory ? { subdirectory } : {}) },
        id,
      );
    } catch (err) {
      if (err instanceof GithubError) {
        const status = err.status === 404 ? 404 : err.status === 429 ? 503 : 502;
        return c.json(
          {
            error: err.status === 404 ? 'repo_not_found' : 'github_error',
            message:
              err.status === 404
                ? 'That repository or ref was not found, or it is private. For private repositories, run the command-line tool on a local clone (pnpm necro scan path/to/repo).'
                : err.message,
          },
          status,
        );
      }
      throw err;
    }
    await deps.start(id);
    return c.json({ jobId: id }, 202);
  });

  app.get('/api/scan/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: 'not_found', message: 'No such scan.' }, 404);
    const view = await jobView(deps.env(), id);
    if (!view)
      return c.json(
        { error: 'not_found', message: 'No such scan. Results are kept for 24 hours.' },
        404,
      );
    c.header('Cache-Control', 'no-store');
    return c.json(view);
  });

  app.get('/api/scan/:id/patch', async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.json({ error: 'not_found', message: 'No such scan.' }, 404);
    const patch = await jobPatch(deps.env(), id);
    if (patch === undefined)
      return c.json({ error: 'not_ready', message: 'The scan has not finished.' }, 409);
    return new Response(patch, {
      headers: {
        'Content-Type': 'text/x-diff; charset=utf-8',
        'Content-Disposition': 'attachment; filename="link-necromancer.patch"',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.onError((err, c) => {
    // The message is generic on purpose: internals and provider errors can hold secrets.
    void err;
    return c.json({ error: 'internal', message: 'Something went wrong. Try again.' }, 500);
  });

  return app;
}
