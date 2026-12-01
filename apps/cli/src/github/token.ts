/**
 * Token presence and scope check for `--pr` (necro-cli requirement 4.1).
 *
 * The token is read from the injected environment only and is never placed in a result or message.
 * Expected conditions are results with `exitCode: 2`, never exceptions.
 *
 * What can be verified, stated honestly:
 * - Classic tokens (`ghp_`) send `X-OAuth-Scopes`. `repo` covers everything needed; `public_repo`
 *   covers public repositories only.
 * - Fine-grained tokens send no scope header. The cheapest signal is the repository's
 *   `permissions.push` for the token's user, which shows write access to contents. It does NOT show
 *   whether the token holds `pull-requests: write`; that can only fail when the PR is opened.
 */
import { ExitCode } from '../exit.js';

export const TOKEN_ENV_VAR = 'GITHUB_TOKEN';
export const REQUIRED_PERMISSIONS = 'contents: write and pull-requests: write';

/** The one Octokit method this module needs, so tests inject a plain object. */
export interface TokenCheckClient {
  readonly repos: {
    get(params: { owner: string; repo: string }): Promise<{
      readonly headers: Readonly<Record<string, string | number | undefined>>;
      readonly data: {
        readonly private?: boolean;
        readonly permissions?: { readonly push?: boolean };
      };
    }>;
  };
}

export type TokenKind = 'classic' | 'fine-grained';

export interface TokenOk {
  readonly ok: true;
  readonly kind: TokenKind;
  /** What the check could not establish. Empty when nothing is left unverified. */
  readonly caveats: readonly string[];
}

export interface TokenError {
  readonly ok: false;
  readonly exitCode: typeof ExitCode.ConfigError;
  readonly message: string;
}

export type TokenCheckResult = TokenOk | TokenError;

const fail = (message: string): TokenError => ({
  ok: false,
  exitCode: ExitCode.ConfigError,
  message,
});

/** Returns the token when set and non-blank. Callers pass it to the client, never to output. */
export function readToken(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const value = env[TOKEN_ENV_VAR]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

export function missingTokenError(): TokenError {
  return fail(
    `necro: --pr needs ${TOKEN_ENV_VAR}, which is not set. Create a token with ${REQUIRED_PERMISSIONS} ` +
      `(fine-grained), or the "repo" scope (classic), and export it as ${TOKEN_ENV_VAR}.`,
  );
}

function parseScopes(header: string | number | undefined): string[] | undefined {
  if (header === undefined) return undefined;
  return String(header)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

export async function checkToken(options: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly owner: string;
  readonly repo: string;
  /** Built by the caller with the token from `readToken`. */
  readonly client: TokenCheckClient;
}): Promise<TokenCheckResult> {
  if (readToken(options.env) === undefined) return missingTokenError();
  const { owner, repo } = options;

  let response: Awaited<ReturnType<TokenCheckClient['repos']['get']>>;
  try {
    response = await options.client.repos.get({ owner, repo });
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    if (status === 401) {
      return fail(
        `necro: GitHub rejected ${TOKEN_ENV_VAR} (HTTP 401): it is invalid, expired or revoked. ` +
          `A new token needs ${REQUIRED_PERMISSIONS}.`,
      );
    }
    if (status === 403 || status === 404) {
      return fail(
        `necro: ${TOKEN_ENV_VAR} cannot access ${owner}/${repo} (HTTP ${status}). The token needs ` +
          `${REQUIRED_PERMISSIONS} on that repository.`,
      );
    }
    const detail = typeof status === 'number' ? ` (HTTP ${status})` : '';
    return fail(`necro: could not check ${TOKEN_ENV_VAR} against ${owner}/${repo}${detail}`);
  }

  const headers = Object.fromEntries(
    Object.entries(response.headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const scopes = parseScopes(headers['x-oauth-scopes']);

  if (scopes !== undefined) {
    const isPrivate = response.data.private !== false;
    if (scopes.includes('repo') || (scopes.includes('public_repo') && !isPrivate)) {
      return { ok: true, kind: 'classic', caveats: [] };
    }
    const needed = isPrivate ? 'the "repo" scope' : 'the "repo" or "public_repo" scope';
    const have = scopes.length === 0 ? 'no scopes' : `scopes: ${scopes.join(', ')}`;
    return fail(
      `necro: ${TOKEN_ENV_VAR} lacks permission to write to ${owner}/${repo} (${have}). ` +
        `A classic token needs ${needed}.`,
    );
  }

  if (response.data.permissions?.push !== true) {
    return fail(
      `necro: ${TOKEN_ENV_VAR} has no write access to ${owner}/${repo}. A fine-grained token needs ` +
        `${REQUIRED_PERMISSIONS} on that repository.`,
    );
  }
  return {
    ok: true,
    kind: 'fine-grained',
    caveats: [
      'fine-grained tokens do not expose their permissions: write access to contents was confirmed, ' +
        'but pull-requests: write could not be checked and will only fail when the PR is opened',
    ],
  };
}
