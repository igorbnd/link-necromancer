/**
 * `check_links` (mcp-server requirements 2.1 to 2.5): scan a file, a directory or inline content
 * and return a compact summary first, then per-link detail.
 *
 * No tool writes files (requirement 2.5). The file system handed to `core.scan()` has no `write`
 * method, and nothing here constructs an edit applier, so there is no code path that changes a
 * file. Paths are confined to the server's root directory (requirement 1.4).
 */
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { editFor, jsonLink, resolveConfig, scan, VERDICTS } from '@necro/core';
import type { Env, FileSystem, JsonLink, RunReport, ScanDeps, Verdict } from '@necro/core';
import { buildProviders, nodeFileSystem } from '@necro/core/node';

export const CheckLinksInput = {
  path: z
    .string()
    .optional()
    .describe('File or directory to scan, relative to the server root. Defaults to the root.'),
  content: z
    .string()
    .max(1_000_000)
    .optional()
    .describe(
      'Inline Markdown to scan instead of a file, for a document that is not saved yet. Use `path` to name it (default "inline.md").',
    ),
  maxLinks: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Scan at most this many unique URLs. The result is marked partial when the bound is hit.',
    ),
  detail: z
    .boolean()
    .optional()
    .describe('Include per-link detail (default true). Set false to get only the summary.'),
};

const InputSchema = z.object(CheckLinksInput);
export type CheckLinksArgs = z.infer<typeof InputSchema>;

export interface LinkFinding {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly url: string;
  readonly verdict: Verdict;
  readonly cause: string;
  readonly needsHuman: boolean;
  /** Present when a fix or a suggestion exists. */
  readonly suggestion?: {
    readonly url: string;
    /** `fix`: proven with grounded quotes, or an archived copy. `suggestion`: for a human to judge. */
    readonly kind: 'fix' | 'suggestion';
    readonly score?: number;
    readonly reason?: string;
    readonly evidence?: {
      readonly oldQuote: string;
      readonly newQuote: string;
      readonly archivedAt?: string;
    };
  };
}

export interface CheckLinksResult {
  readonly summary: {
    readonly scanned: string;
    readonly links: number;
    readonly counts: Partial<Record<Verdict, number>>;
    readonly fixes: number;
    readonly needsHuman: number;
    readonly partial: boolean;
    readonly partialReason?: string;
    readonly degraded?: readonly string[];
  };
  readonly links?: readonly LinkFinding[];
  readonly note: string;
}

export class ToolError extends Error {
  readonly stage: string;
  readonly retryable: boolean;
  constructor(stage: string, message: string, retryable: boolean) {
    super(message);
    this.name = 'ToolError';
    this.stage = stage;
    this.retryable = retryable;
  }
}

const QUOTE_MAX = 200;
const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** Resolve `path` inside `root`, rejecting anything that escapes it, symlinks included. */
export async function confine(
  root: string,
  path: string | undefined,
): Promise<{ abs: string; rel: string }> {
  const realRoot = await realpath(root);
  const abs = resolve(realRoot, path ?? '.');
  const inside = (p: string): boolean => {
    const r = relative(realRoot, p);
    return r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !isAbsolute(r));
  };
  if (!inside(abs))
    throw new ToolError('input', `Path "${path}" is outside the server root.`, false);
  let real: string;
  try {
    real = await realpath(abs);
  } catch {
    throw new ToolError('input', `Path "${path}" does not exist under the server root.`, false);
  }
  if (!inside(real))
    throw new ToolError('input', `Path "${path}" resolves outside the server root.`, false);
  return { abs: real, rel: relative(realRoot, real).split(sep).join('/') || '.' };
}

/** A read-only file system holding exactly one document. */
function singleFile(name: string, bytes: Uint8Array): FileSystem {
  return {
    list: () => Promise.resolve([name]),
    read: (p) => (p === name ? Promise.resolve(bytes) : Promise.reject(new Error(`No file ${p}`))),
  };
}

/** A read-only view of one real file, under its own name. */
function oneOf(fs: FileSystem, name: string): FileSystem {
  return { list: () => Promise.resolve([name]), read: (p) => fs.read(p) };
}

