/**
 * Provider interfaces (design.md § Provider interfaces).
 *
 * Only the cached, network-facing providers are here: `HttpClient`, `Archive`, `Search` and `Llm`.
 * `FileSystem` and `Git` are host adapters and arrive with the exhume task.
 *
 * Cache names. When wrapped by `withCache`, each provider uses the name below, so a recorded
 * fixture is addressed by `(name, method, args)`:
 *
 *   http.get(docUrl)               archive.nearest(docUrl, addedAt)    archive.fetchSnapshot(snapshot)
 *   search.search(query, opts)     search.extract(urls)                llm.classify(input)
 *   llm.verify(input)
 *
 * `fixtures/cache/` is recorded against exactly these shapes (see `haunted-fixtures.ts`).
 */
import type { ArchiveSnapshot, PageContent, ProbeResult } from '../model/types.js';

export const PROVIDER_NAMES = {
  http: 'http',
  archive: 'archive',
  search: 'search',
  llm: 'llm',
} as const;

export interface HttpClient {
  get(url: string, opts?: { timeoutMs?: number; maxBytes?: number }): Promise<ProbeResult>;
}

export interface Archive {
  nearest(url: string, when?: Date): Promise<ArchiveSnapshot | null>;
  fetchSnapshot(snapshot: ArchiveSnapshot): Promise<PageContent | null>;
  save?(url: string): Promise<{ snapshotUrl: string } | null>;
}

export interface SearchHit {
  readonly url: string;
  readonly title: string;
  readonly snippet?: string;
  /** Provider relevance, 0..1. */
  readonly score?: number;
}

export interface SearchOptions {
  readonly includeDomains?: readonly string[];
  readonly maxResults: number;
}

export interface Search {
  search(q: string, opts: SearchOptions): Promise<SearchHit[]>;
  extract(urls: string[]): Promise<Record<string, PageContent>>;
}

/** One side of a comparison, reduced to what a model needs. */
export interface PageDigest {
  readonly url: string;
  readonly title?: string;
  readonly headings: readonly string[];
  /** First 1500 characters of main text. */
  readonly excerpt: string;
}

export interface ClassifyInput {
  readonly archived: PageDigest;
  readonly live: PageDigest;
}

export type ClassifyLabel = 'same' | 'drifted' | 'soft_404' | 'parked' | 'unclear';

export interface ClassifyOutput {
  readonly label: ClassifyLabel;
  readonly reason: string;
}

export interface VerifyInput {
  readonly linkText?: string;
  /** The fragment on the original link, without '#'. */
  readonly fragment?: string;
  readonly original: PageDigest;
  readonly candidate: PageDigest;
}

export interface VerifyOutput {
  /** 0..1. */
  readonly matchScore: number;
  readonly reason: string;
  readonly oldQuote: string;
  readonly newQuote: string;
  readonly sameTopicDifferentContent: boolean;
  readonly anchorSuggestion?: string;
}

export interface Llm {
  classify(input: ClassifyInput): Promise<ClassifyOutput>;
  verify(input: VerifyInput): Promise<VerifyOutput>;
  listModels(): Promise<string[]>;
  /**
   * Check the configured models exist. Called once at the start of a run so a wrong model ID
   * fails the run with the available IDs instead of degrading every link (requirement 10.4).
   */
  ensureReady?(): Promise<void>;
}

/**
 * Host adapters. Unlike the four providers above these are not cached: a file listing and a
 * blame pass describe the working tree being scanned, not an external service.
 *
 * Core never imports `node:fs`. The Node adapters live in `fs-node.ts` and `git-node.ts`; the
 * dashboard supplies a FileSystem over the GitHub API. `write` is deliberately absent from the
 * interface (see `.kiro/steering/structure.md`): the CLI's fix applier takes its own writer.
 */
export interface FileSystem {
  /** Repo-relative paths with `/` separators. With `respectGitignore`, ignored files are omitted. */
  list(options: { readonly respectGitignore: boolean }): Promise<readonly string[]>;
  read(path: string): Promise<Uint8Array>;
}

export interface Git {
  /** Output of `git blame --porcelain -- <file>`, or undefined when unavailable (not a repo, untracked). */
  blamePorcelain(file: string): Promise<string | undefined>;
  isShallow(): Promise<boolean>;
  /** Files changed between `base` and HEAD (`git diff --name-only <base>...HEAD`), or undefined on failure. */
  changedFiles(base: string): Promise<readonly string[] | undefined>;
  /**
   * Files with uncommitted changes (`git status --porcelain`: modified, staged, deleted, renamed
   * and untracked), as paths relative to the working-tree root, or undefined when the directory
   * is not a git working tree. Optional so read-only hosts need not implement it.
   */
  dirtyFiles?(): Promise<readonly string[] | undefined>;
}
