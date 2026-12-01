/**
 * Builds the real provider set for a run on Node: the CLI and the MCP server share it
 * (necro-cli requirement 1.3). Node-only, so it lives behind `@necro/core/node`.
 *
 * Every provider is wrapped in the core cache decorator, so `--cache` governs all of them
 * identically: `live` records, `prefer-cache` reads then fetches, `replay` never reaches the
 * network, `off` bypasses the store. A provider whose credential is absent is simply not built,
 * which is the degraded mode core already understands; it is reported, not thrown.
 *
 * Credentials are read from the resolved `Credentials` (which come from the environment only)
 * and handed straight to the provider constructors. Nothing here logs, formats or returns one.
 */
import {
  cachedHttpClient,
  createHttpClient,
  createLimiter,
  createOpenAiLlm,
  createTavilySearch,
  createWaybackArchive,
  PROVIDER_NAMES,
  ProviderCache,
  withCache,
} from '../index.js';
import type {
  Archive,
  CacheEvent,
  Credentials,
  FetchLike,
  Llm,
  ResolvedConfig,
  ScanDeps,
  Search,
} from '../index.js';
import { FileCacheStore } from './cache-store-node.js';
import { nodeFileSystem } from './fs-node.js';
import { nodeGit } from './git-node.js';

export interface BuildProvidersOptions {
  readonly config: ResolvedConfig;
  readonly credentials: Credentials;
  /** Directory being scanned. */
  readonly root: string;
  /** Injected for tests. Defaults to the global `fetch`. */
  readonly fetch?: FetchLike;
  /** Injected for tests and for replaying fixtures recorded at a fixed time. */
  readonly now?: () => Date;
  readonly onCacheEvent?: (event: CacheEvent) => void;
}

export interface Providers {
  readonly deps: ScanDeps;
  readonly cache: ProviderCache;
}

const globalFetch: FetchLike = (input, init) => fetch(input, init);

export function buildProviders(o: BuildProvidersOptions): Providers {
  const { config, credentials } = o;
  const doFetch = o.fetch ?? globalFetch;
  const mode = config.cacheMode;

  const cache = new ProviderCache({
    // `off` never touches the store, so do not create a directory for it.
    store: new FileCacheStore({ dir: config.cacheDir }),
    mode,
    ...(o.now ? { now: o.now } : {}),
    ...(o.onCacheEvent ? { onEvent: o.onCacheEvent } : {}),
  });

  const limiter = createLimiter(config.probe);
  const rawHttp = createHttpClient({ fetch: doFetch, config: config.probe, limiter });
  const http = cachedHttpClient(rawHttp, cache, config.probe);

  // Snapshot content is read through the uncached client; the Archive wrapper caches the result.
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

  const search: Search | undefined =
    credentials.tavilyApiKey === undefined
      ? undefined
      : withCache<Search>(
          PROVIDER_NAMES.search,
          createTavilySearch({
            apiKey: credentials.tavilyApiKey,
            fetch: doFetch,
            maxMainTextChars: config.probe.maxMainTextChars,
          }),
          cache,
          ['search', 'extract'],
        );

  let llm: Llm | undefined;
  if (credentials.nebiusApiKey !== undefined && config.llm !== undefined) {
    const real = createOpenAiLlm({
      apiKey: credentials.nebiusApiKey,
      config: config.llm,
      verify: config.verify,
    });
    const cached = withCache<Llm>(PROVIDER_NAMES.llm, real, cache, ['classify', 'verify']);
    // Model validation calls GET /v1/models, which is network. Replay and its recorded answers
    // must never reach out, and there is nothing to validate when nothing will be called.
    llm =
      mode === 'replay'
        ? (Object.create(cached, {
            ensureReady: { value: () => Promise.resolve(), enumerable: false },
          }) as Llm)
        : cached;
  }

  const deps: ScanDeps = {
    fs: nodeFileSystem(o.root),
    git: nodeGit(o.root),
    http,
    archive,
    ...(search ? { search } : {}),
    ...(llm ? { llm } : {}),
    ...(o.now ? { now: () => o.now!().getTime() } : {}),
    cacheStats: () => cache.stats,
  };
  return { deps, cache };
}
