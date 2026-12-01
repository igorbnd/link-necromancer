import { Command, CommanderError } from 'commander';
import { runFix } from './commands/fix.js';
import type { FixCommandDeps } from './commands/fix.js';
import { runScan } from './commands/scan.js';
import { ExitCode } from './exit.js';
import { addFixFlags, addSharedFlags } from './flags.js';
import { createOutputRedactor } from './redact.js';
import { describeInternalError } from './render/verbose.js';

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
export type CommandOverrides = Partial<
  Pick<
    FixCommandDeps,
    | 'env'
    | 'cwd'
    | 'buildProviders'
    | 'onReport'
    | 'writeFile'
    | 'stdoutIsTTY'
    | 'stderrIsTTY'
    | 'treeIo'
    | 'githubClient'
    | 'gitInfo'
    | 'now'
  >
>;

export function buildProgram(
  io: Io,
  setResult: (code: ExitCode) => void,
  overrides: CommandOverrides = {},
): Command {
  const program = new Command();
  program
    .name('necro')
    .description('Find dead and zombie links, prove the replacement, open the PR.')
    .exitOverride()
    .configureOutput({
      writeOut: io.stdout,
      writeErr: io.stderr,
    });

  const scan = program
    .command('scan')
    .description('Find dead and zombie links and report. Never writes to the tree.')
    .argument('[path]', 'directory to scan (default: current directory)');
  addSharedFlags(scan).action(async (path: string | undefined, opts: unknown) => {
    const result = await runScan(path, opts, {
      env: process.env,
      cwd: process.cwd(),
      ...overrides,
      stdout: io.stdout,
      stdoutIsTTY: process.stdout.isTTY,
      stderrIsTTY: process.stderr.isTTY,
      stderr: io.stderr,
    });
    setResult(result.exitCode);
  });

  const fix = program
    .command('fix')
    .description('Scan, then apply verified fixes to the working tree.')
    .argument('[path]', 'directory to fix (default: current directory)');
  addFixFlags(addSharedFlags(fix)).action(async (path: string | undefined, opts: unknown) => {
    const result = await runFix(path, opts, {
      env: process.env,
      cwd: process.cwd(),
      ...overrides,
      stdout: io.stdout,
      stdoutIsTTY: process.stdout.isTTY,
      stderrIsTTY: process.stderr.isTTY,
      stderr: io.stderr,
    });
    setResult(result.exitCode);
  });
  return program;
}

/**
 * Runs the CLI and returns an exit code. Never calls `process.exit`, so exit
 * behaviour is testable in-process. `bin.ts` is the only caller of `process.exit`.
 */
export async function run(
  argv: readonly string[],
  rawIo: Io = defaultIo,
  overrides: CommandOverrides = {},
): Promise<ExitCode> {
  // Central redaction (6.3): nothing reaches stdout or stderr without passing the redactor,
  // whichever code path produced it.
  const redactor = createOutputRedactor(overrides.env ?? process.env);
  const io: Io = {
    stdout: (text) => rawIo.stdout(redactor.stream(text)),
    stderr: (text) => rawIo.stderr(redactor.text(text)),
  };
  let result: ExitCode = ExitCode.Ok;
  const program = buildProgram(
    io,
    (code) => {
      result = code;
    },
    overrides,
  );
  try {
    await program.parseAsync([...argv], { from: 'user' });
    return result;
  } catch (error) {
    if (error instanceof CommanderError) {
      // Help and version are successful exits; bad usage is a config error.
      return error.exitCode === 0 ? ExitCode.Ok : ExitCode.ConfigError;
    }
    io.stderr(describeInternalError(error, argv.includes('--verbose')));
    return ExitCode.InternalError;
  }
}
