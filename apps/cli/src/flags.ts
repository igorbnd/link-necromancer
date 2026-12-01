/**
 * Flag definitions and coercions (necro-cli requirements 1.3, 1.4).
 *
 * Two layers. Commander option parsers coerce each value as it is read and throw
 * `InvalidArgumentError` on bad input, which `run()` maps to exit 2. Then a Zod schema validates
 * the whole option bag at the boundary, so everything downstream receives a typed `SharedFlags`
 * or `FixFlags` and never raw commander output.
 *
 * Nothing here holds a tunable number. Ranges are taken from the core config schema (which owns
 * the documented defaults) by handing the converted value to `resolveConfig`, which validates it.
 */

import { CacheMode, VERDICTS } from '@necro/core';
import type { NecroConfigInput, Verdict } from '@necro/core';
import { InvalidArgumentError, Option } from 'commander';
import type { Command } from 'commander';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Coercions: pure, `string -> value`, throw InvalidArgumentError on bad input.
// ---------------------------------------------------------------------------

export function parseUnitInterval(raw: string): number {
  const n = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(n) || n < 0 || n > 1) {
    throw new InvalidArgumentError(`expected a number from 0 to 1, got ${JSON.stringify(raw)}`);
  }
  return n;
}

export function parsePositiveInt(raw: string): number {
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < 1) {
    throw new InvalidArgumentError(`expected a positive integer, got ${JSON.stringify(raw)}`);
  }
  return n;
}

export function parseCacheMode(raw: string): CacheMode {
  const parsed = CacheMode.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidArgumentError(`expected one of ${CacheMode.options.join(', ')}`);
  }
  return parsed.data;
}

/** Accumulates a variadic option. Commander passes the previous value as the second argument. */
export function collect(raw: string, previous: readonly string[] | undefined): string[] {
  return [...(previous ?? []), raw];
}

/**
 * Accumulates `--fail-on` values, accepting spaces or commas between verdicts, and rejects any
 * value outside the core verdict vocabulary (3.6). Case-sensitive: the vocabulary is upper case.
 */
export function collectVerdicts(raw: string, previous: readonly string[] | undefined): string[] {
  const parts = raw.split(',').filter((p) => p.length > 0);
  for (const part of parts) {
    if (!(VERDICTS as readonly string[]).includes(part)) {
      throw new InvalidArgumentError(
        `unknown verdict ${JSON.stringify(part)}; expected one of ${VERDICTS.join(', ')}`,
      );
    }
  }
  return [...(previous ?? []), ...parts];
}
// ---------------------------------------------------------------------------
// Validated option shapes.
// ---------------------------------------------------------------------------

/** `--flag [value]`: `true` when bare, the string when given, absent when not passed. */
const OptionalValue = z.union([z.literal(true), z.string().min(1)]);

export const SharedFlags = z.object({
  config: z.string().min(1).optional(),
  threshold: z.number().min(0).max(1).optional(),
  changedOnly: OptionalValue.optional(),
  maxLinks: z.int().min(1).optional(),
  /** Seconds, as typed. Converted to milliseconds by `flagsToConfigOptions`. */
  budget: z.int().min(1).optional(),
  include: z.array(z.string().min(1)).optional(),
  exclude: z.array(z.string().min(1)).optional(),
  codeComments: z.boolean().optional(),
  cache: CacheMode.optional(),
  /** Absent means the config default, which is the empty set for scan and fix (3.2). */
  failOn: z.array(z.enum(VERDICTS)).min(1).optional(),
  concurrency: z.int().min(1).optional(),
  json: OptionalValue.optional(),
  markdown: OptionalValue.optional(),
  quiet: z.boolean().default(false),
  verbose: z.boolean().default(false),
  /** Commander stores `--no-color` as `color: false`; absent means colour is allowed. */
  color: z.boolean().default(true),
});
export type SharedFlags = z.output<typeof SharedFlags>;

export const FixOnlyFlags = z.object({
  dryRun: z.boolean().default(false),
  pr: z.boolean().default(false),
  branch: z.string().min(1).optional(),
  base: z.string().min(1).optional(),
  prTitle: z.string().min(1).optional(),
  patch: z.string().min(1).optional(),
  allowDirty: z.boolean().default(false),
  printPrBody: z.boolean().default(false),
});
export type FixOnlyFlags = z.output<typeof FixOnlyFlags>;

export const FixFlags = SharedFlags.extend(FixOnlyFlags.shape);
export type FixFlags = z.output<typeof FixFlags>;

