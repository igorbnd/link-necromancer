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
 * Seams left for later tasks: 4.5 (create-or-update an open PR) replaces `createPullRequest`;
 * 4.6 (closed-PR suffix) retries with another `branch`, driven by the `ref-exists` failure kind;
 * 4.10 (ref race, 422 retry) wraps `openPullRequest` and uses `failure.status`.
 */
import { ExitCode } from '../exit.js';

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
        tree: ReadonlyArray<{ path?: string; mode?: string; type?: string }>;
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
  };
  readonly pulls: {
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
}

export type PrStep = 'base-ref' | 'base-tree' | 'blob' | 'tree' | 'commit' | 'ref' | 'pull-request';

export type PrFailureKind =
  | 'api-error'
  /** `refs/heads/<branch>` already exists. Seam for 4.5 and 4.6. */
  | 'ref-exists'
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
  readonly commitSha: string;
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

function apiFailure(step: PrStep, what: string, error: unknown): PrFailure {
  const status = statusOf(error);
  return failure(step, 'api-error', `${what} failed${status ? ` (HTTP ${status})` : ''}`, status);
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
    return apiFailure('base-tree', 'reading the base commit', error);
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
    return apiFailure('base-tree', 'reading the base tree', error);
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
      const blob = await client.git.createBlob({
        owner,
        repo,
        content: Buffer.from(file.content).toString('base64'),
        encoding: 'base64',
      });
      entries.push({
        path: file.path,
        mode: mode as '100644' | '100755',
        type: 'blob',
        sha: blob.data.sha,
      });
    } catch (error) {
      return apiFailure('blob', `uploading ${file.path}`, error);
    }
  }

  let treeSha: string;
  try {
    treeSha = (await client.git.createTree({ owner, repo, base_tree: baseTreeSha, tree: entries }))
      .data.sha;
  } catch (error) {
    return apiFailure('tree', 'creating the tree', error);
  }

  try {
    const commit = await client.git.createCommit({
      owner,
      repo,
      message: input.commitMessage,
      tree: treeSha,
      parents: [baseCommitSha],
    });
    return { commitSha: commit.data.sha };
  } catch (error) {
    return apiFailure('commit', 'creating the commit', error);
  }
}

/** Step 6, plain create path. 4.5 replaces this with create-or-update. */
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
    return apiFailure('pull-request', 'opening the pull request', error);
  }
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
    return apiFailure('base-ref', `reading branch ${input.base}`, error);
  }

  // Steps 2-4.
  const built = await buildCommit(client, input, baseCommitSha);
  if ('ok' in built) return built;

  // Step 5: create the branch. An existing branch is reported, not overwritten (4.5, 4.6).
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
      return failure('ref', 'ref-exists', `branch ${input.branch} already exists`, status);
    }
    return apiFailure('ref', `creating branch ${input.branch}`, error);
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
  };
}
