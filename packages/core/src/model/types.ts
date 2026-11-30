/**
 * Pipeline data model. See `.kiro/specs/core-pipeline/design.md` § Data models.
 *
 * Two conventions run through all of it:
 *
 * - **Byte spans, not line/column, are the edit currency.** Line and column exist for display.
 *   Carrying `[byteStart, byteEnd)` from the parser to the patcher is the only way to guarantee
 *   that a fix changes only the URL bytes in a file with CRLF endings, a BOM, or multi-byte
 *   characters earlier in the line.
 * - **`Uint8Array`, never `Buffer`.** Core runs on Cloudflare Workers as well as Node, where
 *   `Buffer` does not exist (requirement 12.3).
 */

import type { Action, Cause, Verdict } from './verdict.js';

/** Where in the source syntax a link was found. */
export type LinkContext =
  'md-inline' | 'md-reference' | 'md-autolink' | 'md-bare' | 'html-attr' | 'code-comment';

/** A link as found in a file, with the exact bytes it occupies. */
export interface LinkRef {
  /** Stable across runs: hash of file + byteStart + rawUrl. */
  readonly id: string;
  /** Repo-relative, posix separators. */
  readonly file: string;
  /** 1-based, for display. */
  readonly line: number;
  /** 1-based character column, for display. */
  readonly column: number;
  /** Inclusive byte offset of the URL token. The edit currency. */
  readonly byteStart: number;
  /** Exclusive byte offset. */
  readonly byteEnd: number;
  /** Exactly the bytes between byteStart and byteEnd, as written. */
  readonly rawUrl: string;
  /** Normalized, fragment removed. Probe work is deduplicated by this. */
  readonly docUrl: string;
  /** Without the leading '#'. */
  readonly fragment?: string;
  readonly linkText?: string;
  /** Nearest heading above the link in its file. */
  readonly enclosingHeading?: string;
  readonly context: LinkContext;
  /** ISO 8601, from git blame. Absent when blame is unavailable. */
  readonly addedAt?: string;
  readonly addedCommit?: string;
  /** Set when the date is inferred rather than blamed, e.g. earliest commit touching the file. */
  readonly addedAtApproximate?: boolean;
}

/** How a request failed below the HTTP layer. Never collapsed into one category (req 4.3). */
export type NetworkErrorKind =
  'dns' | 'tls' | 'timeout' | 'connection-reset' | 'too-many-redirects' | 'blocked' | 'other';

/** A page reduced to what the pipeline compares. Raw HTML is never carried past this. */
export interface PageContent {
  readonly title?: string;
  /** h1–h3 in document order. */
  readonly headings: readonly string[];
  /** Boilerplate-stripped main text, capped. */
  readonly mainText: string;
  readonly textLength: number;
  /** Characters of main text that sit inside links. Absent when zero or not measured. */
  readonly linkTextChars?: number;
}

export interface ProbeResult {
  readonly docUrl: string;
  /** 2xx after redirects. */
  readonly ok: boolean;
  readonly status?: number;
  readonly redirectChain: readonly string[];
  readonly finalUrl?: string;
  readonly contentType?: string;
  readonly bodyTruncated: boolean;
  readonly page?: PageContent;
  readonly networkError?: NetworkErrorKind;
  readonly elapsedMs: number;
  readonly fromCache: boolean;
}

export interface ArchiveSnapshot {
  /** Human-facing snapshot URL, used as a replacement and in evidence. */
  readonly url: string;
  /**
   * The `id_` variant, used for content comparison. Always compare with this: the plain
   * snapshot URL injects the Wayback toolbar into the DOM and skews every similarity score.
   */
  readonly rawUrl: string;
  readonly timestamp: string;
  readonly status: number;
  readonly page?: PageContent;
}

/** Which tier of the autopsy reached the conclusion. Recorded for every link (req 5.7). */
export type DecidedBy =
  'status' | 'network' | 'heuristics' | 'similarity' | 'classifier' | 'degraded';

