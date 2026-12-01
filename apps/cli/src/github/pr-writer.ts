/**
 * The GitHub PR writer (necro-cli requirement 4.4, design "GitHub PR writer" steps 1-6).
 *
 * blob -> tree -> commit -> ref -> PR, through an injected, narrow Octokit-like client. Nothing is
 * pushed from the local clone, so it works with no git write credentials. The result is one tree,
 * one commit and one PR.
 *
 * - Blobs carry the exact post-fix bytes, base64-encoded, so CRLF, BOMs and trailing bytes survive.
 * - Tree entries keep the file mode found in the base tree (an executable stays 100755).
 * - Expected conditions (missing ref, a file absent from the base tree, an API error) are results,
 *   never exceptions. Messages carry the step and HTTP status only, never a token or a response body.
 *
 * Create-or-update (4.5): an open PR on the computed branch (or, for auto-named branches, on a
 * `necro/fix-*` branch with the same edit-set hash from another day) is updated instead of
 * duplicated. Blob SHAs are computed locally (`git hash-object` rule), so an unchanged rerun reads
 * the branch and makes no mutating call, apart from a body PATCH when the body differs.
 * Mutating calls: createBlob, createTree, createCommit, createRef, updateRef, pulls.create,
 * pulls.update. Everything else is a read.
 *
 * Taken branch (4.8): when creating the computed branch fails because it exists and no open PR
 * uses it (closed, merged, or no PR at all), the same commit is pushed to the first free
 * `<branch>-2`, `-3`, ... (existence checked with getRef, cap `maxBranchSuffix`) and a new PR is
 * opened. An existing branch is never moved. A `--branch` override is not suffixed: it fails with
 * `ref-exists`. 4.10 (ref race, 422 retry) wraps `openPullRequest` and uses `failure.status`.
 */
import { createHash } from 'node:crypto';
import { ExitCode } from '../exit.js';
import { isAutoBranchForHash } from './branch.js';
import { bodiesEqual } from './pr-body.js';

export interface FileToWrite {
  /** Path relative to the repository root, with `/` separators. */
  readonly path: string;
  /** The complete post-fix bytes of the file. */
  readonly content: Uint8Array;
}

/** The Octokit REST methods the writer calls, as plain-object-friendly shapes. */
export interface PrWriterClient {
  readonly git: {
    getRef(p: {
      owner: string;
      repo: string;
      ref: string;
    }): Promise<{ data: { object: { sha: string } } }>;
    getCommit(p: {
      owner: string;
      repo: string;
      commit_sha: string;
    }): Promise<{ data: { tree: { sha: string } } }>;
    getTree(p: { owner: string; repo: string; tree_sha: string; recursive: 'true' }): Promise<{
      data: {
        truncated?: boolean;
        tree: ReadonlyArray<{ path?: string; mode?: string; type?: string; sha?: string }>;
      };
    }>;
    createBlob(p: {
      owner: string;
      repo: string;
      content: string;
      encoding: 'base64';
    }): Promise<{ data: { sha: string } }>;
    createTree(p: {
      owner: string;
      repo: string;
      base_tree: string;
      tree: Array<{
        path: string;
        mode: '100644' | '100755';
        type: 'blob';
        sha: string;
      }>;
    }): Promise<{ data: { sha: string } }>;
    createCommit(p: {
      owner: string;
      repo: string;
      message: string;
      tree: string;
      parents: string[];
    }): Promise<{ data: { sha: string } }>;
    createRef(p: {
      owner: string;
      repo: string;
      ref: string;
      sha: string;
    }): Promise<{ data: unknown }>;
    updateRef(p: {
      owner: string;
      repo: string;
      /** `heads/<branch>`, no `refs/` prefix. */
      ref: string;
      sha: string;
      force: boolean;
    }): Promise<{ data: unknown }>;
  };
  readonly pulls: {
    list(p: {
      owner: string;
      repo: string;
      state: 'open' | 'all';
      head?: string;
      sort: 'updated';
      direction: 'desc';
      per_page: number;
    }): Promise<{ data: ReadonlyArray<OpenPull> }>;
    update(p: {
      owner: string;
      repo: string;
      pull_number: number;
      body: string;
    }): Promise<{ data: unknown }>;
    create(p: {
      owner: string;
      repo: string;
      title: string;
      head: string;
      base: string;
      body: string;
    }): Promise<{ data: { html_url: string; number: number } }>;
  };
}

