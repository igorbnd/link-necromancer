/**
 * `necro fix` (necro-cli requirements 1.2, 6.2).
 *
 * Runs the same pipeline as `scan` (`runScan`, which calls `core.scan()` and prints the summary
 * and evidence), then applies the core edit set to the working tree through `fix/apply.ts`. The
 * edits come from core, so they are byte-exact with an expected-bytes guard.
 *
 * `--dry-run` prints the diff, `--patch <file>` writes it to a file; neither touches the tree.
 * Not yet built, and refused with exit 2 rather than ignored: `--pr` (task 4).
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
import { FlagError, parseFixFlags } from '../flags.js';
import { ExitCode } from '../exit.js';
import type { CommandResult } from '../exit.js';
import { resolveReportTargets, usesStdout } from '../report-files.js';
import { runScan } from './scan.js';
import type { ScanCommandDeps } from './scan.js';

export interface FixCommandDeps extends ScanCommandDeps {
  /** Injected for tests; defaults to the real file system. */
  readonly treeIo?: TreeIo;
  /** Injected for tests; defaults to the Node git adapter over the scanned root. */
  readonly git?: Pick<Git, 'dirtyFiles'>;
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
  if (flags.pr) {
    deps.stderr('necro: --pr not implemented yet; nothing was changed\n');
    return { exitCode: ExitCode.ConfigError };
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
    const result = await applyToTree({ root: captured.root, edits }, deps.treeIo ?? nodeTreeIo);
    out(`${renderFixResult(result, { edits: edits.length })}\n`);
    const failed = result.outcomes.some((o) => o.status === 'write-failed');
    return failed ? { exitCode: ExitCode.InternalError } : scanned;
  } catch (error) {
    if (error instanceof ConfigError) {
      deps.stderr(`necro: ${error.message}\n`);
      return { exitCode: ExitCode.ConfigError };
    }
    deps.stderr(`necro: internal error: ${error instanceof Error ? error.message : 'unknown'}\n`);
    return { exitCode: ExitCode.InternalError };
  }
}
