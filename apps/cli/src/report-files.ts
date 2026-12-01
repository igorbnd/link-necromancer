/**
 * Report destinations and writing (necro-cli requirements 2.5, 2.6).
 *
 * `--json` / `--markdown` take no value (default file in the working directory), a path (as
 * given, relative to the working directory), or `-` (stdout). Report paths are the user's
 * choice, so they are not confined to the scanned tree; the containment rule is for edits only.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { serializeReport, toJsonReport, toMarkdownReport } from '@necro/core';
import type { Redactor, ResolvedConfig, RunReport } from '@necro/core';
import type { SharedFlags } from './flags.js';

export const DEFAULT_JSON_PATH = 'necro-report.json';
export const DEFAULT_MARKDOWN_PATH = 'GRAVEYARD.md';
export const STDOUT_TARGET = '-';

export interface ReportTargets {
  readonly json?: string;
  readonly markdown?: string;
}

/** `true` (bare flag) becomes the default file name; a string is kept as typed. */
export function resolveReportTargets(flags: Pick<SharedFlags, 'json' | 'markdown'>): ReportTargets {
  return {
    ...(flags.json !== undefined
      ? { json: flags.json === true ? DEFAULT_JSON_PATH : flags.json }
      : {}),
    ...(flags.markdown !== undefined
      ? { markdown: flags.markdown === true ? DEFAULT_MARKDOWN_PATH : flags.markdown }
      : {}),
  };
}

/** True when any report goes to stdout, so progress and human output must go to stderr. */
export const usesStdout = (targets: ReportTargets): boolean =>
  targets.json === STDOUT_TARGET || targets.markdown === STDOUT_TARGET;

/** Two reports on one stdout would be unparseable, so that combination is refused up front. */
export function validateTargets(targets: ReportTargets): string | undefined {
  return targets.json === STDOUT_TARGET && targets.markdown === STDOUT_TARGET
    ? '--json - and --markdown - cannot both write to stdout'
    : undefined;
}

export interface WriteReportsDeps {
  readonly cwd: string;
  readonly stdout: (text: string) => void;
  /** Injected for tests. Defaults to creating parent directories and writing the file. */
  readonly writeFile?: (path: string, text: string) => Promise<void>;
}

export interface WriteReportsInput {
  readonly report: RunReport;
  readonly config: ResolvedConfig;
  readonly targets: ReportTargets;
  readonly redactor?: Redactor;
}

const defaultWrite = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
};

/**
 * Writes the requested reports. Returns the paths written and any failures; a failed write is a
 * result, not an exception, so the other report is still attempted.
 */
export async function writeReports(
  input: WriteReportsInput,
  deps: WriteReportsDeps,
): Promise<{ readonly written: readonly string[]; readonly errors: readonly string[] }> {
  const { targets } = input;
  if (targets.json === undefined && targets.markdown === undefined) {
    return { written: [], errors: [] };
  }
  const json = toJsonReport(input.report, {
    config: input.config,
    ...(input.redactor ? { redactor: input.redactor } : {}),
  });
  const outputs: [string, () => string][] = [];
  if (targets.json !== undefined) outputs.push([targets.json, () => serializeReport(json)]);
  if (targets.markdown !== undefined)
    outputs.push([targets.markdown, () => toMarkdownReport(json)]);

  const write = deps.writeFile ?? defaultWrite;
  const written: string[] = [];
  const errors: string[] = [];
  for (const [target, render] of outputs) {
    if (target === STDOUT_TARGET) {
      deps.stdout(render());
      continue;
    }
    const path = resolve(deps.cwd, target);
    try {
      await write(path, render());
      written.push(path);
    } catch (error) {
      errors.push(`cannot write ${path}: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  }
  return { written, errors };
}
