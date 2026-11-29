/**
 * Config resolution: file → environment → explicit options, then validate (requirement 10.1).
 *
 * This is a pure function and does no filesystem work, because core runs on Cloudflare Workers
 * too (requirement 12.1). The host reads `necro.config.*` and passes the parsed object in; the
 * CLI does that, the Worker passes nothing.
 */

import type { Credentials } from '../model/credentials.js';
import type { DegradedMode } from '../model/types.js';
import { NecroConfig, validateCoherence } from './schema.js';
import type { NecroConfigInput, ResolvedConfig } from './schema.js';

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(message: string, problems: readonly string[] = []) {
    super(problems.length > 0 ? `${message}\n  - ${problems.join('\n  - ')}` : message);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

/** Key names that must never appear in a committed config file (requirement 10.2). */
const CREDENTIAL_KEY = /(api[\s_-]?key|secret|token|password|credential|authorization)/i;

/**
 * Walks a config file object looking for anything credential-shaped.
 *
 * Credentials in a config file are a leak waiting to be committed, so this is an error rather
 * than a warning that gets ignored. Returns the dotted paths found, never the values.
 */
export function findCredentialKeys(value: unknown, path: readonly string[] = []): string[] {
  if (value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => findCredentialKeys(item, [...path, String(i)]));
  }

  const found: string[] = [];
  for (const [key, val] of Object.entries(value)) {
    const here = [...path, key];
    if (CREDENTIAL_KEY.test(key)) found.push(here.join('.'));
    else found.push(...findCredentialKeys(val, here));
  }
  return found;
}

type Plain = Record<string, unknown>;

function isPlainObject(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep merge where a later source wins. Arrays replace rather than concatenate. */
function merge(base: Plain, overlay: Plain): Plain {
  const out: Plain = { ...base };
  for (const [key, val] of Object.entries(overlay)) {
    if (val === undefined) continue;
    const existing = out[key];
    out[key] = isPlainObject(existing) && isPlainObject(val) ? merge(existing, val) : val;
  }
  return out;
}

export type Env = Readonly<Record<string, string | undefined>>;

function num(raw: string | undefined, label: string, problems: string[]): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    problems.push(`${label} must be a number, got ${JSON.stringify(raw)}`);
    return undefined;
  }
  return parsed;
}

/**
 * Config values readable from the environment, for CI and the Worker where there is no file.
 * Deliberately a small set: the common knobs, not a mirror of the whole schema.
 */
function fromEnv(env: Env, problems: string[]): Plain {
  const overlay: Plain = {};

  const llm: Plain = {};
  if (env.NECRO_LLM_BASE_URL !== undefined) llm.baseUrl = env.NECRO_LLM_BASE_URL;
  if (env.NECRO_CLASSIFIER_MODEL !== undefined) llm.classifierModel = env.NECRO_CLASSIFIER_MODEL;
  if (env.NECRO_VERIFIER_MODEL !== undefined) llm.verifierModel = env.NECRO_VERIFIER_MODEL;
  if (Object.keys(llm).length > 0) overlay.llm = llm;

  const threshold = num(env.NECRO_THRESHOLD, 'NECRO_THRESHOLD', problems);
  if (threshold !== undefined) overlay.verify = { confidenceThreshold: threshold };

  const limits: Plain = {};
  const maxLinks = num(env.NECRO_MAX_LINKS, 'NECRO_MAX_LINKS', problems);
  if (maxLinks !== undefined) limits.maxLinks = maxLinks;
  const budget = num(env.NECRO_BUDGET_SECONDS, 'NECRO_BUDGET_SECONDS', problems);
  if (budget !== undefined) limits.budgetMs = budget * 1000;
  if (Object.keys(limits).length > 0) overlay.limits = limits;

  if (env.NECRO_CACHE_MODE !== undefined) overlay.cacheMode = env.NECRO_CACHE_MODE;
  if (env.NECRO_CACHE_DIR !== undefined) overlay.cacheDir = env.NECRO_CACHE_DIR;
  if (env.NECRO_FAIL_ON !== undefined) {
    overlay.failOn = env.NECRO_FAIL_ON.split(/[\s,]+/).filter((s) => s.length > 0);
  }

  return overlay;
}

