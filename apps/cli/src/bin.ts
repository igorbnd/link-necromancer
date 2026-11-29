#!/usr/bin/env node
/**
 * `necro` entry point.
 *
 * This is the only place in the CLI that calls `process.exit`; commands return a
 * result and this file maps it to an exit code. See `.kiro/specs/necro-cli/design.md`.
 *
 * Commands land in necro-cli tasks 2 and 3. Exit codes come from necro-cli task 1.3.
 */

/** Exit codes from `.kiro/specs/necro-cli/requirements.md` §3. */
export const ExitCode = {
  Ok: 0,
  FailOnMatched: 1,
  ConfigError: 2,
  InternalError: 3,
  Truncated: 4,
} as const;

process.stderr.write(
  'necro: not implemented yet.\n' +
    'Scaffolding is in place; commands arrive with necro-cli tasks 2 and 3.\n',
);
process.exit(ExitCode.InternalError);
