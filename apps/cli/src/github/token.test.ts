import { describe, expect, it } from 'vitest';
import { checkToken, readToken, type TokenCheckClient } from './token.js';

const SECRET = 'ghp_SECRETSECRETSECRET';
const env = { GITHUB_TOKEN: SECRET };

function client(
  headers: Record<string, string>,
  data: { private?: boolean; permissions?: { push?: boolean } } = {},
): TokenCheckClient {
  return { repos: { get: () => Promise.resolve({ headers, data }) } };
}
const failing = (status?: number): TokenCheckClient => ({
  repos: {
    get: () =>
      Promise.reject(
        Object.assign(new Error(`boom ${SECRET}`), status === undefined ? {} : { status }),
      ),
  },
});
const run = (c: TokenCheckClient, e: Record<string, string | undefined> = env) =>
  checkToken({ env: e, owner: 'o', repo: 'r', client: c });

describe('readToken', () => {
  it('treats blank as absent', () => {
    expect(readToken({ GITHUB_TOKEN: '  ' })).toBeUndefined();
    expect(readToken({})).toBeUndefined();
    expect(readToken(env)).toBe(SECRET);
  });
});

describe('checkToken', () => {
  it('exits 2 naming the variable and permissions when absent', async () => {
    const r = await run(client({}), {});
    expect(r).toMatchObject({ ok: false, exitCode: 2 });
    if (!r.ok) {
      expect(r.message).toContain('GITHUB_TOKEN');
      expect(r.message).toContain('contents: write');
      expect(r.message).toContain('pull-requests: write');
    }
  });

  it('accepts a classic token with repo', async () => {
    expect(await run(client({ 'X-OAuth-Scopes': 'gist, repo' }, { private: true }))).toEqual({
      ok: true,
      kind: 'classic',
      caveats: [],
    });
  });

  it('accepts public_repo only for a public repository', async () => {
    const h = { 'x-oauth-scopes': 'public_repo' };
    expect((await run(client(h, { private: false }))).ok).toBe(true);
    const r = await run(client(h, { private: true }));
    expect(r.ok).toBe(false);
  });

  it('rejects a classic token with no scopes', async () => {
    const r = await run(client({ 'x-oauth-scopes': '' }));
    expect(r).toMatchObject({ ok: false, exitCode: 2 });
    if (!r.ok) expect(r.message).toContain('no scopes');
  });

  it('accepts a fine-grained token with push access and states the limit', async () => {
    const r = await run(client({}, { permissions: { push: true } }));
    expect(r).toMatchObject({ ok: true, kind: 'fine-grained' });
    if (r.ok) expect(r.caveats[0]).toContain('could not be checked');
  });

  it('rejects a fine-grained token without push access', async () => {
    const r = await run(client({}, { permissions: { push: false } }));
    expect(r).toMatchObject({ ok: false, exitCode: 2 });
  });

  it.each([401, 403, 404, 500, undefined])(
    'API failure %s is a result, never the token',
    async (s) => {
      const r = await run(failing(s));
      expect(r).toMatchObject({ ok: false, exitCode: 2 });
      if (!r.ok) expect(r.message).not.toContain(SECRET);
    },
  );

  it('never includes the token in any message', async () => {
    const results = await Promise.all([
      run(client({ 'x-oauth-scopes': 'gist' })),
      run(client({}, { permissions: {} })),
    ]);
    for (const r of results) if (!r.ok) expect(r.message).not.toContain(SECRET);
  });
});
