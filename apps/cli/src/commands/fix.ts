/**
 * `necro fix` (necro-cli requirements 1.2, 6.2).
 *
 * Runs the same pipeline as `scan` (`runScan`, which calls `core.scan()` and prints the summary
 * and evidence), then applies the core edit set to the working tree through `fix/apply.ts`. The
 * edits come from core, so they are byte-exact with an expected-bytes guard.
 *
 * `--dry-run` prints the diff, `--patch <file>` writes it to a file; neither touches the tree.
 * `--print-pr-body` prints the PR body (`github/pr-body.ts`) after a local fix, for pasting by hand.
 * `--pr` opens a GitHub PR through the Octokit blob/tree/commit/ref sequence (`github/pr-writer.ts`).
 * Decision (task 4.4): `--pr` also applies the fixes to the working tree, as a plain `fix` does,
 * unless `--dry-run` (which wins: no write, no PR). The PR is opened first, so a failed PR leaves
 * the tree untouched and the run can simply be retried. `--pr` with `--patch` is refused (exit 2).
 * The dirty-tree guard (`fix/dirty-guard.ts`, requirement 6.1) runs after the scan and before any
 * write: a file that is both dirty in git and about to be edited refuses the run with exit 2,
 * unless `--allow-dirty`. Outside a git working tree there is no guard, and the run says so.
 */
import { ConfigError } from '@necro/core';
import type { Git, ResolvedConfig, RunReport } from '@necro/core';
import { nodeGit } from '@necro/core/node';
import { NOT_A_REPO_NOTICE, checkDirtyTree, renderDirtyRefusal } from '../fix/dirty-guard.js';
import { renderUnifiedDiff } from '../fix/diff.js';
import { writePatch } from '../fix/patch.js';
import { applyToTree, nodeTreeIo, planTree, selectEdits } from '../fix/apply.js';
import type { FixResult, TreeIo } from '../fix/apply.js';
import { createGitHubClient } from '../github/client.js';
import type { GitHubClient } from '../github/client.js';
import { readGitInfo } from '../github/git-info.js';
import type { GitInfo } from '../github/git-info.js';
import { editSetHash, resolveBranch, utcDate } from '../github/branch.js';
import { renderNeedsHumanSection, renderPrBody } from '../github/pr-body.js';
import { renderPrLine } from '../github/pr-line.js';
import { openPullRequest } from '../github/pr-writer.js';
import { resolveRepo } from '../github/remote.js';
import { checkToken, missingTokenError, readToken } from '../github/token.js';
import { FlagError, parseFixFlags } from '../flags.js';
import { ExitCode } from '../exit.js';
import type { CommandResult } from '../exit.js';
import { describeInternalError } from '../render/verbose.js';
import { createOutputRedactor } from '../redact.js';
import { resolveReportTargets, usesStdout } from '../report-files.js';
import { runScan } from './scan.js';
import type { ScanCommandDeps } from './scan.js';

export interface FixCommandDeps extends ScanCommandDeps {
  /** Injected for tests; defaults to the real file system. */
  readonly treeIo?: TreeIo;
  /** Injected for tests; defaults to the Node git adapter over the scanned root. */
  readonly git?: Pick<Git, 'dirtyFiles'>;
  /** Injected for tests; defaults to the real Octokit. */
  readonly githubClient?: (token: string) => GitHubClient;
  /** Injected for tests; defaults to `git remote get-url origin` and `rev-parse --show-prefix`. */
  readonly gitInfo?: (root: string) => Promise<GitInfo>;
  /** Injected for tests; defaults to the system clock. */
  readonly now?: () => Date;
}

export function renderFixResult(result: FixResult, options: { readonly edits: number }): string {
  const lines = [
    `Applied ${options.edits} fix${options.edits === 1 ? '' : 'es'} to ${result.changed.length} file${result.changed.length === 1 ? '' : 's'}.`,
  ];
  for (const o of result.outcomes) {
    const detail = o.note ? `: ${o.note}` : '';
    lines.push(`  ${o.status.padEnd(15)} ${o.file}${detail}`);
  }
  return lines.join('\n');
}

