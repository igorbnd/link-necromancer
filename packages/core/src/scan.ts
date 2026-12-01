/**
 * `scan()`: the whole pipeline in one call (task 15.1).
 *
 *   exhume -> probe -> autopsy -> resurrect -> verify -> adjudicate
 *
 * Everything outside core is injected, so the CLI, the dashboard, the Action and the MCP server
 * differ only in what they pass in. `scan` never writes: it returns a report, and edits are
 * derived from it by `collectEdits`. Delivery (files, PRs) belongs to the host.
 *
 * One link can never abort a run. A stage that throws becomes an error on that link's result
 * and the link is flagged for a human. The run itself stops early only for a stated limit (the
 * link cap, the byte cap or the wall-clock budget, task 15.3), and says so in the report.
 */
import { adjudicate } from './adjudicate/index.js';
import { loadBaseline, type Baseline } from './autopsy/baseline.js';
import { autopsy } from './autopsy/index.js';
import type { ResolvedConfig } from './config/schema.js';
import { editFor } from './deliver/edits.js';
import { exhume, type ExhumeResult } from './exhume/index.js';
import type {
  Candidate,
  Condition,
  DegradedMode,
  Edit,
  LinkRef,
  LinkResult,
  ProbeResult,
  RunReport,
  Truncation,
  Verification,
} from './model/types.js';
import { isInconclusive, VERDICTS, type Verdict } from './model/verdict.js';
import type { Archive, FileSystem, Git, HttpClient, Llm, Search } from './providers/types.js';
import { findCandidates } from './resurrect/candidates.js';
import { verifyAll } from './verify/index.js';

export interface ScanDeps {
  readonly fs: FileSystem;
  readonly git?: Git;
  /** Wrap with the cache and limiter before passing in. Core adds neither. */
  readonly http: HttpClient;
  readonly archive: Archive;
  /** Absent means degraded discovery. */
  readonly search?: Search;
  /** Absent means degraded verification: no fix can be applied. */
  readonly llm?: Llm;
  readonly now?: () => number;
  /** Reports cache hit and miss counts in the run stats. */
  readonly cacheStats?: () => { readonly hits: number; readonly misses: number };
}

/** Coarse progress for a host's progress bar. Pure notification: it never changes a result. */
export type ScanProgressEvent =
  | { readonly kind: 'stage'; readonly stage: string }
  | {
      readonly kind: 'progress';
      readonly stage: string;
      readonly done: number;
      readonly total: number;
    };

export interface ScanOptions {
  /** Called as the run moves through stages and finishes links. Optional; absent means silent. */
  readonly onProgress?: (event: ScanProgressEvent) => void;
  readonly config: ResolvedConfig;
  /** Which capabilities are missing, from `describeDegradation`. Stated in the report. */
  readonly degraded: DegradedMode;
  /** Shown in the report. Defaults to `.`. */
  readonly root?: string;
  readonly changedOnly?: { readonly base: string };
  /**
   * Scan only links whose normalized document URL is in this set. A host that has to split a scan
   * across invocations (the dashboard's Workflow steps) uses it to give each step a fixed share.
   */
  readonly onlyUrls?: ReadonlySet<string>;
  /**
   * Links already extracted by an earlier `exhume()` call. When given, files are not read or
   * parsed again: a host that splits a scan into steps parses once, not once per step.
   */
  readonly links?: readonly LinkRef[];
  /** Links processed at once. Defaults to the probe global concurrency. */
  readonly concurrency?: number;
}