/** The fields of a listed pull request this module reads. */
export interface OpenPull {
  readonly number: number;
  readonly html_url: string;
  readonly body?: string | null;
  /** Present on listed PRs; absent in fixtures that only model open ones. */
  readonly state?: string;
  readonly merged_at?: string | null;
  readonly head: { readonly ref: string; readonly repo?: { readonly full_name: string } | null };
  readonly base: { readonly ref: string };
}

export interface PrWriterInput {
  readonly owner: string;
  readonly repo: string;
  /** Base branch the PR targets and the commit is built on. */
  readonly base: string;
  /** Branch to create, without the `refs/heads/` prefix. */
  readonly branch: string;
  readonly files: readonly FileToWrite[];
  readonly commitMessage: string;
  /** From `--pr-title`; a default is used when absent. */
  readonly title?: string | undefined;
  /** PR body markdown. Built by `pr-body.ts` (task 4.7). */
  readonly body: string;
  /**
   * Edit-set hash of an auto-named branch. When set and no open PR is on `branch`, an open PR from
   * `necro/fix-<any date>-<hash>` is updated instead. Leave unset for a `--branch` override.
   */
  readonly autoBranchHash?: string | undefined;
  /**
   * Highest numeric suffix tried (`-2` .. `-<n>`) when the computed branch is taken (4.8). Comes
   * from `deliver.maxBranchSuffix` in the resolved config; the default is documented there.
   */
  readonly maxBranchSuffix: number;
  /** The GitHub token. Only used to redact it from API messages; never sent anywhere here. */
  readonly token?: string | undefined;
}

export type PrStep =
  | 'find-pr'
  | 'branch-head'
  | 'update-ref'
  | 'base-ref'
  | 'base-tree'
  | 'blob'
  | 'tree'
  | 'commit'
  | 'ref'
  | 'suffix'
  | 'pull-request';

export type PrFailureKind =
  | 'api-error'
  /** The branch of an open PR has moved on and may not be overwritten (a `--branch` override). */
  | 'not-fast-forward'
  /** `refs/heads/<branch>` already exists and may not be reused (a `--branch` override). */
  | 'ref-exists'
  /** Every suffixed name up to `maxBranchSuffix` is taken. */
  | 'suffix-exhausted'
  /** A file to change is not a regular file in the base tree. */
  | 'unsupported-file';

export interface PrFailure {
  readonly ok: false;
  readonly exitCode: typeof ExitCode.InternalError;
  readonly step: PrStep;
  readonly kind: PrFailureKind;
  readonly status?: number;
  readonly message: string;
}

export interface PrSuccess {
  readonly ok: true;
  readonly url: string;
  readonly number: number;
  readonly branch: string;
  /** Head of the branch after the call: the new commit, or the unchanged head. */
  readonly commitSha: string;
  /** `created` a PR, `updated` an open one, or found it `unchanged` (identical content and body). */
  readonly action: 'created' | 'updated' | 'unchanged';
}

export type PrResult = PrSuccess | PrFailure;

export const DEFAULT_PR_TITLE = 'Resurrect dead links (Link Necromancer)';

const REGULAR_MODES = new Set(['100644', '100755']);

