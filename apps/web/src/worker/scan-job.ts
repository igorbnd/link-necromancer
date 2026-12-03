/**
 * The scan job (graveyard-dashboard task 4): what a Workflow instance runs, as plain functions
 * over injected dependencies, so every step is testable without Workers.
 *
 * There is no pipeline logic here. A "stage" in this file is a Workflow step that calls the same
 * `core.scan()` the CLI calls, over a subset of the repository. The steps are:
 *
 *   plan      list files, read them, find links with core `exhume`, cut to the plan's caps,
 *             and split the files into batches small enough for one Workflow step
 *   batch(i)  run `scan()` over batch i's files; store that slice of the report
 *   finalize  merge the slices into one report
 *
 * File contents are kept in KV between steps, so a retried or later step never re-reads GitHub,
 * and every provider answer goes through the shared KV cache. Contents are never returned by the
 * API (requirement 3.5); only the patch, derived from them, is.
 */
import {
  applyEdits,
  cachedHttpClient,
  createHttpClient,
  createLimiter,
  createOpenAiLlm,
  createTavilySearch,
  createWaybackArchive,
  describeDegradation,
  exhume,
  jsonLink,
  NecroConfig,
  PROVIDER_NAMES,
  ProviderCache,
  renderUnifiedDiff,
  scan,
  VERDICTS,
  withCache,
} from '@necro/core';
import type {
  Archive,
  DegradedMode,
  Edit,
  JsonLink,
  JsonReport,
  LinkRef,
  Llm,
  ResolvedConfig,
  RunStats,
  ScanDeps,
  Search,
  Truncation,
  Verdict,
  FileSystem,
} from '@necro/core';
import { createGithubFs, resolveCommit, type RepoRef } from './github-fs.js';
import { createBudget, guardedFetch, type FetchFn } from './guard.js';
import { kvCacheStore, type KvLike } from './kv.js';

export type Plan = 'free' | 'paid';

export interface Caps {
  readonly maxLinks: number;
  readonly batchLinks: number;
  readonly maxFiles: number;
  readonly maxBytes: number;
  /** Largest page body read per probe. HTML parsing is the CPU-heavy part of a free-plan step. */
  readonly maxBodyBytes: number;
}

/** Design, "Tiered caps". Free is tight because the free plan's step and subrequest limits are. */
export const CAPS: Record<Plan, Caps> = {
  free: {
    maxLinks: 10,
    batchLinks: 2,
    // The plan step makes one tree request plus one read per file, all in one invocation, and
    // the free plan allows 50 external subrequests per invocation. 1 + 40 leaves headroom.
    maxFiles: 40,
    maxBytes: 32 * 1024 * 1024,
    maxBodyBytes: 64 * 1024,
  },
  paid: {
    maxLinks: 50,
    batchLinks: 10,
    maxFiles: 200,
    maxBytes: 32 * 1024 * 1024,
    maxBodyBytes: 512 * 1024,
  },
};

export interface JobEnv {
  readonly kv: KvLike;
  readonly fetch: FetchFn;
  readonly plan: Plan;
  readonly githubToken?: string;
  readonly nebiusApiKey?: string;
  readonly tavilyApiKey?: string;
  readonly classifierModel?: string;
  readonly verifierModel?: string;
  readonly now?: () => number;
  /** Breadcrumbs for `wrangler tail`. Never given a secret or file contents. */
  readonly trace?: (message: string) => void;
}

/** One step's share: the unique URLs to probe and the files that contain them. */
export interface Batch {
  readonly urls: readonly string[];
  readonly files: readonly string[];
}

export const STAGES = ['plan', 'scan', 'finalize'] as const;
export type StageName = (typeof STAGES)[number];

export interface JobMeta {
  readonly id: string;
  readonly owner: string;
  readonly repo: string;
  readonly ref: string;
  readonly sha: string;
  readonly subdirectory?: string;
  readonly plan: Plan;
  readonly createdAt: string;
  readonly status: 'queued' | 'running' | 'done' | 'failed';
  readonly stage?: StageName;
  readonly error?: { readonly stage: string; readonly message: string };
  /** The share of the scan each Workflow step takes, set by `plan`. */
  readonly batches?: readonly Batch[];
  readonly batchesDone?: number;
  /** Why the scan covers less than the whole repository, in words for the UI. */
  readonly partial?: readonly string[];
  readonly truncated?: Truncation;
  readonly linksFound?: number;
  readonly warnings?: readonly string[];
}

