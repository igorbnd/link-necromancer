/**
 * Branch naming for `necro fix --pr` (necro-cli requirements 4.3 and 4.5).
 *
 * Pure: the date is injected, nothing touches the clock, the network or git. A bad `--branch` or
 * one that resolves to the base branch is a result with `exitCode: 2`, never an exception.
 */
import { createHash } from 'node:crypto';
import { ExitCode } from '../exit.js';

/** The fields of a core `Edit` that identify it. Structural, so tests need no core fixtures. */
export interface EditKey {
  readonly file: string;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly expected: string;
  readonly replacement: string;
}

export type BranchResult =
  | { readonly ok: true; readonly branch: string }
  | {
      readonly ok: false;
      readonly exitCode: typeof ExitCode.ConfigError;
      readonly message: string;
    };

export interface BranchInput {
  readonly edits: readonly EditKey[];
  /** UTC date, `YYYY-MM-DD`. Injected by the caller. */
  readonly date: string;
  readonly base: string;
  /** The `--branch` flag value, when given. */
  readonly override?: string | undefined;
}

/** Length of the hex hash in the default branch name. */
export const EDIT_SET_HASH_LENGTH = 10;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Format a `Date` as `YYYY-MM-DD` in UTC. */
export function utcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Short hash of the canonical (file, span, expected, replacement) edit set.
 * Order-independent: each edit is serialised as a JSON tuple, then the tuples are sorted.
 */
export function editSetHash(edits: readonly EditKey[]): string {
  const canon = edits
    .map((e) => JSON.stringify([e.file, e.byteStart, e.byteEnd, e.expected, e.replacement]))
    .sort();
  return createHash('sha256')
    .update(JSON.stringify(canon))
    .digest('hex')
    .slice(0, EDIT_SET_HASH_LENGTH);
}

/**
 * True for an auto-named branch (`necro/fix-<YYYY-MM-DD>-<hash>`) carrying this edit-set hash,
 * whatever its date, including a `-<n>` suffix added when the plain name was taken (4.8). Lets a next-day rerun find the previous day's open PR (design Deviations, 4.3).
 */
export function isAutoBranchForHash(name: string, hash: string): boolean {
  return new RegExp(`^necro/fix-\\d{4}-\\d{2}-\\d{2}-${hash}(?:-\\d+)?$`).test(name);
}

/** `git check-ref-format --branch` rules, for the name part after `refs/heads/`. */
export function isLegalBranchName(name: string): boolean {
  if (name.length === 0 || name === '@' || name.startsWith('-')) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f~^:?*[\\]/.test(name)) return false;
  if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  return name
    .split('/')
    .every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.lock'));
}

function stripHeads(ref: string): string {
  return ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
}

function fail(message: string): BranchResult {
  return { ok: false, exitCode: ExitCode.ConfigError, message };
}

/** Compute the branch to push to, or an exit-2 result. */
export function resolveBranch(input: BranchInput): BranchResult {
  const base = stripHeads(input.base);
  let branch: string;
  if (input.override !== undefined) {
    branch = stripHeads(input.override);
    if (!isLegalBranchName(branch)) {
      return fail(`--branch "${input.override}" is not a legal git branch name.`);
    }
  } else {
    if (!DATE.test(input.date)) return fail(`Invalid date "${input.date}"; expected YYYY-MM-DD.`);
    branch = `necro/fix-${input.date}-${editSetHash(input.edits)}`;
  }
  if (branch === base) {
    return fail(`Refusing to commit to the base branch "${base}". Pass a different --branch.`);
  }
  return { ok: true, branch };
}