const statusOf = (error: unknown): number | undefined => {
  const s = (error as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : undefined;
};

function failure(step: PrStep, kind: PrFailureKind, message: string, status?: number): PrFailure {
  return {
    ok: false,
    exitCode: ExitCode.InternalError,
    step,
    kind,
    ...(status !== undefined ? { status } : {}),
    message: `necro: could not open the pull request (${step}): ${message}`,
  };
}

/** Longest API message kept in a failure, in characters. Not a user tunable: display only. */
export const MAX_API_MESSAGE_LENGTH = 200;

const TOKEN_PATTERNS = [
  /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g,
  /\b(?:Bearer|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/**
 * The API's own message, made safe to print: the token (exact value and GitHub token shapes) is
 * replaced, control characters and runs of whitespace collapse to one space, and the result is cut
 * to `MAX_API_MESSAGE_LENGTH`. Empty when the error carries no message.
 */
export function sanitizeApiMessage(error: unknown, token?: string): string {
  const raw = (error as { message?: unknown } | null)?.message;
  if (typeof raw !== 'string') return '';
  let text = raw;
  if (token !== undefined && token !== '') text = text.split(token).join('[redacted]');
  for (const pattern of TOKEN_PATTERNS) text = text.replace(pattern, '[redacted]');
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  text = text.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
  return text.length > MAX_API_MESSAGE_LENGTH
    ? `${text.slice(0, MAX_API_MESSAGE_LENGTH - 1)}…`
    : text;
}

function apiFailure(step: PrStep, what: string, error: unknown, token?: string): PrFailure {
  const status = statusOf(error);
  const detail = sanitizeApiMessage(error, token);
  return failure(
    step,
    'api-error',
    `${what} failed${status ? ` (HTTP ${status})` : ''}${detail ? `: ${detail}` : ''}`,
    status,
  );
}

/**
 * Run a blob, tree or commit call; on HTTP 422 only, run it once more. The calls are idempotent
 * object creations, so repeating one is safe. Any other status, or a second 422, is final.
 */
async function retryOn422<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (statusOf(error) !== 422) throw error;
    return call();
  }
}

/** Step 2-4: blobs, tree, commit. Returns the new commit SHA. */
async function buildCommit(
  client: PrWriterClient,
  input: PrWriterInput,
  baseCommitSha: string,
): Promise<{ commitSha: string } | PrFailure> {
  const { owner, repo } = input;

  let baseTreeSha: string;
  try {
    baseTreeSha = (await client.git.getCommit({ owner, repo, commit_sha: baseCommitSha })).data.tree
      .sha;
  } catch (error) {
    return apiFailure('base-tree', 'reading the base commit', error, input.token);
  }

  // Modes come from the base tree so an executable is not rewritten as 100644.
  const modes = new Map<string, string>();
  try {
    const tree = (
      await client.git.getTree({ owner, repo, tree_sha: baseTreeSha, recursive: 'true' })
    ).data;
    if (tree.truncated === true) {
      return failure(
        'base-tree',
        'api-error',
        'the base tree is too large for GitHub to list in full, so file modes cannot be preserved',
      );
    }
    for (const e of tree.tree) {
      if (e.type === 'blob' && e.path !== undefined && e.mode !== undefined) {
        modes.set(e.path, e.mode);
      }
    }
  } catch (error) {
    return apiFailure('base-tree', 'reading the base tree', error, input.token);
  }

  const entries: Array<{ path: string; mode: '100644' | '100755'; type: 'blob'; sha: string }> = [];
  for (const file of input.files) {
    const mode = modes.get(file.path);
    if (mode === undefined || !REGULAR_MODES.has(mode)) {
      return failure(
        'base-tree',
        'unsupported-file',
        mode === undefined
          ? `${file.path} is not in the ${input.base} tree (is it committed, and is the scan root the repository root?)`
          : `${file.path} is not a regular file in the ${input.base} tree (mode ${mode})`,
      );
    }
    try {
      const blob = await retryOn422(() =>
        client.git.createBlob({
          owner,
          repo,
          content: Buffer.from(file.content).toString('base64'),
          encoding: 'base64',
        }),
      );
      entries.push({
        path: file.path,
        mode: mode as '100644' | '100755',
        type: 'blob',
        sha: blob.data.sha,
      });
    } catch (error) {
      return apiFailure('blob', `uploading ${file.path}`, error, input.token);
    }
  }

  let treeSha: string;
  try {
    treeSha = (
      await retryOn422(() =>
        client.git.createTree({ owner, repo, base_tree: baseTreeSha, tree: entries }),
      )
    ).data.sha;
  } catch (error) {
    return apiFailure('tree', 'creating the tree', error, input.token);
  }

  try {
    const commit = await retryOn422(() =>
      client.git.createCommit({
        owner,
        repo,
        message: input.commitMessage,
        tree: treeSha,
        parents: [baseCommitSha],
      }),
    );
    return { commitSha: commit.data.sha };
  } catch (error) {
    return apiFailure('commit', 'creating the commit', error, input.token);
  }
}

/** Step 6, create path. */
async function createPullRequest(
  client: PrWriterClient,
  input: PrWriterInput,
): Promise<{ url: string; number: number } | PrFailure> {
  try {
    const pr = await client.pulls.create({
      owner: input.owner,
      repo: input.repo,
      title: input.title ?? DEFAULT_PR_TITLE,
      head: input.branch,
      base: input.base,
      body: input.body,
    });
    return { url: pr.data.html_url, number: pr.data.number };
  } catch (error) {
    return apiFailure('pull-request', 'opening the pull request', error, input.token);
  }
}

/** Git's blob id: sha1 of `blob <length>\0` followed by the bytes. No network, no mutation. */
export function gitBlobSha(content: Uint8Array): string {
  return createHash('sha1').update(`blob ${content.byteLength}\0`).update(content).digest('hex');
}

const LIST_PAGE_SIZE = 100;

/**
 * The open PR to update, if any: first one whose head is exactly `branch`, then (auto-named
 * branches only) an open same-repo PR into `base` whose head is `necro/fix-<date>-<hash>`.
 * Only the newest page of open PRs is searched on the second lookup.
 */
async function findOpenPull(
  client: PrWriterClient,
  input: PrWriterInput,
): Promise<OpenPull | undefined | PrFailure> {
  const { owner, repo } = input;
  const page = { owner, repo, state: 'open', sort: 'updated', direction: 'desc' } as const;
  try {
    const exact = await client.pulls.list({
      ...page,
      head: `${owner}:${input.branch}`,
      per_page: LIST_PAGE_SIZE,
    });
    const hit = exact.data.find((p) => p.head.ref === input.branch);
    if (hit !== undefined || input.autoBranchHash === undefined) return hit;
    const hash = input.autoBranchHash;
    const all = await client.pulls.list({ ...page, per_page: LIST_PAGE_SIZE });
    const sameRepo = `${owner}/${repo}`.toLowerCase();
    return all.data.find(
      (p) =>
        p.base.ref === input.base &&
        p.head.repo?.full_name.toLowerCase() === sameRepo &&
        isAutoBranchForHash(p.head.ref, hash),
    );
  } catch (error) {
    return apiFailure('find-pr', 'listing open pull requests', error, input.token);
  }
}

/** True when every file on the branch head already has exactly the new bytes. Read-only. */
async function branchHasContent(
  client: PrWriterClient,
  input: PrWriterInput,
  branch: string,
): Promise<{ headSha: string; same: boolean } | PrFailure> {
  const { owner, repo } = input;
  try {
    const headSha = (await client.git.getRef({ owner, repo, ref: `heads/${branch}` })).data.object
      .sha;
    const treeSha = (await client.git.getCommit({ owner, repo, commit_sha: headSha })).data.tree
      .sha;
    const tree = (await client.git.getTree({ owner, repo, tree_sha: treeSha, recursive: 'true' }))
      .data;
    if (tree.truncated === true) return { headSha, same: false };
    const onBranch = new Map<string, string | undefined>();
    for (const e of tree.tree)
      if (e.type === 'blob' && e.path !== undefined) onBranch.set(e.path, e.sha);
    const same = input.files.every((f) => onBranch.get(f.path) === gitBlobSha(f.content));
    return { headSha, same };
  } catch (error) {
    return apiFailure('branch-head', `reading branch ${branch}`, error, input.token);
  }
}

async function patchBody(
  client: PrWriterClient,
  input: PrWriterInput,
  pull: OpenPull,
): Promise<PrFailure | undefined> {
  // The run-timestamp footer line is ignored, so an unchanged rerun makes no PATCH.
  if (bodiesEqual(pull.body ?? '', input.body)) return undefined;
  try {
    await client.pulls.update({
      owner: input.owner,
      repo: input.repo,
      pull_number: pull.number,
      body: input.body,
    });
    return undefined;
  } catch (error) {
    return apiFailure('pull-request', 'updating the pull request body', error, input.token);
  }
}

/**
 * One `updateRef`. HTTP 409 (conflict), or 422 when `force` is set (a forced update has no
 * fast-forward rule, so a 422 there is a lost race), means another run moved the ref at the same
 * time: re-read the ref, then repeat the update once. Everything else is returned as it came.
 */
async function updateRefOnce(
  client: PrWriterClient,
  input: PrWriterInput,
  branch: string,
  sha: string,
  force: boolean,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  const { owner, repo } = input;
  const ref = `heads/${branch}`;
  try {
    await client.git.updateRef({ owner, repo, ref, sha, force });
    return { ok: true };
  } catch (error) {
    const status = statusOf(error);
    if (status !== 409 && !(force && status === 422)) return { ok: false, error };
  }
  try {
    await client.git.getRef({ owner, repo, ref });
  } catch (error) {
    return { ok: false, error };
  }
  try {
    await client.git.updateRef({ owner, repo, ref, sha, force });
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Move an existing branch to a fresh commit. The commit's parent is the current base, which is
 * normally not a descendant of the old head, so a plain update is rejected (422). Force is used
 * only for auto-named branches, which the tool owns. A `--branch` override may hold someone's
 * work, so it is reported as `not-fast-forward` instead.
 */
async function moveBranch(
  client: PrWriterClient,
  input: PrWriterInput,
  branch: string,
  sha: string,
): Promise<PrFailure | undefined> {
  const first = await updateRefOnce(client, input, branch, sha, false);
  if (first.ok) return undefined;
  if (statusOf(first.error) !== 422) {
    return apiFailure('update-ref', `updating branch ${branch}`, first.error, input.token);
  }
  if (input.autoBranchHash === undefined) {
    return failure(
      'update-ref',
      'not-fast-forward',
      `branch ${branch} has diverged and is not auto-named, so it was not overwritten; delete it or use another --branch`,
      422,
    );
  }
  const forced = await updateRefOnce(client, input, branch, sha, true);
  if (forced.ok) return undefined;
  return apiFailure('update-ref', `force-updating branch ${branch}`, forced.error, input.token);
}

async function updateExisting(
  client: PrWriterClient,
  input: PrWriterInput,
  pull: OpenPull,
  baseCommitSha: string,
): Promise<PrResult> {
  const branch = pull.head.ref;
  const current = await branchHasContent(client, input, branch);
  if ('ok' in current) return current;

  let commitSha = current.headSha;
  let action: 'updated' | 'unchanged' = 'unchanged';
  if (!current.same) {
    const built = await buildCommit(client, input, baseCommitSha);
    if ('ok' in built) return built;
    const moved = await moveBranch(client, input, branch, built.commitSha);
    if (moved !== undefined) return moved;
    commitSha = built.commitSha;
    action = 'updated';
  }
  const before = pull.body ?? '';
  const bodyFailure = await patchBody(client, input, pull);
  if (bodyFailure !== undefined) return bodyFailure;
  if (!bodiesEqual(before, input.body)) action = 'updated';
  return { ok: true, url: pull.html_url, number: pull.number, branch, commitSha, action };
}

/** Why the computed branch is taken, for the message. Only reads; failures degrade to `unknown`. */
async function describeTakenBranch(
  client: PrWriterClient,
  input: PrWriterInput,
): Promise<'open' | 'merged' | 'closed' | 'none'> {
  try {
    const all = await client.pulls.list({
      owner: input.owner,
      repo: input.repo,
      state: 'all',
      head: `${input.owner}:${input.branch}`,
      sort: 'updated',
      direction: 'desc',
      per_page: LIST_PAGE_SIZE,
    });
    const mine = all.data.filter((p) => p.head.ref === input.branch);
    if (mine.some((p) => p.state === 'open')) return 'open';
    if (mine.some((p) => p.merged_at != null)) return 'merged';
    return mine.length > 0 ? 'closed' : 'none';
  } catch {
    return 'none';
  }
}

/** 4.8: the computed branch is taken with no open PR. Same commit, first free suffixed name. */
async function openOnSuffixedBranch(
  client: PrWriterClient,
  input: PrWriterInput,
  commitSha: string,
): Promise<PrResult> {
  const { owner, repo } = input;
  // An open PR appearing between the lookup and now is a race; do not open a second one.
  if ((await describeTakenBranch(client, input)) === 'open') {
    return failure(
      'ref',
      'ref-exists',
      `branch ${input.branch} gained an open pull request while the run was in progress; rerun to update it`,
      422,
    );
  }
  for (let n = 2; n <= input.maxBranchSuffix; n++) {
    const candidate = `${input.branch}-${n}`;
    try {
      await client.git.getRef({ owner, repo, ref: `heads/${candidate}` });
      continue; // taken
    } catch (error) {
      const status = statusOf(error);
      if (status !== 404)
        return apiFailure('suffix', `checking branch ${candidate}`, error, input.token);
    }
    try {
      await client.git.createRef({ owner, repo, ref: `refs/heads/${candidate}`, sha: commitSha });
    } catch (error) {
      if (statusOf(error) === 422) continue; // created by someone else since the check
      return apiFailure('suffix', `creating branch ${candidate}`, error, input.token);
    }
    const pr = await createPullRequest(client, { ...input, branch: candidate });
    if ('ok' in pr) return pr;
    return {
      ok: true,
      url: pr.url,
      number: pr.number,
      branch: candidate,
      commitSha,
      action: 'created',
    };
  }
  return failure(
    'suffix',
    'suffix-exhausted',
    `branch ${input.branch} is taken and so is every name up to ${input.branch}-${input.maxBranchSuffix}; delete old necro branches or raise deliver.maxBranchSuffix`,
  );
}

export async function openPullRequest(
  client: PrWriterClient,
  input: PrWriterInput,
): Promise<PrResult> {
  const { owner, repo } = input;

  // Step 1: base SHA. The default-branch lookup (repos.get) happened in remote.ts.
  let baseCommitSha: string;
  try {
    baseCommitSha = (await client.git.getRef({ owner, repo, ref: `heads/${input.base}` })).data
      .object.sha;
  } catch (error) {
    return apiFailure('base-ref', `reading branch ${input.base}`, error, input.token);
  }

  // An open PR on the computed branch (or a same-hash one from another day) is updated (4.7).
  const existing = await findOpenPull(client, input);
  if (existing !== undefined && 'ok' in existing) return existing;
  if (existing !== undefined) return updateExisting(client, input, existing, baseCommitSha);

  // Steps 2-4.
  const built = await buildCommit(client, input, baseCommitSha);
  if ('ok' in built) return built;

  // Step 5: create the branch. An existing branch with no open PR is never overwritten (4.8).
  try {
    await client.git.createRef({
      owner,
      repo,
      ref: `refs/heads/${input.branch}`,
      sha: built.commitSha,
    });
  } catch (error) {
    const status = statusOf(error);
    if (status === 422) {
      if (input.autoBranchHash === undefined) {
        return failure(
          'ref',
          'ref-exists',
          `branch ${input.branch} already exists and has no open pull request; it was not reused, so delete it or pass another --branch`,
          status,
        );
      }
      return openOnSuffixedBranch(client, input, built.commitSha);
    }
    return apiFailure('ref', `creating branch ${input.branch}`, error, input.token);
  }

  // Step 6.
  const pr = await createPullRequest(client, input);
  if ('ok' in pr) return pr;
  return {
    ok: true,
    url: pr.url,
    number: pr.number,
    branch: input.branch,
    commitSha: built.commitSha,
    action: 'created',
  };
}
