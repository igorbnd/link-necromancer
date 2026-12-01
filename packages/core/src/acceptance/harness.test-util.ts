/**
 * Shared setup for acceptance tests: the haunted repo with its real git history, and every
 * provider replaying `fixtures/cache`. No network is reachable from here. Every provider
 * underneath the cache throws, so a call the fixtures do not cover fails loudly.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NecroConfig, type NecroConfigInput, type ResolvedConfig } from '../config/schema.js';
import type { Llm } from '../providers/types.js';
import { FileCacheStore } from '../providers/cache-store-node.js';
import { ProviderCache, withCache } from '../providers/cache.js';
import { FIXTURE_RECORDED_AT } from '../providers/haunted-fixtures.js';
import { nodeFileSystem } from '../providers/fs-node.js';
import { nodeGit } from '../providers/git-node.js';
import { PROVIDER_NAMES, type Archive, type HttpClient, type Search } from '../providers/types.js';
import { scan, type ScanDeps } from '../scan.js';
import type { RunReport } from '../model/types.js';

export const HAUNTED = fileURLToPath(new URL('../../../../fixtures/haunted-repo', import.meta.url));
export const CACHE_DIR = fileURLToPath(new URL('../../../../fixtures/cache', import.meta.url));

export interface ExpectedLink {
  readonly id: string;
  readonly file: string;
  readonly rawUrl: string;
  readonly verdict: string;
  readonly cause: string;
}
export interface ExpectedFile {
  readonly links: ExpectedLink[];
  readonly variants: {
    id: string;
    baseId: string;
    config: NecroConfigInput['deliver'];
    verdict: string;
    cause: string;
  }[];
  readonly notExtracted: { rawUrl: string }[];
}
export const expected = JSON.parse(
  readFileSync(join(HAUNTED, 'expected.json'), 'utf8'),
) as ExpectedFile;

export function buildHauntedRepo(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'haunted-acc-'));
  execFileSync('bash', [join(HAUNTED, 'build.sh'), dir], { stdio: 'ignore' });
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const never = (what: string) => (): never => {
  throw new Error(`${what} reached the network in a replay test`);
};

/** Optional per-provider overrides for tests that need a different verifier. */
export interface ReplayOverrides {
  /** `null` runs without a model (degraded). An object replaces the replayed model entirely. */
  readonly llm?: Llm | null;
  /** `null` runs without search (degraded discovery). */
  readonly search?: Search | null;
}

export function replayDeps(
  dir: string,
  over: ReplayOverrides = {},
): { deps: ScanDeps; cache: ProviderCache } {
  const cache = new ProviderCache({
    store: new FileCacheStore({ dir: CACHE_DIR }),
    mode: 'replay',
    now: () => FIXTURE_RECORDED_AT,
  });
  const http = withCache<HttpClient>(PROVIDER_NAMES.http, { get: never('http') }, cache, ['get']);
  const archive = withCache<Archive>(
    PROVIDER_NAMES.archive,
    { nearest: never('archive.nearest'), fetchSnapshot: never('archive.fetchSnapshot') },
    cache,
    ['nearest', 'fetchSnapshot'],
  );
  const search = withCache<Search>(
    PROVIDER_NAMES.search,
    { search: never('search'), extract: never('extract') },
    cache,
    ['search', 'extract'],
  );
  const llm = withCache<Llm>(
    PROVIDER_NAMES.llm,
    {
      classify: never('llm.classify'),
      verify: never('llm.verify'),
      listModels: () => Promise.resolve([]),
    },
    cache,
    ['classify', 'verify'],
  );
  const deps: ScanDeps = {
    fs: nodeFileSystem(dir),
    git: nodeGit(dir),
    http,
    archive,
    ...(over.search === null ? {} : { search }),
    ...(over.llm === null ? {} : { llm: over.llm ?? llm }),
    now: () => FIXTURE_RECORDED_AT.getTime(),
    cacheStats: () => cache.stats,
  };
  return { deps, cache };
}

export function runHaunted(
  dir: string,
  config: Partial<NecroConfigInput> = {},
  over: ReplayOverrides = {},
  root: string = dir,
): Promise<RunReport> {
  const resolved: ResolvedConfig = NecroConfig.parse(config);
  const { deps } = replayDeps(dir, over);
  return scan(deps, {
    config: resolved,
    degraded: { llm: over.llm === null, search: over.search === null, reasons: [] },
    root,
  });
}