const DAY = 86_400;
const key = {
  meta: (id: string) => `job:${id}`,
  src: (id: string, path: string) => `src:${id}:${path}`,
  part: (id: string, i: number) => `part:${id}:${i}`,
  links: (id: string) => `links:${id}`,
  report: (id: string) => `report:${id}`,
};

async function readJson<T>(kv: KvLike, k: string): Promise<T | undefined> {
  const raw = await kv.get(k);
  return raw === null ? undefined : (JSON.parse(raw) as T);
}
const writeJson = (kv: KvLike, k: string, v: unknown): Promise<void> =>
  kv.put(k, JSON.stringify(v), { expirationTtl: DAY });

export const getMeta = (env: JobEnv, id: string): Promise<JobMeta | undefined> =>
  readJson<JobMeta>(env.kv, key.meta(id));
async function patchMeta(env: JobEnv, id: string, patch: Partial<JobMeta>): Promise<JobMeta> {
  const meta = await getMeta(env, id);
  if (!meta) throw new Error(`Unknown scan job ${id}`);
  const next = { ...meta, ...patch };
  await writeJson(env.kv, key.meta(id), next);
  return next;
}

/** The pipeline configuration for a plan. Models are config, never hardcoded (tech rules). */
export function jobConfig(
  env: JobEnv,
  caps: Caps,
  maxLinks: number = caps.maxLinks,
): ResolvedConfig {
  const hasModels = env.classifierModel !== undefined && env.verifierModel !== undefined;
  return NecroConfig.parse({
    probe: {
      maxBodyBytes: caps.maxBodyBytes,
      retries: 1,
      timeoutMs: 8000,
      perHostConcurrency: 1,
      perHostMinIntervalMs: 250,
      globalConcurrency: 4,
    },
    // A step that runs long is cut cleanly rather than hitting the 5 minute Workflow step timeout.
    limits: { maxLinks, maxFiles: caps.maxFiles, budgetMs: 120_000 },
    cacheMode: 'prefer-cache',
    ...(hasModels
      ? { llm: { classifierModel: env.classifierModel, verifierModel: env.verifierModel } }
      : {}),
  });
}

export function jobDegradation(env: JobEnv, config: ResolvedConfig): DegradedMode {
  return describeDegradation(config, {
    nebiusApiKey: env.nebiusApiKey,
    tavilyApiKey: env.tavilyApiKey,
    githubToken: env.githubToken,
  });
}

/** `POST /api/scan`: validate the repository is public, pin a commit, and create the job record. */
export async function createJob(
  env: JobEnv,
  input: RepoRef & { subdirectory?: string },
  id: string,
): Promise<JobMeta> {
  const { sha, ref } = await resolveCommit({
    owner: input.owner,
    repo: input.repo,
    ...(input.ref ? { ref: input.ref } : {}),
    ...(env.githubToken ? { token: env.githubToken } : {}),
    fetch: env.fetch,
  });
  const meta: JobMeta = {
    id,
    owner: input.owner,
    repo: input.repo,
    ref,
    sha,
    ...(input.subdirectory ? { subdirectory: input.subdirectory } : {}),
    plan: env.plan,
    createdAt: new Date((env.now ?? Date.now)()).toISOString(),
    status: 'queued',
  };
  await writeJson(env.kv, key.meta(id), meta);
  return meta;
}

/**
 * Split the unique URLs, in order, into batches of at most `batchLinks` (task 4.4). The free plan
 * allows 50 external subrequests per Workflow step, and a link costs several, so the batch size is
 * a hard limit on URLs, not on files: one file with ten links must become five steps, not one.
 */
export function planBatches(
  linksByFile: ReadonlyMap<string, readonly string[]>,
  batchLinks: number,
): Batch[] {
  const filesByUrl = new Map<string, string[]>();
  for (const [file, urls] of linksByFile) {
    for (const u of urls) {
      const files = filesByUrl.get(u) ?? [];
      if (!files.includes(file)) files.push(file);
      filesByUrl.set(u, files);
    }
  }
  const unique = [...filesByUrl.keys()];
  const batches: Batch[] = [];
  for (let i = 0; i < unique.length; i += batchLinks) {
    const urls = unique.slice(i, i + batchLinks);
    const files = [...new Set(urls.flatMap((u) => filesByUrl.get(u) ?? []))].sort();
    batches.push({ urls, files });
  }
  return batches;
}

