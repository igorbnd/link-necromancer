/**
 * Configuration schema. Every tunable number in the pipeline lives here with its documented
 * default, because these need calibrating against the seeded haunted repo (core task 16.1) and
 * an inline constant cannot be calibrated.
 *
 * Credentials are deliberately absent. They come from the environment only and never from a
 * config file (requirement 10.2); `load.ts` rejects a file that contains them.
 */

import { z } from 'zod';

import { VERDICTS } from '../model/verdict.js';

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;

/** How the provider cache behaves. `replay` throws on a miss, which is what keeps tests offline. */
export const CacheMode = z.enum(['live', 'prefer-cache', 'replay', 'off']);
export type CacheMode = z.infer<typeof CacheMode>;

export const ExtractionConfig = z.object({
  /** Globs added to the default extension set. */
  include: z.array(z.string()).default([]),
  exclude: z.array(z.string()).default([]),
  /** Honour .gitignore. */
  respectGitignore: z.boolean().default(true),
  /**
   * Extract URLs from code comments in source files. Off by default: the comment tokenizer is
   * best-effort for exotic cases (raw strings, nested block comments) and false positives here
   * would propose edits inside code.
   */
  codeComments: z.boolean().default(false),
});

export const NormalizeConfig = z.object({
  /** Stripped from every URL before probing and caching (requirement 2.3). */
  trackingParams: z
    .array(z.string())
    .default([
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'fbclid',
      'gclid',
      'mc_cid',
      'mc_eid',
      'ref',
    ]),
});

export const ProbeConfig = z.object({
  maxRedirects: z.int().min(0).max(50).default(10),
  /** Body read cap. Beyond this the stream is aborted (requirement 4.2). */
  maxBodyBytes: z
    .int()
    .min(1024)
    .default(512 * 1024),
  timeoutMs: z
    .int()
    .min(100)
    .default(15 * SECOND),
  /** Per registrable domain, not per hostname, so subdomains share one budget. */
  perHostConcurrency: z.int().min(1).default(2),
  perHostMinIntervalMs: z.int().min(0).default(500),
  globalConcurrency: z.int().min(1).default(16),
  /** Retries on 429, 5xx and network failure. Never on other 4xx. */
  retries: z.int().min(0).max(10).default(3),
  /** First retry delay. Doubles each attempt, then jitter picks within [d/2, d]. */
  retryBaseDelayMs: z.int().min(0).default(500),
  /** Upper bound for any single wait, including a server's `Retry-After`. */
  retryMaxDelayMs: z
    .int()
    .min(0)
    .default(30 * SECOND),
  /** Main text kept per page after boilerplate stripping (requirement: capped at 20k chars). */
  maxMainTextChars: z.int().min(100).default(20_000),
  cacheTtlMs: z
    .int()
    .min(0)
    .default(24 * HOUR),
  userAgent: z
    .string()
    .default('link-necromancer/0.1 (+https://github.com/igorbnd/link-necromancer)'),
});

export const AutopsyConfig = z.object({
  /** Main-text length below which a page counts as thin. */
  thinContentFloorChars: z.int().min(0).default(200),
  /** Similarity at or above this means the content still matches. */
  aliveAt: z.number().min(0).max(1).default(0.65),
  /** Similarity at or below this means the content materially drifted. */
  driftedBelow: z.number().min(0).max(1).default(0.35),
  /** Composite similarity weights; must sum to 1. */
  weights: z
    .object({
      shingles: z.number().min(0).max(1).default(0.6),
      title: z.number().min(0).max(1).default(0.25),
      headings: z.number().min(0).max(1).default(0.15),
    })
    .refine((w) => Math.abs(w.shingles + w.title + w.headings - 1) < 1e-9, {
      message: 'similarity weights must sum to 1',
    })
    .prefault({}),
  shingleSize: z.int().min(1).max(12).default(5),
});

export const ResurrectConfig = z.object({
  maxCandidates: z.int().min(1).max(20).default(5),
  /** Try the original host first, then its registrable domain, then unrestricted. */
  preferSameDomain: z.boolean().default(true),
});