/** Run `fn` over `items` with at most `limit` in flight, never starting new work once `stop()` is true. */
async function pool<T>(
  items: readonly T[],
  limit: number,
  stop: () => boolean,
  fn: (item: T, index: number) => Promise<void>,
): Promise<number> {
  let next = 0;
  let started = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !stop()) {
      const i = next++;
      started++;
      await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return started;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function scan(deps: ScanDeps, options: ScanOptions): Promise<RunReport> {
  const { config } = options;
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const startedAt = new Date(started).toISOString();

  // A wrong model ID fails the run here, with the available IDs, not link by link (req 10.4).
  await deps.llm?.ensureReady?.();

  const emit = (event: ScanProgressEvent): void => {
    try {
      options.onProgress?.(event);
    } catch {
      // A broken progress listener never affects the scan.
    }
  };
  emit({ kind: 'stage', stage: 'exhume' });

  const found: ExhumeResult = options.links
    ? { links: options.links, fileErrors: [], skipped: [], warnings: [], filesScanned: 0 }
    : await exhume(
    { fs: deps.fs, ...(deps.git ? { git: deps.git } : {}) },
    config,
    {
      limits: {
        ...(config.limits.maxFiles !== undefined ? { maxFiles: config.limits.maxFiles } : {}),
        ...(config.limits.maxTotalBytes !== undefined
          ? { maxTotalBytes: config.limits.maxTotalBytes }
          : {}),
      },
      ...(options.changedOnly ? { changedOnly: options.changedOnly } : {}),
    },
  );

  // Task 15.3: cap by unique document URL, in the order links first appear.
  let truncated: Truncation | undefined = found.truncated;
  let links: readonly LinkRef[] = options.onlyUrls
    ? found.links.filter((l) => options.onlyUrls?.has(l.docUrl))
    : found.links;
  const maxLinks = config.limits.maxLinks;
  if (maxLinks !== undefined) {
    const keep = new Set<string>();
    for (const l of links) {
      if (keep.size < maxLinks) keep.add(l.docUrl);
    }
    if (new Set(links.map((l) => l.docUrl)).size > keep.size) truncated = 'max-links';
    links = links.filter((l) => keep.has(l.docUrl));
  }

  emit({ kind: 'stage', stage: 'links' });
  const probes = new Map<string, Promise<ProbeResult>>();
  const probeOnce = (url: string): Promise<ProbeResult> => {
    let p = probes.get(url);
    if (!p) {
      p = deps.http.get(url);
      probes.set(url, p);
    }
    return p;
  };

  const results = new Array<LinkResult | undefined>(links.length);
  const budget = config.limits.budgetMs;
  let outOfBudget = false;
  const stop = (): boolean => {
    if (budget !== undefined && now() - started > budget) outOfBudget = true;
    return outOfBudget;
  };

  async function processLink(link: LinkRef): Promise<LinkResult> {
    let stage = 'probe';
    let probe: ProbeResult | undefined;
    let condition: Condition | undefined;
    const notes: string[] = [];
    try {
      probe = await probeOnce(link.docUrl);

      stage = 'autopsy';
      let baselineP: Promise<Baseline> | undefined;
      const baseline = (): Promise<Baseline> => (baselineP ??= loadBaseline(deps.archive, link));
      condition = await autopsy(
        { ...(deps.llm ? { llm: deps.llm } : {}) },
        link,
        probe,
        config,
        baseline,
      );

      let candidates: Candidate[] = [];
      let verifications: Verification[] = [];
      let best: Verification | undefined;

      // Nothing to resurrect when the link may well be fine: an inconclusive probe is flagged
      // as it is, which also spends none of a constrained host's subrequest budget.
      const inconclusive = isInconclusive(condition.cause, condition.signals);
      if (condition.cause !== 'OK' && !inconclusive) {
        stage = 'archive';
        const base = await baseline();
        if (base.error) notes.push(`archive: ${base.error}`);
        if (base.snapshot) condition = { ...condition, snapshot: base.snapshot };

        stage = 'resurrect';
        const discovered = await findCandidates(
          { http: deps.http, ...(deps.search ? { search: deps.search } : {}) },
          link,
          probe,
          condition.snapshot?.page,
          config,
        );
        candidates = discovered.candidates;
        notes.push(...discovered.errors);

        stage = 'verify';
        const verified = await verifyAll(
          { ...(deps.llm ? { llm: deps.llm } : {}) },
          link,
          condition.snapshot,
          candidates,
          config,
        );
        verifications = verified.verifications;
        best = verified.best;
      }

      stage = 'adjudicate';
      const { verdict, action } = adjudicate(condition, best, config);
      return {
        link,
        probe,
        condition,
        candidates,
        verifications,
        ...(best ? { best } : {}),
        verdict,
        action,
        needsHuman: action === 'flag',
        ...(notes.length > 0 ? { error: { stage: 'partial', message: notes.join('; ') } } : {}),
      };
    } catch (err) {
      // The link is flagged and the run continues. The cause stays whatever the autopsy had
      // already established; with nothing established it is reported as a network failure.
      const c: Condition = condition ?? {
        cause: 'NETWORK_ERROR',
        decidedBy: 'degraded',
        signals: [`stage-error:${stage}`],
        needsHuman: true,
      };
      return {
        link,
        ...(probe ? { probe } : {}),
        condition: c,
        candidates: [],
        verifications: [],
        verdict: 'UNRESOLVED',
        action: 'flag',
        needsHuman: true,
        error: { stage, message: message(err) },
      };
    }
  }

  const concurrency = options.concurrency ?? config.probe.globalConcurrency;
  let finished = 0;
  const processed = await pool(links, concurrency, stop, async (link, i) => {
    results[i] = await processLink(link);
    emit({ kind: 'progress', stage: 'links', done: ++finished, total: links.length });
  });
  if (outOfBudget && processed < links.length) truncated = 'budget';

  const done = results.filter((r): r is LinkResult => r !== undefined);
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const r of done) counts[r.verdict]++;

  const cache = deps.cacheStats?.();
  return {
    schemaVersion: 1,
    startedAt,
    root: options.root ?? '.',
    results: done,
    counts,
    fileErrors: found.fileErrors,
    warnings: found.warnings,
    degraded: options.degraded,
    ...(truncated ? { truncated } : {}),
    stats: {
      linksFound: found.links.length,
      linksProbed: probes.size,
      cacheHits: cache?.hits ?? 0,
      cacheMisses: cache?.misses ?? 0,
      elapsedMs: now() - started,
      tokens: { prompt: 0, completion: 0 },
    },
  };
}

/** The edits a report calls for, one per `replace` result. Nothing is written. */
export function collectEdits(report: Pick<RunReport, 'results'>): Edit[] {
  return report.results.flatMap((r) => {
    const e = editFor(r);
    return e ? [e] : [];
  });
}
