/**
 * `necro scan` (necro-cli requirements 1.1, 1.7, 6.2).
 *
 * Scan reads and reports. It never constructs a fix applier: this module imports nothing from
 * `fix/` and derives no edit set and calls no write method, so writing is structurally
 * impossible rather than guarded by a flag. It renders progress, summary and evidence, and writes
 * the report files (`--json`, `--markdown`). It prints the degraded notice (2.7). The exit code comes from `resolveExitCode`, with
 * `failOn` taken from the resolved config (`--fail-on` over file over `NECRO_FAIL_ON`; 3.1, 3.2, 3.6).
 */
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  ConfigError,
  Redactor,
  credentialValues,
  describeDegradation,
  resolveConfig,
  scan,
} from '@necro/core';
import type { Env, ResolvedConfig, RunReport } from '@necro/core';
import { FlagError, flagsToConfigOptions, parseSharedFlags } from '../flags.js';
import type { SharedFlags } from '../flags.js';
import { ExitCode, resolveExitCode } from '../exit.js';
import type { CommandResult } from '../exit.js';
import { buildProviders } from '../providers.js';
import type { BuildProvidersOptions, Providers } from '../providers.js';
import { renderDegradedNotice } from '../render/degraded.js';
import { renderEvidence } from '../render/evidence.js';
import { progressWriter, selectProgress } from '../render/progress.js';
import { renderSummary } from '../render/summary.js';
import { createStageTimer, describeInternalError, renderVerbose } from '../render/verbose.js';
import {
  resolveReportTargets,
  usesStdout,
  validateTargets,
  writeReports,
} from '../report-files.js';
import type { WriteReportsDeps } from '../report-files.js';

export interface ScanCommandDeps {
  readonly env: Env;
  readonly cwd: string;
  readonly stderr: (text: string) => void;
  readonly stdout?: (text: string) => void;
  /** Whether stdout and stderr are terminals. Progress is live only on a TTY. */
  readonly stdoutIsTTY?: boolean;
  readonly stderrIsTTY?: boolean;
  /** Injected for tests; defaults to the real file writer. */
  readonly writeFile?: WriteReportsDeps['writeFile'];
  /** Injected for tests. Defaults to the real provider set. */
  readonly buildProviders?: (options: BuildProvidersOptions) => Providers;
  /** Receives the finished report. Renderers and report writers attach here in tasks 2.2-2.7. */
  readonly onReport?: (
    report: RunReport,
    flags: SharedFlags,
    context: { readonly config: ResolvedConfig; readonly root: string },
  ) => void;
}

const configError = (deps: ScanCommandDeps, message: string): CommandResult => {
  deps.stderr(`necro: ${message}\n`);
  return { exitCode: ExitCode.ConfigError };
};

async function readConfigFile(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new FlagError([`--config: cannot read ${JSON.stringify(path)}`]);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new FlagError([`--config: ${JSON.stringify(path)} is not valid JSON`]);
  }
}

/** Not a credential: lets replay build providers that can never be called. */
const REPLAY_PLACEHOLDER = 'replay-mode-no-key';

/** Runs one scan. `pathArg` defaults to the current directory (1.7). */
export async function runScan(
  pathArg: string | undefined,
  rawFlags: unknown,
  deps: ScanCommandDeps,
): Promise<CommandResult> {
  const root = resolve(deps.cwd, pathArg ?? '.');
  let verbose = false;

  try {
    const flags = parseSharedFlags(rawFlags);
    verbose = flags.verbose;

    const targets = resolveReportTargets(flags);
    const targetError = validateTargets(targets);
    if (targetError) return configError(deps, targetError);

    const isDir = await stat(root).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!isDir) return configError(deps, `not a directory: ${root}`);

    const file = flags.config ? await readConfigFile(resolve(deps.cwd, flags.config)) : undefined;
    const resolved = resolveConfig({
      ...(file !== undefined ? { file } : {}),
      env: deps.env,
      options: flagsToConfigOptions(flags),
    });
    const { config } = resolved;
    // Replay answers every call from recorded fixtures and never reaches a provider, so it needs
    // no key. Stand-in values (not secrets) let the providers be built and the run be reported as
    // fully capable, which is what a keyless demo of the recorded repo must show.
    const replaying = config.cacheMode === 'replay';
    const credentials = replaying
      ? {
          ...resolved.credentials,
          nebiusApiKey: resolved.credentials.nebiusApiKey ?? REPLAY_PLACEHOLDER,
          tavilyApiKey: resolved.credentials.tavilyApiKey ?? REPLAY_PLACEHOLDER,
        }
      : resolved.credentials;
    const degraded = replaying ? describeDegradation(config, credentials) : resolved.degraded;

    const build = deps.buildProviders ?? buildProviders;
    const { deps: scanDeps } = build({
      config,
      credentials,
      root,
    });

    // A report on stdout keeps stdout parseable: progress and human output go to stderr.
    const stdout = deps.stdout ?? (() => undefined);
    const toStderr = usesStdout(targets);
    const human = progressWriter({
      reportTargets: [targets.json, targets.markdown],
      stdout,
      stderr: deps.stderr,
    });
    // Printed even under --quiet: a silent degradation makes the output look authoritative.
    const notice = renderDegradedNotice(degraded, { color: flags.color && !toStderr });
    if (notice.length > 0) human(`${notice}\n`);
    const progress = selectProgress({
      isTTY: (toStderr ? deps.stderrIsTTY : deps.stdoutIsTTY) ?? false,
      quiet: flags.quiet,
      write: human,
    });

    const changedOnly = typeof flags.changedOnly === 'string' ? flags.changedOnly : undefined;
    const timer = createStageTimer();
    let report: RunReport;
    try {
      report = await scan(scanDeps, {
        config,
        degraded,
        root,
        onProgress: (event) => {
          timer.onEvent(event);
          progress.onEvent(event);
        },
        ...(flags.changedOnly !== undefined
          ? { changedOnly: { base: changedOnly ?? 'HEAD' } }
          : {}),
      });
      progress.onEvent({ kind: 'finish' });
      timer.onEvent({ kind: 'finish' });
    } finally {
      progress.close();
    }
    // Diagnostics go to stderr so a report on stdout stays parseable.
    if (flags.verbose) {
      deps.stderr(
        renderVerbose({
          timings: timer.timings(),
          cacheHits: report.stats.cacheHits,
          cacheMisses: report.stats.cacheMisses,
        }),
      );
    }
    deps.onReport?.(report, flags, { config, root });

    human(`${renderSummary(report, { color: flags.color && !toStderr })}\n`);
    const evidence = renderEvidence(report);
    if (evidence.length > 0) human(`${evidence}\n`);

    const redactor = new Redactor();
    redactor.addAll(credentialValues(credentials));
    const { errors } = await writeReports(
      { report, config, targets, redactor },
      { cwd: deps.cwd, stdout, ...(deps.writeFile ? { writeFile: deps.writeFile } : {}) },
    );
    if (errors.length > 0) {
      for (const e of errors) deps.stderr(`necro: ${e}\n`);
      return { exitCode: ExitCode.ConfigError };
    }

    return {
      exitCode: resolveExitCode({
        configError: false,
        internalError: false,
        truncated: report.truncated !== undefined,
        verdicts: report.results.map((r) => r.verdict),
        failOn: config.failOn,
      }),
    };
  } catch (error) {
    if (error instanceof FlagError) return configError(deps, error.message);
    if (error instanceof ConfigError) return configError(deps, error.message);
    deps.stderr(describeInternalError(error, verbose));
    return { exitCode: ExitCode.InternalError };
  }
}
