/**
 * Stage 1: exhume. Walks the files, extracts links with exact byte spans, drops the ones that are
 * not worth probing, and dates each one from git blame.
 *
 * One bad file never aborts the run (requirement 1.9): a file that cannot be read or parsed
 * becomes a `FileError` and the walk continues.
 */
import type { ResolvedConfig } from '../config/schema.js';
import type { FileError, LinkRef } from '../model/types.js';
import { sha256Hex } from '../providers/cache.js';
import type { FileSystem, Git } from '../providers/types.js';
import { normalizeUrl } from '../url/normalize.js';
import { blameFile, SHALLOW_WARNING } from './blame.js';
import { discoverFiles } from './discover.js';
import { filterUrl, type SkipReason } from './filter.js';
import { extractMarkdownLinks } from './markdown.js';

export interface ExhumeDeps {
  readonly fs: FileSystem;
  /** Absent means no dates: every `addedAt` stays unset (requirement 3.2). */
  readonly git?: Git;
}

export interface ExhumeLimits {
  readonly maxFiles?: number;
  /** Stop reading once this many bytes have been read in total. */
  readonly maxTotalBytes?: number;
}

export interface ExhumeOptions {
  readonly limits?: ExhumeLimits;
  /** Restrict to files changed between this ref and HEAD (requirement 3.5). */
  readonly changedOnly?: { readonly base: string };
}

export interface SkippedLink {
  readonly file: string;
  readonly rawUrl: string;
  readonly reason: SkipReason | 'unparseable';
}

export interface ExhumeResult {
  readonly links: readonly LinkRef[];
  readonly fileErrors: readonly FileError[];
  readonly skipped: readonly SkippedLink[];
  readonly warnings: readonly string[];
  readonly filesScanned: number;
  /** Set when a limit stopped the walk early. */
  readonly truncated?: 'max-files' | 'max-bytes';
}

const BOM = [0xef, 0xbb, 0xbf] as const;

function decode(bytes: Uint8Array): { text: string; byteBase: number } {
  const hasBom = BOM.every((b, i) => bytes[i] === b);
  const body = hasBom ? bytes.subarray(3) : bytes;
  // `fatal` turns invalid UTF-8 into an error, which becomes a per-file error. Replacing bytes
  // with U+FFFD would make every later byte offset wrong.
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
  return { text, byteBase: hasBom ? 3 : 0 };
}

export async function exhume(
  deps: ExhumeDeps,
  config: Pick<ResolvedConfig, 'extraction' | 'normalize'>,
  options: ExhumeOptions = {},
): Promise<ExhumeResult> {
  const warnings: string[] = [];
  const fileErrors: FileError[] = [];
  const skipped: SkippedLink[] = [];
  const links: LinkRef[] = [];

  let only: Set<string> | undefined;
  if (options.changedOnly) {
    const changed = await deps.git?.changedFiles(options.changedOnly.base);
    if (changed === undefined) {
      warnings.push(
        `Could not list files changed since ${options.changedOnly.base}; scanning every file.`,
      );
    } else only = new Set(changed);
  }

  if (deps.git && (await deps.git.isShallow().catch(() => false))) warnings.push(SHALLOW_WARNING);

  const discovered = await discoverFiles(deps.fs, config.extraction, only);
  const maxFiles = options.limits?.maxFiles;
  const files = maxFiles !== undefined ? discovered.slice(0, maxFiles) : discovered;
  let truncated: ExhumeResult['truncated'] =
    files.length < discovered.length ? 'max-files' : undefined;
  let bytesRead = 0;
  let scanned = 0;

  for (const file of files) {
    try {
      const bytes = await deps.fs.read(file);
      bytesRead += bytes.length;
      const maxBytes = options.limits?.maxTotalBytes;
      if (maxBytes !== undefined && bytesRead > maxBytes) {
        truncated = 'max-bytes';
        break;
      }
      scanned++;
      const { text, byteBase } = decode(bytes);
      const mdx = file.toLowerCase().endsWith('.mdx');
      const raw = extractMarkdownLinks(text, { mdx, byteBase });
      const blame = deps.git && raw.length > 0 ? await blameFile(deps.git, file) : undefined;
      for (const r of raw) {
        const verdict = filterUrl(r.rawUrl);
        if (!verdict.keep) {
          skipped.push({ file, rawUrl: r.rawUrl, reason: verdict.reason });
          continue;
        }
        const norm = normalizeUrl(r.rawUrl, { trackingParams: config.normalize.trackingParams });
        if (!norm.ok) {
          skipped.push({ file, rawUrl: r.rawUrl, reason: 'unparseable' });
          continue;
        }
        const when = blame?.get(r.line);
        links.push({
          id: (await sha256Hex(`${file}\n${r.byteStart}\n${r.rawUrl}`)).slice(0, 16),
          file,
          line: r.line,
          column: r.column,
          byteStart: r.byteStart,
          byteEnd: r.byteEnd,
          rawUrl: r.rawUrl,
          docUrl: norm.docUrl,
          ...(norm.fragment !== undefined ? { fragment: norm.fragment } : {}),
          ...(r.linkText ? { linkText: r.linkText } : {}),
          ...(r.enclosingHeading ? { enclosingHeading: r.enclosingHeading } : {}),
          context: r.context,
          ...(when ? { addedAt: when.addedAt, addedCommit: when.commit } : {}),
        });
      }
    } catch (err) {
      fileErrors.push({ file, message: err instanceof Error ? err.message : String(err) });
    }
  }

  return {
    links,
    fileErrors,
    skipped,
    warnings,
    filesScanned: scanned,
    ...(truncated ? { truncated } : {}),
  };
}