/** A read-only `FileSystem` over the file contents the plan step stored. */
export function kvFileSystem(env: JobEnv, id: string, files: readonly string[]): FileSystem {
  return {
    list: () => Promise.resolve(files),
    read: async (path) => {
      const text = await env.kv.get(key.src(id, path));
      if (text === null) throw new Error(`${path} is not in the scan snapshot`);
      return new TextEncoder().encode(text);
    },
  };
}

export async function stepPlan(env: JobEnv, id: string): Promise<JobMeta> {
  const meta = await getMeta(env, id);
  if (!meta) throw new Error(`Unknown scan job ${id}`);
  await patchMeta(env, id, { status: 'running', stage: 'plan' });

  const caps = CAPS[meta.plan];
  const budget = createBudget(caps.maxBytes);
  const gfs = createGithubFs({
    owner: meta.owner,
    repo: meta.repo,
    sha: meta.sha,
    ...(env.githubToken ? { token: env.githubToken } : {}),
    ...(meta.subdirectory ? { subdirectory: meta.subdirectory } : {}),
    fetch: guardedFetch(env.fetch, budget),
    maxFiles: caps.maxFiles,
  });

  // Read through a recorder so later steps never go back to GitHub.
  const stored = new Map<string, string>();
  const recording: FileSystem = {
    list: (o) => gfs.list(o),
    read: async (path) => {
      const bytes = await gfs.read(path);
      stored.set(path, new TextDecoder('utf-8', { fatal: false }).decode(bytes));
      return bytes;
    },
  };
  const config = jobConfig(env, caps);
  const found = await exhume({ fs: recording }, config);
  for (const [path, text] of stored)
    await env.kv.put(key.src(id, path), text, { expirationTtl: DAY });

  // Cap by unique URL, in order, the way `scan()` does.
  const linksByFile = new Map<string, string[]>();
  const kept = new Set<string>();
  let capped = false;
  for (const l of found.links) {
    if (!kept.has(l.docUrl)) {
      if (kept.size >= caps.maxLinks) {
        capped = true;
        continue;
      }
      kept.add(l.docUrl);
    }
    linksByFile.set(l.file, [...(linksByFile.get(l.file) ?? []), l.docUrl]);
  }
  const batches = planBatches(linksByFile, caps.batchLinks);
  // Keep the extracted links, so a batch step never parses Markdown again. On the free plan a
  // step has 10 ms of CPU, and re-parsing a large README in every step exceeded it.
  await writeJson(
    env.kv,
    key.links(id),
    found.links.filter((l) => kept.has(l.docUrl)),
  );

  const partial: string[] = [];
  if (gfs.treeTruncated)
    partial.push('GitHub truncated the repository tree, so only part of it was listed.');
  if (gfs.capped)
    partial.push(`Scanned the first ${caps.maxFiles} of ${gfs.matched} Markdown files.`);
  if (capped)
    partial.push(
      `Scanned the first ${caps.maxLinks} unique links. Run the CLI for the whole repository.`,
    );
  if (found.truncated === 'max-bytes') partial.push('The scan hit its size limit.');

  return patchMeta(env, id, {
    stage: 'scan',
    batches,
    batchesDone: 0,
    linksFound: found.links.length,
    warnings: found.warnings,
    ...(partial.length > 0 ? { partial } : {}),
    ...(capped
      ? { truncated: 'max-links' as const }
      : gfs.capped
        ? { truncated: 'max-files' as const }
        : {}),
  });
}

interface Part {
  readonly links: JsonLink[];
  readonly stats: RunStats;
  readonly fileErrors: { file: string; message: string }[];
  readonly warnings: string[];
  readonly truncated?: Truncation;
}