/** Credentials come only from the environment (requirement 10.2). */
export function credentialsFromEnv(env: Env): Credentials {
  return {
    nebiusApiKey: env.NEBIUS_API_KEY || undefined,
    tavilyApiKey: env.TAVILY_API_KEY || undefined,
    githubToken: env.GITHUB_TOKEN || undefined,
  };
}

/**
 * Works out which capabilities are unavailable, so the report can say so.
 *
 * A silent degradation is worse than a missing feature, because the output still looks
 * authoritative (requirements 10.5, 10.6).
 */
export function describeDegradation(
  config: ResolvedConfig,
  credentials: Credentials,
): DegradedMode {
  const reasons: string[] = [];

  const llmConfigured = config.llm !== undefined;
  const llmKeyed = credentials.nebiusApiKey !== undefined;
  const llm = !llmConfigured || !llmKeyed;

  if (!llmKeyed) {
    reasons.push(
      'NEBIUS_API_KEY is not set: heuristics and archive comparison only. No fix will be ' +
        'applied automatically, because verification cannot produce quoted evidence.',
    );
  } else if (!llmConfigured) {
    reasons.push(
      'No llm block in config: set classifierModel and verifierModel to enable ' +
        'zombie classification and verification.',
    );
  }

  const search = credentials.tavilyApiKey === undefined;
  if (search) {
    reasons.push(
      'TAVILY_API_KEY is not set: successor discovery is limited to the final redirect ' +
        'target and the archive snapshot.',
    );
  }

  return { llm, search, reasons };
}

export interface ResolveInput {
  /** Parsed contents of `necro.config.*`, if the host found one. */
  readonly file?: unknown;
  readonly env?: Env;
  /** Explicit call-site options. Highest precedence. */
  readonly options?: NecroConfigInput;
}

export interface ResolveResult {
  readonly config: ResolvedConfig;
  readonly credentials: Credentials;
  readonly degraded: DegradedMode;
}

/**
 * Resolves configuration from all three sources, in precedence order.
 *
 * Throws `ConfigError` with every problem listed at once, rather than failing on the first.
 * Someone fixing a config file should see the whole list.
 */
export function resolveConfig(input: ResolveInput = {}): ResolveResult {
  const env = input.env ?? {};
  const problems: string[] = [];

  let fileLayer: Plain = {};
  if (input.file !== undefined && input.file !== null) {
    if (!isPlainObject(input.file)) {
      throw new ConfigError('Config file must export an object.');
    }

    const leaked = findCredentialKeys(input.file);
    if (leaked.length > 0) {
      throw new ConfigError(
        'Credentials must not appear in a config file; read them from the environment instead.',
        leaked.map((p) => `${p} — remove this key`),
      );
    }
    fileLayer = input.file;
  }

  const merged = merge(merge(fileLayer, fromEnv(env, problems)), input.options ?? {});

  const parsed = NecroConfig.safeParse(merged);
  if (!parsed.success) {
    problems.push(
      ...parsed.error.issues.map((issue) => {
        const where = issue.path.length > 0 ? issue.path.join('.') : '(root)';
        return `${where}: ${issue.message}`;
      }),
    );
    throw new ConfigError('Invalid configuration.', problems);
  }

  problems.push(...validateCoherence(parsed.data));
  if (problems.length > 0) {
    throw new ConfigError('Invalid configuration.', problems);
  }

  const credentials = credentialsFromEnv(env);
  return {
    config: parsed.data,
    credentials,
    degraded: describeDegradation(parsed.data, credentials),
  };
}