function finding(l: JsonLink): LinkFinding {
  const fix = l.fix;
  const best = l.verifications[0];
  let suggestion: LinkFinding['suggestion'];
  if (fix?.successor) {
    suggestion = {
      url: fix.edit.replacement,
      kind: 'fix',
      score: fix.successor.score,
      reason: clip(fix.successor.reason, 300),
      ...(fix.successor.evidence
        ? {
            evidence: {
              oldQuote: clip(fix.successor.evidence.oldQuote, QUOTE_MAX),
              newQuote: clip(fix.successor.evidence.newQuote, QUOTE_MAX),
              ...(fix.successor.evidence.oldSource.timestamp
                ? { archivedAt: fix.successor.evidence.oldSource.timestamp }
                : {}),
            },
          }
        : {}),
    };
  } else if (fix?.archive) {
    suggestion = {
      url: fix.edit.replacement,
      kind: 'fix',
      reason: `Archived copy from ${fix.archive.timestamp}; no live successor was proven.`,
    };
  } else if (best && best.score > 0 && best.rejected !== 'malformed-response') {
    suggestion = {
      url: best.url,
      kind: 'suggestion',
      score: best.score,
      reason: clip(`${best.rejected ? `Not applied (${best.rejected}). ` : ''}${best.reason}`, 300),
    };
  }
  return {
    file: l.file,
    line: l.line,
    column: l.column,
    url: l.url,
    verdict: l.verdict,
    cause: l.cause,
    needsHuman: l.needsHuman,
    ...(suggestion ? { suggestion } : {}),
  };
}

export interface CheckLinksDeps {
  readonly root: string;
  readonly env: Env;
  /** Injected for tests; defaults to the shared Node provider builder. */
  readonly makeDeps?: (fs: FileSystem, root: string) => ScanDeps;
}

export async function checkLinks(
  args: CheckLinksArgs,
  deps: CheckLinksDeps,
): Promise<CheckLinksResult> {
  const input = InputSchema.parse(args);
  let resolved;
  try {
    resolved = resolveConfig({
      env: deps.env,
      options: input.maxLinks !== undefined ? { limits: { maxLinks: input.maxLinks } } : {},
    });
  } catch (err) {
    throw new ToolError('config', err instanceof Error ? err.message : String(err), false);
  }
  const { config, credentials, degraded } = resolved;

  let fs: FileSystem;
  let scanned: string;
  let root = deps.root;
  if (input.content !== undefined) {
    const name = (input.path ?? 'inline.md').replace(/^\/+/, '');
    if (name.includes('..'))
      throw new ToolError('input', 'The inline document name must not contain "..".', false);
    fs = singleFile(name, new TextEncoder().encode(input.content));
    scanned = `${name} (inline)`;
  } else {
    const { abs, rel } = await confine(deps.root, input.path);
    const info = await stat(abs);
    if (info.isDirectory()) {
      root = abs;
      fs = nodeFileSystem(abs);
      scanned = rel;
    } else {
      fs = oneOf(nodeFileSystem(await realpath(deps.root)), rel);
      root = await realpath(deps.root);
      scanned = rel;
    }
  }

  const scanDeps = deps.makeDeps
    ? deps.makeDeps(fs, root)
    : { ...buildProviders({ config, credentials, root }).deps, fs };

  let report: RunReport;
  try {
    report = await scan(scanDeps, { config, degraded, root: scanned });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ToolError('scan', msg, !/Model ID not found|Invalid configuration/.test(msg));
  }

  const links = report.results.map(jsonLink);
  const counts: Partial<Record<Verdict, number>> = {};
  for (const v of VERDICTS) if (report.counts[v] > 0) counts[v] = report.counts[v];
  const fixes = report.results.filter((r) => editFor(r) !== undefined).length;

  return {
    summary: {
      scanned,
      links: links.length,
      counts,
      fixes,
      needsHuman: links.filter((l) => l.needsHuman).length,
      partial: report.truncated !== undefined,
      ...(report.truncated ? { partialReason: report.truncated } : {}),
      ...(report.degraded.reasons.length > 0 ? { degraded: report.degraded.reasons } : {}),
    },
    ...(input.detail === false
      ? {}
      : { links: links.filter((l) => l.verdict !== 'ALIVE').map(finding) }),
    note: 'No file was changed. ALIVE links are counted in the summary and omitted from the detail. A "fix" was proven with quotes checked against both pages (or is an archived copy); a "suggestion" needs a human.',
  };
}
