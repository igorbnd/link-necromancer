/**
 * `necro scan` (necro-cli requirements 1.1, 1.7, 6.2).
 *
 * Scan reads and reports. It never constructs a fix applier: this module imports nothing from
 * `fix/` and derives no edit set and calls no write method, so writing is structurally
 * impossible rather than guarded by a flag. Rendering and report files arrive in tasks 2.2-2.7;
 * this task wires flags to `core.scan()` and the outcome to `resolveExitCode`.
 */
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigError, resolveConfig, scan } from '@necro/core';
import type { Env, RunReport } from '@necro/core';
import { FlagError, flagsToConfigOptions, parseSharedFlags } from '../flags.js';
import type { SharedFlags } from '../flags.js';
import { ExitCode, resolveExitCode } from '../exit.js';
import type { CommandResult } from '../exit.js';
import { buildProviders } from '../providers.js';
import type { BuildProvidersOptions, Providers } from '../providers.js';

export interface ScanCommandDeps {
  readonly env: Env;
  readonly cwd: string;
  readonly stderr: (text: string) => void;
  /** Injected for tests. Defaults to the real provider set. */
  readonly buildProviders?: (options: BuildProvidersOptions) => Providers;
  /** Receives the finished report. Renderers and report writers attach here in tasks 2.2-2.7. */
  readonly onReport?: (report: RunReport, flags: SharedFlags) => void;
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

/** Runs one scan. `pathArg` defaults to the current directory (1.7). */
export async function runScan(
  pathArg: string | undefined,
  rawFlags: unknown,
  deps: ScanCommandDeps,
): Promise<CommandResult> {
  const root = resolve(deps.cwd, pathArg ?? '.');

  try {
    const flags = parseSharedFlags(rawFlags);

    const isDir = await stat(root).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!isDir) return configError(deps, `not a directory: ${root}`);

    const file = flags.config ? await readConfigFile(resolve(deps.cwd, flags.config)) : undefined;
    const { config, credentials, degraded } = resolveConfig({
      ...(file !== undefined ? { file } : {}),
      env: deps.env,
      options: flagsToConfigOptions(flags),
    });

    const build = deps.buildProviders ?? buildProviders;
    const { deps: scanDeps } = build({
      config,
      credentials,
      root,
    });

    const changedOnly = typeof flags.changedOnly === 'string' ? flags.changedOnly : undefined;
    const report = await scan(scanDeps, {
      config,
      degraded,
      root,
      ...(flags.changedOnly !== undefined ? { changedOnly: { base: changedOnly ?? 'HEAD' } } : {}),
    });
    deps.onReport?.(report, flags);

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
    deps.stderr(`necro: internal error: ${error instanceof Error ? error.message : 'unknown'}\n`);
    return { exitCode: ExitCode.InternalError };
  }
}
