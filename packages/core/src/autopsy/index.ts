/**
 * Stage 3: autopsy. Decides why a probed link is or is not broken, in escalating tiers, and stops
 * at the first tier that is confident (requirement 5.1):
 *
 *   status / network   no page to read: HTTP_ERROR or NETWORK_ERROR
 *   1 heuristics       parked, or soft 404 (free, no network)
 *   2 similarity       archive snapshot vs live page
 *   3 classifier       the small model, only in the ambiguous band
 *   degraded           no model: CONTENT_DRIFT flagged for a human
 *
 * Every condition records which tier decided, the similarity and the signals (requirement 5.7).
 */
import type { ResolvedConfig } from '../config/schema.js';
import type { Cause } from '../model/verdict.js';
import type { ArchiveSnapshot, Condition, LinkRef, ProbeResult } from '../model/types.js';
import type { Llm } from '../providers/types.js';
import type { Baseline } from './baseline.js';
import { digestOf } from './digest.js';
import { tier1 } from './heuristics.js';
import { similarity } from './similarity.js';

export type SimilarityDecision = 'OK' | 'CONTENT_DRIFT' | 'escalate';

/** Requirement 5.4. At or above `aliveAt` is alive, at or below `driftedBelow` is drift. */
export function decideBySimilarity(
  score: number,
  t: { aliveAt: number; driftedBelow: number },
): SimilarityDecision {
  if (score >= t.aliveAt) return 'OK';
  if (score <= t.driftedBelow) return 'CONTENT_DRIFT';
  return 'escalate';
}

export interface AutopsyDeps {
  readonly llm?: Llm;
}

export async function autopsy(
  deps: AutopsyDeps,
  link: LinkRef,
  probe: ProbeResult,
  config: Pick<ResolvedConfig, 'autopsy'>,
  getBaseline: () => Promise<Baseline>,
): Promise<Condition> {
  const cfg = config.autopsy;

  if (probe.networkError !== undefined) {
    return {
      cause: 'NETWORK_ERROR',
      decidedBy: 'network',
      signals: [`network-${probe.networkError}`],
      // `other` and `blocked` say nothing about whether the link is dead (see INCONCLUSIVE_NETWORK_SIGNALS).
      needsHuman: probe.networkError === 'other' || probe.networkError === 'blocked',
    };
  }
  if (!probe.ok) {
    return {
      cause: 'HTTP_ERROR',
      decidedBy: 'status',
      signals: [probe.status === undefined ? 'no-status' : `http-${probe.status}`],
      needsHuman: false,
    };
  }

  // Tier 1. When the body was cut at the read cap, the page text is only its beginning: a "thin"
  // or "link-only" page may just be a long page's navigation. Those two signals are not evidence.
  const truncated = probe.bodyTruncated;
  const t1 = tier1(
    {
      url: link.docUrl,
      ...(probe.finalUrl !== undefined ? { finalUrl: probe.finalUrl } : {}),
      redirectChain: probe.redirectChain,
      ...(probe.page ? { page: probe.page } : {}),
    },
    truncated ? { ...cfg, thinContentFloorChars: 0, ignoreAdOnly: true } : cfg,
  );
  if (t1.cause) {
    return { cause: t1.cause, decidedBy: 'heuristics', signals: t1.signals, needsHuman: false };
  }
  const signals: string[] = [...t1.signals];

  // Tier 2 needs a live page and an archived baseline to compare it with.
  const live = probe.page;
  const baseline = await getBaseline();
  const snapshot = baseline.snapshot;
  if (!live || !snapshot?.page) {
    signals.push('no-baseline');
    return {
      cause: 'OK',
      decidedBy: 'heuristics',
      signals,
      ...(snapshot ? { snapshot } : {}),
      needsHuman: false,
    };
  }

  const sim = similarity(snapshot.page, live, {
    weights: cfg.weights,
    shingleSize: cfg.shingleSize,
  });
  const decision = decideBySimilarity(sim.score, cfg);
  const base = { signals, similarity: sim.score, snapshot } as const;
  if (truncated && decision !== 'OK') {
    // A partial page compares badly with a whole one. Drift cannot be shown from a prefix, and
    // calling a working page drifted is the costlier mistake, so it stays alive and says why.
    return {
      cause: 'OK',
      decidedBy: 'heuristics',
      ...base,
      signals: [...signals, 'body-truncated'],
      needsHuman: false,
    };
  }
  if (decision !== 'escalate') {
    return { cause: decision, decidedBy: 'similarity', ...base, needsHuman: false };
  }

  // Tier 3, or the degraded path (requirement 5.6).
  if (!deps.llm) return degraded(base, 'no-llm');
  try {
    const out = await deps.llm.classify({
      archived: digestOf(snapshot.rawUrl, snapshot.page),
      live: digestOf(probe.finalUrl ?? link.docUrl, live),
    });
    const byLabel: Record<typeof out.label, Cause> = {
      same: 'OK',
      drifted: 'CONTENT_DRIFT',
      soft_404: 'SOFT_404',
      parked: 'PARKED',
      unclear: 'CONTENT_DRIFT',
    };
    return {
      cause: byLabel[out.label],
      decidedBy: 'classifier',
      ...base,
      signals: [...signals, `classifier-${out.label}`],
      needsHuman: out.label === 'unclear',
    };
  } catch {
    return degraded(base, 'classifier-failed');
  }
}

function degraded(
  base: { signals: string[]; similarity: number; snapshot: ArchiveSnapshot },
  why: string,
): Condition {
  return {
    cause: 'CONTENT_DRIFT',
    decidedBy: 'degraded',
    ...base,
    signals: [...base.signals, 'insufficient-confidence', why],
    needsHuman: true,
  };
}