// ---------------------------------------------------------------------------
// Registration on a commander command.
// ---------------------------------------------------------------------------

/** Adds the flag group shared by `scan` and `fix`. Returns the command for chaining. */
export function addSharedFlags(cmd: Command): Command {
  return cmd
    .option('--config <file>', 'config file to read')
    .option('--threshold <0..1>', 'minimum match score for an applied fix', parseUnitInterval)
    .option('--changed-only [base-ref]', 'only links on lines changed since base-ref')
    .option('--max-links <n>', 'stop after probing n unique links', parsePositiveInt)
    .option('--budget <seconds>', 'wall-clock budget in seconds', parsePositiveInt)
    .option('--include <glob...>', 'extra globs to scan')
    .option('--exclude <glob...>', 'globs to skip')
    .option('--code-comments', 'extract URLs from code comments')
    .addOption(
      new Option('--cache <mode>', 'provider cache behaviour')
        .choices(CacheMode.options)
        .argParser(parseCacheMode),
    )
    .option(
      '--fail-on <verdict...>',
      `exit 1 when any of these verdicts is found (${VERDICTS.join(', ')})`,
      collectVerdicts,
    )
    .option('--concurrency <n>', 'global probe concurrency', parsePositiveInt)
    .option('--json [file]', 'write necro-report.json, or to file, or to stdout with -')
    .option('--markdown [file]', 'write GRAVEYARD.md, or to file, or to stdout with -')
    .option('--quiet', 'suppress progress output')
    .option('--verbose', 'print extra diagnostics')
    .option('--no-color', 'disable ANSI colour');
}

/** Adds the flags that exist on `fix` only. */
export function addFixFlags(cmd: Command): Command {
  return cmd
    .option('--dry-run', 'print the unified diff and write nothing')
    .option('--pr', 'open a GitHub pull request with the fixes')
    .option('--branch <name>', 'branch name for the pull request')
    .option('--base <ref>', 'base branch for the pull request')
    .option('--pr-title <text>', 'pull request title')
    .option('--patch <file>', 'write a unified diff to file and leave the tree untouched')
    .option('--allow-dirty', 'edit files that have uncommitted changes')
    .option('--print-pr-body', 'after fixing, print the pull request body to paste by hand');
}

// ---------------------------------------------------------------------------
// Boundary parsing and mapping.
// ---------------------------------------------------------------------------

export class FlagError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`Invalid flags:\n  - ${problems.join('\n  - ')}`);
    this.name = 'FlagError';
    this.problems = problems;
  }
}

function parseOrThrow<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new FlagError(
    parsed.error.issues.map((i) => `${i.path.join('.') || '(flags)'}: ${i.message}`),
  );
}

/** Validates commander's option bag for `scan`. Throws `FlagError`, which maps to exit 2. */
export function parseSharedFlags(raw: unknown): SharedFlags {
  return parseOrThrow(SharedFlags, raw);
}

/** Validates commander's option bag for `fix`. Throws `FlagError`, which maps to exit 2. */
export function parseFixFlags(raw: unknown): FixFlags {
  return parseOrThrow(FixFlags, raw);
}

const MS_PER_SECOND = 1000;

/**
 * Maps flags onto the highest-precedence layer of `resolveConfig`. Only flags the user passed
 * appear in the result, so an absent flag never overrides a file or environment value.
 */
export function flagsToConfigOptions(flags: SharedFlags): NecroConfigInput {
  const options: NecroConfigInput = {};

  if (flags.threshold !== undefined) options.verify = { confidenceThreshold: flags.threshold };
  if (flags.concurrency !== undefined) options.probe = { globalConcurrency: flags.concurrency };
  if (flags.cache !== undefined) options.cacheMode = flags.cache;
  if (flags.failOn !== undefined) options.failOn = [...new Set<Verdict>(flags.failOn)];

  const limits: NonNullable<NecroConfigInput['limits']> = {};
  if (flags.maxLinks !== undefined) limits.maxLinks = flags.maxLinks;
  if (flags.budget !== undefined) limits.budgetMs = flags.budget * MS_PER_SECOND;
  if (Object.keys(limits).length > 0) options.limits = limits;

  const extraction: NonNullable<NecroConfigInput['extraction']> = {};
  if (flags.include !== undefined) extraction.include = flags.include;
  if (flags.exclude !== undefined) extraction.exclude = flags.exclude;
  if (flags.codeComments !== undefined) extraction.codeComments = flags.codeComments;
  if (Object.keys(extraction).length > 0) options.extraction = extraction;

  return options;
}