/** Build the providers a batch needs. Every one goes through the shared KV cache. */
export function buildJobDeps(
  env: JobEnv,
  config: ResolvedConfig,
  fs: FileSystem,
): { deps: ScanDeps; cache: ProviderCache } {
  const caps = CAPS[env.plan];
  const budget = createBudget(caps.maxBytes);
  // Only requests to the pages a repository links to go through the guard. The providers talk to
  // fixed, trusted hosts (Wayback, Tavily, the model API) and do not set `redirect: 'manual'`,
  // which the guard demands, so they use the plain fetch.
  const probeFetch = guardedFetch(env.fetch, budget);
  const doFetch = env.fetch;
  const cache = new ProviderCache({ store: kvCacheStore(env.kv), mode: 'prefer-cache' });
  const limiter = createLimiter(config.probe);
  const rawHttp = createHttpClient({ fetch: probeFetch, config: config.probe, limiter });
  const http = cachedHttpClient(rawHttp, cache, config.probe);
  const archive = withCache<Archive>(
    PROVIDER_NAMES.archive,
    createWaybackArchive({
      fetch: doFetch,
      http: rawHttp,
      userAgent: config.probe.userAgent,
      limiter,
    }),
    cache,
    ['nearest', 'fetchSnapshot'],
  );
  const search: Search | undefined = env.tavilyApiKey
    ? withCache<Search>(
        PROVIDER_NAMES.search,
        createTavilySearch({
          apiKey: env.tavilyApiKey,
          fetch: doFetch,
          maxMainTextChars: config.probe.maxMainTextChars,
        }),
        cache,
        ['search', 'extract'],
      )
    : undefined;
  const llm: Llm | undefined =
    env.nebiusApiKey && config.llm
      ? withCache<Llm>(
          PROVIDER_NAMES.llm,
          createOpenAiLlm({
            apiKey: env.nebiusApiKey,
            config: config.llm,
            verify: config.verify,
            fetch: doFetch,
          }),
          cache,
          ['classify', 'verify'],
        )
      : undefined;
  return {
    cache,
    deps: {
      fs,
      http,
      archive,
      ...(search ? { search } : {}),
      ...(llm ? { llm } : {}),
      now: env.now ?? Date.now,
      cacheStats: () => cache.stats,
    },
  };
}

export async function stepBatch(
  env: JobEnv,
  id: string,
  index: number,
  depsOverride?: ScanDeps,
): Promise<void> {
  const meta = await getMeta(env, id);
  const batch = meta?.batches?.[index];
  if (!meta || !batch) throw new Error(`No batch ${index} for scan job ${id}`);
  await patchMeta(env, id, { status: 'running', stage: 'scan' });

  const caps = CAPS[meta.plan];
  const config = jobConfig(env, caps);
  const fs = kvFileSystem(env, id, batch.files);
  const { deps } = depsOverride ? { deps: depsOverride } : buildJobDeps(env, config, fs);
  const report = await scan(depsOverride ? { ...depsOverride, fs } : deps, {
    config,
    degraded: jobDegradation(env, config),
    root: `${meta.owner}/${meta.repo}`,
    onlyUrls: new Set(batch.urls),
    links: ((await readJson<LinkRef[]>(env.kv, key.links(id))) ?? []).filter((l) =>
      batch.urls.includes(l.docUrl),
    ),
  });

  const part: Part = {
    links: report.results.map(jsonLink),
    stats: report.stats,
    fileErrors: [...report.fileErrors],
    warnings: [...(report.warnings ?? [])],
    ...(report.truncated ? { truncated: report.truncated } : {}),
  };
  await writeJson(env.kv, key.part(id, index), part);
  await patchMeta(env, id, { batchesDone: Math.max(meta.batchesDone ?? 0, index + 1) });
}

export function emptyCounts(): Record<Verdict, number> {
  return Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
}

