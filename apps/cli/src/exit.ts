import type { Verdict } from '@necro/core';

/**
 * Exit codes from `.kiro/specs/necro-cli/requirements.md` §3.
 * `resolveExitCode` maps a run outcome to one code.
 */
export const ExitCode = {
  Ok: 0,
  FailOnMatched: 1,
  ConfigError: 2,
  InternalError: 3,
  Truncated: 4,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

/** What a command hands back to `bin.ts`. Commands never exit the process themselves. */
export interface CommandResult {
  readonly exitCode: ExitCode;
}

/** Everything that decides the exit code of a finished (or failed) run. */
export interface RunOutcome {
  /** Bad flag, bad config, missing credential or invalid model ID (3.3). */
  readonly configError: boolean;
  /** Unexpected internal error (3.4). */
  readonly internalError: boolean;
  /** The link cap or wall-clock budget cut the run short (3.5). */
  readonly truncated: boolean;
  /** Verdicts found in the run. */
  readonly verdicts: readonly Verdict[];
  /** Verdicts that fail the run (3.2, 3.6). Empty by default. */
  readonly failOn: readonly Verdict[];
}

/**
 * Pure precedence mapping, highest first:
 * ConfigError > InternalError > Truncated > FailOnMatched > Ok.
 */
export function resolveExitCode(outcome: RunOutcome): ExitCode {
  if (outcome.configError) return ExitCode.ConfigError;
  if (outcome.internalError) return ExitCode.InternalError;
  if (outcome.truncated) return ExitCode.Truncated;
  if (outcome.verdicts.some((v) => outcome.failOn.includes(v))) return ExitCode.FailOnMatched;
  return ExitCode.Ok;
}