/** The outcome of the autopsy: why this link is or is not broken. */
export interface Condition {
  readonly cause: Cause;
  readonly decidedBy: DecidedBy;
  /** Named signals that fired, e.g. 'soft404-title', 'redirect-to-root'. */
  readonly signals: readonly string[];
  /** 0..1, present when tier 2 ran. */
  readonly similarity?: number;
  readonly snapshot?: ArchiveSnapshot;
  readonly needsHuman: boolean;
}

export type CandidateSource = 'redirect' | 'search' | 'archive';

export interface Candidate {
  /** Normalized. */
  readonly url: string;
  readonly source: CandidateSource;
  readonly searchRank?: number;
  readonly page?: PageContent;
}

/**
 * The quote pair behind a fix. `grounded` is the gate that makes the evidence claim real:
 * both quotes must be located in their source text or the candidate is rejected outright,
 * whatever its score.
 */
export interface Evidence {
  readonly oldQuote: string;
  readonly newQuote: string;
  readonly oldSource: {
    readonly kind: 'archive' | 'source-file';
    readonly url?: string;
    readonly timestamp?: string;
  };
  readonly newSource: { readonly url: string };
  readonly grounded: boolean;
}

export type RejectionReason =
  'below-threshold' | 'ungrounded-quote' | 'malformed-response' | 'no-evidence';

export interface TokenUsage {
  readonly prompt: number;
  readonly completion: number;
}

export interface AnchorRepair {
  readonly original: string;
  readonly repaired?: string;
  readonly lost: boolean;
}

export interface Verification {
  readonly candidate: Candidate;
  /** 0..1. */
  readonly score: number;
  readonly reason: string;
  readonly evidence?: Evidence;
  readonly rejected?: RejectionReason;
  readonly anchor?: AnchorRepair;
  readonly tokens?: TokenUsage;
}

/**
 * A byte-exact replacement.
 *
 * `expected` is the staleness guard and the idempotency mechanism. Before splicing, the applier
 * compares the bytes currently at the span: equal to `expected` means apply; equal to
 * `replacement` means already applied, skip silently; neither means stale, skip with a warning.
 */
export interface Edit {
  readonly file: string;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly expected: string;
  readonly replacement: string;
}

/** Everything the pipeline concluded about one link. */
export interface LinkResult {
  readonly link: LinkRef;
  readonly probe?: ProbeResult;
  readonly condition: Condition;
  readonly candidates: readonly Candidate[];
  readonly verifications: readonly Verification[];
  readonly best?: Verification;
  readonly verdict: Verdict;
  readonly action: Action;
  /** Present if and only if `action === 'replace'`. */
  readonly edit?: Edit;
  readonly needsHuman: boolean;
  /** Set when a stage errored for this link; the run continues regardless. */
  readonly error?: { readonly stage: string; readonly message: string };
}

export interface FileError {
  readonly file: string;
  readonly message: string;
}

/** Why a run stopped short, if it did. */
export type Truncation = 'max-links' | 'budget' | 'max-files' | 'max-bytes';

export interface RunStats {
  readonly linksFound: number;
  readonly linksProbed: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly elapsedMs: number;
  readonly tokens: TokenUsage;
}

/** Which capabilities were unavailable, and why. Always surfaced in the report (req 10.5–10.6). */
export interface DegradedMode {
  readonly llm: boolean;
  readonly search: boolean;
  readonly reasons: readonly string[];
}

export interface RunReport {
  /** Bumped when the JSON report shape changes. */
  readonly schemaVersion: 1;
  readonly startedAt: string;
  readonly root: string;
  readonly results: readonly LinkResult[];
  readonly counts: Readonly<Record<Verdict, number>>;
  readonly fileErrors: readonly FileError[];
  /** Run-level notices, e.g. a shallow clone truncating link dates. */
  readonly warnings?: readonly string[];
  readonly degraded: DegradedMode;
  readonly truncated?: Truncation;
  readonly stats: RunStats;
}