export const VerifyConfig = z.object({
  /** A fix below this score is never applied. */
  confidenceThreshold: z.number().min(0).max(1).default(0.85),
  /** Characters of each page sent to the verifier. Bounds cost and latency. */
  excerptChars: z.int().min(200).default(3000),
  /** One repair retry on malformed JSON, then the candidate is unverified. */
  repairRetries: z.int().min(0).max(3).default(1),
});

export const LlmConfig = z.object({
  baseUrl: z.url().default('https://api.tokenfactory.nebius.com/v1/'),
  /** Fast model for the tier-3 classifier. No default: validated against /v1/models. */
  classifierModel: z.string().min(1),
  /** Stronger model for final verification. */
  verifierModel: z.string().min(1),
  /** Validate both IDs against GET /v1/models on first use (requirement 10.4). */
  validateModels: z.boolean().default(true),
  timeoutMs: z
    .int()
    .min(1000)
    .default(60 * SECOND),
});

export const DeliverConfig = z.object({
  /**
   * Fall back to a Wayback snapshot when no live successor is verified. Turning this off is
   * what makes the bare PARKED and SOFT_404 verdicts reachable, since rule 2 of the verdict
   * precedence otherwise claims those links first.
   */
  archiveFallback: z.boolean().default(true),
  jsonReportPath: z.string().default('necro-report.json'),
  markdownReportPath: z.string().default('GRAVEYARD.md'),
  /**
   * `necro fix --pr`: when the computed branch exists with no open PR, try `-2` .. `-<n>` before
   * giving up. Default 20, so a repo can have 19 closed or merged PRs for one edit set.
   */
  maxBranchSuffix: z.int().min(2).default(20),
});

export const LimitsConfig = z.object({
  /** Hard cap on unique links probed. Absent means no cap. */
  maxLinks: z.int().min(1).optional(),
  maxFiles: z.int().min(1).optional(),
  maxTotalBytes: z.int().min(1).optional(),
  /** Wall-clock budget. On expiry the run finishes cleanly with what it has. */
  budgetMs: z.int().min(1000).optional(),
});

export const NecroConfig = z.object({
  extraction: ExtractionConfig.prefault({}),
  normalize: NormalizeConfig.prefault({}),
  probe: ProbeConfig.prefault({}),
  autopsy: AutopsyConfig.prefault({}),
  resurrect: ResurrectConfig.prefault({}),
  verify: VerifyConfig.prefault({}),
  /** Absent means heuristics-only degraded mode, which is a supported path. */
  llm: LlmConfig.optional(),
  deliver: DeliverConfig.prefault({}),
  limits: LimitsConfig.prefault({}),
  cacheMode: CacheMode.default('prefer-cache'),
  cacheDir: z.string().default('.necro-cache'),
  /** Verdicts that make the CLI and Action exit non-zero. Empty by default. */
  failOn: z.array(z.enum(VERDICTS)).default([]),
});

/** Input shape: everything optional, defaults applied on parse. */
export type NecroConfigInput = z.input<typeof NecroConfig>;

/** Output shape: fully populated. What the pipeline actually receives. */
export type ResolvedConfig = z.output<typeof NecroConfig>;

/**
 * Cross-field checks that cannot be expressed per-field.
 *
 * Kept separate from the schema so `NecroConfig.parse` stays usable on partial fragments
 * during the file/env/options overlay, with these applied once at the end.
 */
export function validateCoherence(config: ResolvedConfig): string[] {
  const problems: string[] = [];

  if (config.autopsy.driftedBelow >= config.autopsy.aliveAt) {
    problems.push(
      `autopsy.driftedBelow (${config.autopsy.driftedBelow}) must be below autopsy.aliveAt ` +
        `(${config.autopsy.aliveAt}); otherwise no similarity score is ambiguous and tier 3 never runs`,
    );
  }

  if (config.llm === undefined && config.verify.confidenceThreshold <= config.autopsy.aliveAt) {
    // Degraded verification caps its score at aliveAt so it cannot auto-fix (requirement 7.7).
    // If the threshold sat at or below that cap, similarity alone could apply a fix.
    problems.push(
      `verify.confidenceThreshold (${config.verify.confidenceThreshold}) must exceed ` +
        `autopsy.aliveAt (${config.autopsy.aliveAt}) when no LLM is configured, or ` +
        `similarity-only verification could apply a fix without quoted evidence`,
    );
  }

  return problems;
}