export async function runFix(
  pathArg: string | undefined,
  rawFlags: unknown,
  deps: FixCommandDeps,
): Promise<CommandResult> {
  let flags;
  try {
    flags = parseFixFlags(rawFlags);
  } catch (error) {
    if (error instanceof FlagError) {
      deps.stderr(`necro: ${error.message}\n`);
      return { exitCode: ExitCode.ConfigError };
    }
    throw error;
  }
  let token: string | undefined;
  if (flags.pr) {
    if (flags.patch !== undefined) {
      deps.stderr('necro: --pr and --patch cannot be combined; choose one\n');
      return { exitCode: ExitCode.ConfigError };
    }
    // Fail before the scan: a missing token should not cost a full run.
    token = readToken(deps.env);
    if (token === undefined && !flags.dryRun) {
      deps.stderr(`${missingTokenError().message}\n`);
      return { exitCode: ExitCode.ConfigError };
    }
  }

  let captured: { report: RunReport; config: ResolvedConfig; root: string } | undefined;
  const scanned = await runScan(pathArg, rawFlags, {
    ...deps,
    onReport: (report, f, context) => {
      captured = { report, ...context };
      deps.onReport?.(report, f, context);
    },
  });
  // No report means the run never got going; a config or internal error means do not write.
  if (!captured) return scanned;
  if (scanned.exitCode === ExitCode.ConfigError || scanned.exitCode === ExitCode.InternalError) {
    return scanned;
  }

  try {
    const edits = selectEdits(captured.report, captured.config.verify.confidenceThreshold);
    const toStderr = usesStdout(resolveReportTargets(flags));
    const out = toStderr ? deps.stderr : (deps.stdout ?? deps.stderr);
    if (flags.dryRun) {
      if (flags.pr)
        deps.stderr('necro: --dry-run given with --pr; no pull request will be opened\n');
      // No guard: nothing is written, so a dirty file cannot be clobbered.
      const plan = await planTree({ root: captured.root, edits }, deps.treeIo ?? nodeTreeIo);
      const diff = renderUnifiedDiff(plan.changes);
      if (diff !== '') out(diff);
      for (const o of plan.outcomes) {
        deps.stderr(`necro: ${o.status} ${o.file}${o.note ? `: ${o.note}` : ''}\n`);
      }
      out(
        `Dry run: ${edits.length} fix${edits.length === 1 ? '' : 'es'} would change ${plan.changes.length} file${plan.changes.length === 1 ? '' : 's'}. Nothing was written.\n`,
      );
      return scanned;
    }
    if (flags.patch !== undefined) {
      // Like --dry-run: nothing in the tree is written, so no dirty guard. `git apply` is the
      // check at apply time.
      const patch = await writePatch(
        { root: captured.root, edits, target: flags.patch },
        { cwd: deps.cwd, ...(deps.treeIo ? { treeIo: deps.treeIo } : {}) },
      );
      for (const o of patch.outcomes) {
        deps.stderr(`necro: ${o.status} ${o.file}${o.note ? `: ${o.note}` : ''}\n`);
      }
      out(
        patch.written
          ? `Wrote patch for ${patch.files.length} file${patch.files.length === 1 ? '' : 's'} to ${patch.written}. The working tree was not changed; apply with: git apply ${flags.patch}\n`
          : 'No changes to write; no patch file was created. The working tree was not changed.\n',
      );
      return scanned;
    }
    const guard = await checkDirtyTree({
      git: deps.git ?? nodeGit(captured.root),
      editFiles: edits.map((e) => e.file),
      allowDirty: flags.allowDirty,
    });
    if (guard.kind === 'blocked') {
      deps.stderr(`${renderDirtyRefusal(guard.overlap)}\n`);
      return { exitCode: ExitCode.ConfigError };
    }
    if (guard.kind === 'not-a-repo') deps.stderr(`${NOT_A_REPO_NOTICE}\n`);
    if (flags.pr && edits.length === 0) {
      // Requirement 4.9: nothing clears the threshold, so no token check, no GitHub call, no
      // branch, no PR. Print what needs a person instead.
      out(
        `No fixes clear the confidence threshold; no branch or pull request was created.\n\n${renderNeedsHumanSection(captured.report.results, edits, captured.config.verify.confidenceThreshold)}\n`,
      );
    } else if (flags.pr && token !== undefined) {
      const pr = await runPr({
        flags,
        token,
        root: captured.root,
        edits,
        body: createOutputRedactor(deps.env).text(
          renderPrBody({ report: captured.report, edits, config: captured.config }),
        ),
        maxBranchSuffix: captured.config.deliver.maxBranchSuffix,
        deps,
      });
      if (pr.kind === 'refused') return { exitCode: pr.exitCode };
      if (pr.kind === 'skipped') out(pr.message);
      else out(renderPrLine(pr, token));
    }
    const result = await applyToTree({ root: captured.root, edits }, deps.treeIo ?? nodeTreeIo);
    out(`${renderFixResult(result, { edits: edits.length })}\n`);
    if (flags.printPrBody && !flags.pr && edits.length > 0) {
      // Runbook cut-order fallback: a ready-to-paste PR body when the PR writer is not used.
      out(`\n${renderPrBody({ report: captured.report, edits, config: captured.config })}`);
    }
    const failed = result.outcomes.some((o) => o.status === 'write-failed');
    return failed ? { exitCode: ExitCode.InternalError } : scanned;
  } catch (error) {
    if (error instanceof ConfigError) {
      deps.stderr(`necro: ${error.message}\n`);
      return { exitCode: ExitCode.ConfigError };
    }
    deps.stderr(describeInternalError(error, flags.verbose));
    return { exitCode: ExitCode.InternalError };
  }
}

