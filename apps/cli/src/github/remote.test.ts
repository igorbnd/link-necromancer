import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseGitHubRemote, resolveRepo, type RepoClient } from './remote.js';

const ok = (branch: string): RepoClient => ({
  repos: { get: () => Promise.resolve({ data: { default_branch: branch } }) },
});

describe('parseGitHubRemote', () => {
  it.each([
    'https://github.com/acme/widgets',
    'https://github.com/acme/widgets.git',
    'https://github.com/acme/widgets/',
    'git@github.com:acme/widgets.git',
    'git@github.com:acme/widgets',
    'ssh://git@github.com/acme/widgets.git',
    'ssh://git@github.com:22/acme/widgets.git',
    'https://x-access-token:ghp_SECRET@github.com/acme/widgets.git',
  ])('parses %s', (url) => {
    expect(parseGitHubRemote(url)).toEqual({ ok: true, ref: { owner: 'acme', repo: 'widgets' } });
  });

  it('rejects other hosts and malformed URLs', () => {
    expect(parseGitHubRemote('https://gitlab.com/a/b.git')).toMatchObject({ reason: 'not-github' });
    expect(parseGitHubRemote('git@bitbucket.org:a/b.git')).toMatchObject({ reason: 'not-github' });
    expect(parseGitHubRemote('https://github.com/acme')).toMatchObject({ reason: 'invalid' });
    expect(parseGitHubRemote('/local/path')).toMatchObject({ reason: 'invalid' });
    expect(parseGitHubRemote('https://github.com.evil.example/a/b')).toMatchObject({
      reason: 'not-github',
    });
  });

  it('property: a parsed ref never contains userinfo and round-trips', () => {
    const seg = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/);
    fc.assert(
      fc.property(seg, seg, fc.boolean(), seg, (owner, repo, git, secret) => {
        const r = parseGitHubRemote(
          `https://u:${secret}@github.com/${owner}/${repo}${git ? '.git' : ''}`,
        );
        expect(r).toEqual({ ok: true, ref: { owner, repo } });
      }),
    );
  });
});

describe('resolveRepo', () => {
  it('returns owner, repo and the API default branch', async () => {
    const r = await resolveRepo({
      remoteUrl: 'git@github.com:acme/widgets.git',
      client: ok('trunk'),
    });
    expect(r).toEqual({ ok: true, owner: 'acme', repo: 'widgets', defaultBranch: 'trunk' });
  });

  it('non-GitHub remote is exit 2 naming the non-goal, without credentials, and no API call', async () => {
    let calls = 0;
    const client: RepoClient = {
      repos: {
        get: () => {
          calls += 1;
          return Promise.resolve({ data: { default_branch: 'main' } });
        },
      },
    };
    const r = await resolveRepo({ remoteUrl: 'https://u:SECRET@gitlab.com/a/b.git', client });
    expect(r).toMatchObject({ ok: false, exitCode: 2 });
    if (r.ok) throw new Error('unreachable');
    expect(r.message).toContain('non-goal');
    expect(r.message).toContain('gitlab.com');
    expect(r.message).not.toContain('SECRET');
    expect(calls).toBe(0);
  });

  it('missing remote and invalid URL are exit 2 results', async () => {
    expect(await resolveRepo({ remoteUrl: undefined, client: ok('main') })).toMatchObject({
      ok: false,
      exitCode: 2,
    });
    expect(await resolveRepo({ remoteUrl: 'nonsense', client: ok('main') })).toMatchObject({
      ok: false,
      exitCode: 2,
    });
  });

  it('API failure is an exit 2 result with status and no secrets', async () => {
    const client: RepoClient = {
      repos: {
        get: () => {
          return Promise.reject(
            Object.assign(new Error('Bad credentials ghp_SECRET'), { status: 404 }),
          );
        },
      },
    };
    const r = await resolveRepo({ remoteUrl: 'https://github.com/a/b', client });
    expect(r).toMatchObject({ ok: false, exitCode: 2 });
    if (r.ok) throw new Error('unreachable');
    expect(r.message).toContain('HTTP 404');
    expect(r.message).not.toContain('ghp_SECRET');
  });
});
