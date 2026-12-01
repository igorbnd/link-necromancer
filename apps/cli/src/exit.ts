/**
 * Exit codes from `.kiro/specs/necro-cli/requirements.md` §3.
 * The precedence mapping arrives with necro-cli task 1.3.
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