type PrOutcome =
  | { readonly kind: 'refused'; readonly exitCode: 2 | 3 }
  | { readonly kind: 'skipped'; readonly message: string }
  | {
      readonly kind: 'opened';
      readonly url: string;
      readonly number: number;
      readonly action: 'created' | 'updated' | 'unchanged';
    };

/** Token, repo, branch, then the writer. Every failure is printed here and returned as a result. */
async function runPr(options: {
  readonly flags: ReturnType<typeof parseFixFlags>;
  readonly token: string;
  readonly root: string;
  readonly edits: ReturnType<typeof selectEdits>;
  readonly body: string;
  readonly maxBranchSuffix: number;
  readonly deps: FixCommandDeps;
}): Promise<PrOutcome> {
  const { flags, token, root, edits, deps, maxBranchSuffix, body } = options;
  const client = (deps.githubClient ?? createGitHubClient)(token);
  const info = await (deps.gitInfo ?? readGitInfo)(root);

  const repo = await resolveRepo({ remoteUrl: info.originUrl, client });
  if (!repo.ok) {
    deps.stderr(`${repo.message}\n`);
    return { kind: 'refused', exitCode: ExitCode.ConfigError };
  }
  const checked = await checkToken({ env: deps.env, owner: repo.owner, repo: repo.repo, client });
  if (!checked.ok) {
    deps.stderr(`${checked.message}\n`);
    return { kind: 'refused', exitCode: ExitCode.ConfigError };
  }
  for (const caveat of checked.caveats) deps.stderr(`necro: note: ${caveat}\n`);

  const base = flags.base ?? repo.defaultBranch;
  const branch = resolveBranch({
    edits,
    date: utcDate((deps.now ?? (() => new Date()))()),
    base,
    override: flags.branch,
  });
  if (!branch.ok) {
    deps.stderr(`necro: ${branch.message}\n`);
    return { kind: 'refused', exitCode: ExitCode.ConfigError };
  }

  const plan = await planTree({ root, edits }, deps.treeIo ?? nodeTreeIo);
  for (const o of plan.outcomes) {
    deps.stderr(`necro: ${o.status} ${o.file}${o.note ? `: ${o.note}` : ''}\n`);
  }
  if (plan.changes.length === 0) {
    return { kind: 'skipped', message: 'No fixes to propose; no pull request was opened.\n' };
  }
  const n = edits.length;
  const written = await openPullRequest(client, {
    owner: repo.owner,
    repo: repo.repo,
    base,
    branch: branch.branch,
    files: plan.changes.map((c) => ({ path: `${info.prefix}${c.file}`, content: c.after })),
    commitMessage: `necro: resurrect ${n} dead link${n === 1 ? '' : 's'}`,
    title: flags.prTitle,
    body,
    maxBranchSuffix,
    token,
    autoBranchHash: flags.branch === undefined ? editSetHash(edits) : undefined,
  });
  if (!written.ok) {
    deps.stderr(`${written.message}\n`);
    return { kind: 'refused', exitCode: ExitCode.InternalError };
  }
  return { kind: 'opened', url: written.url, number: written.number, action: written.action };
}
