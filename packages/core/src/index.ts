/**
 * Link Necromancer core pipeline.
 *
 * The seven stages, and the task that builds each one
 * (see `.kiro/specs/core-pipeline/tasks.md`):
 *
 *   1 exhume      extract links with exact byte spans        task 6
 *   2 probe       fetch, classify failures, rate limit       task 7
 *   3 autopsy     zombie detection in escalating tiers       task 9
 *   4 resurrect   gather candidate successors                task 11
 *   5 verify      prove a candidate, grounded in quotes      task 12
 *   6 adjudicate  pure verdict precedence                    task 13
 *   7 deliver     reports, byte-exact edits, unified diff    task 14
 *
 * Two invariants hold across all of it (`.kiro/steering/product.md`):
 * no fix without two grounded quotes, and edits touch only the URL bytes.
 *
 * This file is the single public entry point, and it must never import a Node built-in:
 * core runs on Cloudflare Workers as well as Node (requirement 12.1). Node-only and
 * Workers-only code lives in adapter modules that only their host imports.
 *
 * `scan()` lands in task 15.1.
 */

export {
  ACTION_FOR,
  ACTIONS,
  CAUSES,
  isBroken,
  isCause,
  isReplacement,
  isVerdict,
  needsAttention,
  VERDICTS,
} from './model/verdict.js';
export type { Action, Cause, Verdict } from './model/verdict.js';

export type {
  AnchorRepair,
  ArchiveSnapshot,
  Candidate,
  CandidateSource,
  Condition,
  DecidedBy,
  DegradedMode,
  Edit,
  Evidence,
  FileError,
  LinkContext,
  LinkRef,
  LinkResult,
  NetworkErrorKind,
  PageContent,
  ProbeResult,
  RejectionReason,
  RunReport,
  RunStats,
  TokenUsage,
  Truncation,
  Verification,
} from './model/types.js';

export { credentialValues } from './model/credentials.js';
export type { Credentials } from './model/credentials.js';

export {
  AutopsyConfig,
  CacheMode,
  DeliverConfig,
  ExtractionConfig,
  LimitsConfig,
  LlmConfig,
  NecroConfig,
  NormalizeConfig,
  ProbeConfig,
  ResurrectConfig,
  validateCoherence,
  VerifyConfig,
} from './config/schema.js';
export type { NecroConfigInput, ResolvedConfig } from './config/schema.js';

export {
  ConfigError,
  credentialsFromEnv,
  describeDegradation,
  findCredentialKeys,
  resolveConfig,
} from './config/load.js';
export type { Env, ResolveInput, ResolveResult } from './config/load.js';

// Provider cache. The host-specific stores — cache-store-node.ts and
// cache-store-workers.ts — are deliberately NOT exported here: importing the Node one from
// this entry point would pull node:fs into the Workers bundle (requirement 12.4).
export {
  ENVELOPE_VERSION,
  MemoryCacheStore,
  readEnvelope,
  TieredCacheStore,
  wrapEnvelope,
} from './providers/cache-store.js';
export type { CacheEnvelope, CacheStore } from './providers/cache-store.js';

export {
  bucketStamp,
  CacheMissError,
  canonicalize,
  deriveKey,
  ProviderCache,
  sha256Hex,
  withCache,
} from './providers/cache.js';
export type {
  CacheEvent,
  CacheKeyParts,
  CallOptions,
  DateBucket,
  MethodOptions,
  ProviderCacheOptions,
} from './providers/cache.js';

export { arraySink, LEVELS, Logger } from './log/logger.js';
export type { Level, LoggerOptions, LogRecord, LogSink } from './log/logger.js';

export { patternRedactor, REDACTED, Redactor } from './log/redact.js';
export { headingSlugs, pageAnchors, slugify } from './url/anchor.js';
export { DEFAULT_TRACKING_PARAMS, normalizeUrl } from './url/normalize.js';
export type {
  NormalizedUrl,
  NormalizeOptions,
  NormalizeResult,
  UnparseableUrl,
} from './url/normalize.js';
export { exhume } from './exhume/index.js';
export type { ExhumeDeps, ExhumeOptions, ExhumeResult, SkippedLink } from './exhume/index.js';
export { filterUrl } from './exhume/filter.js';
export type { FilterResult, SkipReason } from './exhume/filter.js';
export { parseBlamePorcelain } from './exhume/blame.js';
export type { LineBlame } from './exhume/blame.js';
export type { FileSystem, Git } from './providers/types.js';
export { cachedHttpClient, createHttpClient } from './probe/client.js';
export type { FetchLike, ProbeClientOptions } from './probe/client.js';
export { classifyError } from './probe/classify.js';
export { createLimiter } from './probe/limiter.js';
export type { Limiter, LimiterOptions } from './probe/limiter.js';
export { backoffDelay, isRetryable, parseRetryAfter, withRetry } from './probe/retry.js';
export { DEFAULT_MAX_MAIN_TEXT_CHARS, extractMain } from './text/extract-main.js';
export { scan, collectEdits } from './scan.js';
export type { ScanDeps, ScanOptions, ScanProgressEvent } from './scan.js';
export { adjudicate, decideVerdict, isVerifiedSuccessor } from './adjudicate/index.js';
export { autopsy, decideBySimilarity } from './autopsy/index.js';
export { isGoodSnapshot } from './autopsy/snapshot.js';
export { findCandidates } from './resurrect/candidates.js';
export { verifyAll, verifyCandidate, selectBest } from './verify/index.js';
export { isGrounded, normalizeForGrounding } from './verify/ground.js';
export { repairAnchor } from './url/anchor.js';
export type { AnchorOutcome } from './url/anchor.js';
export {
  applyEdits,
  editFor,
  invertEdits,
  replacementFor,
  safeDestination,
} from './deliver/edits.js';
export type { ApplyOptions, ApplyResult, FileOutcome } from './deliver/edits.js';
export {
  jsonLink,
  REPORT_SCHEMA_VERSION,
  serializeReport,
  toJsonReport,
} from './deliver/report-json.js';
export type { JsonLink, JsonReport } from './deliver/report-json.js';
export { toMarkdownReport } from './deliver/report-md.js';
export { createWaybackArchive, ArchiveUnavailableError } from './providers/archive-wayback.js';
export { createTavilySearch, SearchUnavailableError } from './providers/search-tavily.js';
export {
  createOpenAiLlm,
  MalformedResponseError,
  ModelValidationError,
} from './providers/llm-openai.js';
export { PROVIDER_NAMES } from './providers/types.js';
export type { Archive, HttpClient, Llm, Search } from './providers/types.js';
export { renderUnifiedDiff, unifiedDiff } from './deliver/diff.js';
export type { FileChange } from './deliver/diff.js';
export { similarity } from './autopsy/similarity.js';
export type { SimilarityOptions, SimilarityBreakdown } from './autopsy/similarity.js';
export { inconclusiveReason, isInconclusive } from './model/verdict.js';
