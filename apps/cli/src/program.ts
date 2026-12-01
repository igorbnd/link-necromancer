import { Command, CommanderError } from 'commander';
import { ExitCode } from './exit.js';

export interface Io {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const defaultIo: Io = {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
};

/**
 * Builds the commander program. Commands are registered by necro-cli tasks 2 and 3;
 * each one records its result through `setResult` instead of exiting.
 */
export function buildProgram(io: Io, setResult: (code: ExitCode) => void): Command {
  const program = new Command();
  program
    .name('necro')
    .description('Find dead and zombie links, prove the replacement, open the PR.')
    .exitOverride()
    .configureOutput({
      writeOut: io.stdout,
      writeErr: io.stderr,
    });
  // Commands register here; until they do, `setResult` is unused.
  void setResult;
  return program;
}

/**
 * Runs the CLI and returns an exit code. Never calls `process.exit`, so exit
 * behaviour is testable in-process. `bin.ts` is the only caller of `process.exit`.
 */
export async function run(argv: readonly string[], io: Io = defaultIo): Promise<ExitCode> {
  let result: ExitCode = ExitCode.Ok;
  const program = buildProgram(io, (code) => {
    result = code;
  });
  try {
    await program.parseAsync([...argv], { from: 'user' });
    return result;
  } catch (error) {
    if (error instanceof CommanderError) {
      // Help and version are successful exits; bad usage is a config error.
      return error.exitCode === 0 ? ExitCode.Ok : ExitCode.ConfigError;
    }
    io.stderr(`necro: internal error: ${error instanceof Error ? error.message : 'unknown'}\n`);
    return ExitCode.InternalError;
  }
}