/** Merge the parts so far into a report. Also used for the partial report while a scan runs. */
export async function mergeReport(
  env: JobEnv,
  meta: JobMeta,
  complete: boolean,
): Promise<JobReport> {
  const parts: Part[] = [];
  for (let i = 0; i < (meta.batches?.length ?? 0); i++) {
    const p = await readJson<Part>(env.kv, key.part(meta.id, i));
    if (p) parts.push(p);
  }
  const links = parts.flatMap((p) => p.links);
  const counts = emptyCounts();
  for (const l of links) counts[l.verdict]++;
  const config = jobConfig(env, CAPS[meta.plan]);
  const degraded = jobDegradation(env, config);
  const sum = (f: (s: RunStats) => number): number => parts.reduce((n, p) => n + f(p.stats), 0);
  const truncated = meta.truncated ?? parts.find((p) => p.truncated)?.truncated;
  return {
    schemaVersion: 1,
    tool: { name: 'link-necromancer', version: '0.1.0' },
    startedAt: meta.createdAt,
    root: `${meta.owner}/${meta.repo}`,
    summary: {
      counts,
      fixes: links.filter((l) => l.fix !== undefined).length,
      needsHuman: links.filter((l) => l.needsHuman).length,
    },
    degraded,
    ...(truncated ? { truncated } : {}),
    warnings: [...(meta.warnings ?? []), ...parts.flatMap((p) => p.warnings)],
    fileErrors: parts.flatMap((p) => p.fileErrors),
    stats: {
      linksFound: meta.linksFound ?? 0,
      linksProbed: sum((s) => s.linksProbed),
      cacheHits: sum((s) => s.cacheHits),
      cacheMisses: sum((s) => s.cacheMisses),
      elapsedMs: sum((s) => s.elapsedMs),
      tokens: { prompt: 0, completion: 0 },
    },
    links,
    complete,
    ...(meta.partial ? { partialReasons: meta.partial } : {}),
    repo: { owner: meta.owner, name: meta.repo, ref: meta.ref, sha: meta.sha },
  };
}

/** What the API returns: the core JSON report shape, without `config`, plus job context. */
export type JobReport = Omit<JsonReport, 'config'> & {
  readonly complete: boolean;
  readonly partialReasons?: readonly string[];
  readonly repo: {
    readonly owner: string;
    readonly name: string;
    readonly ref: string;
    readonly sha: string;
  };
};

export async function stepFinalize(env: JobEnv, id: string): Promise<JobReport> {
  const meta = await getMeta(env, id);
  if (!meta) throw new Error(`Unknown scan job ${id}`);
  await patchMeta(env, id, { stage: 'finalize' });
  const report = await mergeReport(env, meta, true);
  await writeJson(env.kv, key.report(id), report);
  await patchMeta(env, id, { status: 'done' });
  return report;
}

export async function failJob(
  env: JobEnv,
  id: string,
  stage: string,
  message: string,
): Promise<void> {
  const meta = await getMeta(env, id);
  if (!meta) return;
  await writeJson(env.kv, key.meta(id), {
    ...meta,
    status: 'failed',
    error: { stage, message: message.slice(0, 300) },
  });
}

export interface JobView {
  readonly job: Pick<
    JobMeta,
    'id' | 'owner' | 'repo' | 'ref' | 'sha' | 'status' | 'stage' | 'error' | 'plan' | 'createdAt'
  > & {
    readonly batches: number;
    readonly batchesDone: number;
  };
  readonly report?: JobReport;
}

/** `GET /api/scan/:id`: status, plus the report so far (task 4.5). Never file contents. */
export async function jobView(env: JobEnv, id: string): Promise<JobView | undefined> {
  const meta = await getMeta(env, id);
  if (!meta) return undefined;
  const done =
    meta.status === 'done' ? await readJson<JobReport>(env.kv, key.report(id)) : undefined;
  const report = done ?? (meta.batches ? await mergeReport(env, meta, false) : undefined);
  return {
    job: {
      id: meta.id,
      owner: meta.owner,
      repo: meta.repo,
      ref: meta.ref,
      sha: meta.sha,
      status: meta.status,
      ...(meta.stage ? { stage: meta.stage } : {}),
      ...(meta.error ? { error: meta.error } : {}),
      plan: meta.plan,
      createdAt: meta.createdAt,
      batches: meta.batches?.length ?? 0,
      batchesDone: meta.batchesDone ?? 0,
    },
    ...(report ? { report } : {}),
  };
}

/** `GET /api/scan/:id/patch` (task 4.7): the report's edits as one unified diff. */
export async function jobPatch(env: JobEnv, id: string): Promise<string | undefined> {
  const report = await readJson<JobReport>(env.kv, key.report(id));
  if (!report) return undefined;
  const edits: Edit[] = report.links.flatMap((l) => (l.fix ? [l.fix.edit] : []));
  const files = new Map<string, Uint8Array>();
  for (const f of new Set(edits.map((e) => e.file))) {
    const text = await env.kv.get(key.src(id, f));
    if (text !== null) files.set(f, new TextEncoder().encode(text));
  }
  const result = applyEdits(files, edits);
  const changes = [...result.files].map(([file, after]) => ({
    file,
    before: files.get(file) as Uint8Array,
    after,
  }));
  return renderUnifiedDiff(changes);
}
