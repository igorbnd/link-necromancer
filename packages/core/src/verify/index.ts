/**
 * Stage 5: verify (tasks 12.3 to 12.5, requirements 7.1 to 7.7).
 *
 * Each candidate is scored against the archived copy of the original page. A candidate survives
 * only if all of these hold:
 *   - the model answered in a usable shape,
 *   - both quotes are found in their source text (grounding),
 *   - the model did not flag it as same topic but different content,
 *   - the score is at or above the confidence threshold.
 * Rejections record why, so the report can show what was considered and turned down.
 *
 * With no model, similarity alone scores the candidate, capped at `aliveAt`, which sits below the
 * default threshold. Such a candidate is a suggestion for a human and can never become a fix.
 */
import { digestOf } from '../autopsy/digest.js';
import { similarity } from '../autopsy/similarity.js';
import type { ResolvedConfig } from '../config/schema.js';
import type {
  ArchiveSnapshot,
  Candidate,
  Evidence,
  LinkRef,
  Verification,
} from '../model/types.js';
import type { Llm, VerifyInput } from '../providers/types.js';
import { repairAnchor } from '../url/anchor.js';
import { isGrounded } from './ground.js';

export interface VerifyDeps {
  readonly llm?: Llm;
}

type VerifyConfig = Pick<ResolvedConfig, 'verify' | 'autopsy'>;

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

/** A provider outage is an error on the link. A cache miss in replay is a test bug and must be loud. */
function mustPropagate(err: unknown): boolean {
  return err instanceof Error && err.name === 'CacheMissError';
}

export async function verifyCandidate(
  deps: VerifyDeps,
  link: LinkRef,
  snapshot: ArchiveSnapshot | undefined,
  candidate: Candidate,
  config: VerifyConfig,
): Promise<Verification> {
  const old = snapshot?.page;
  const page = candidate.page;
  if (!snapshot || !old || !page) {
    return {
      candidate,
      score: 0,
      reason: 'No archived copy of the original page to compare against, so nothing can be proven.',
      rejected: 'no-evidence',
    };
  }

  // 7.7: no model. Similarity only, capped so it cannot clear the confidence threshold.
  if (!deps.llm) {
    const sim = similarity(old, page, {
      weights: config.autopsy.weights,
      shingleSize: config.autopsy.shingleSize,
    });
    const score = Math.min(sim.score, config.autopsy.aliveAt);
    return {
      candidate,
      score,
      reason: `Similarity ${sim.score.toFixed(2)} by text overlap only. No model was available to check it, so it is a suggestion.`,
      rejected: 'no-evidence',
    };
  }

  const input: VerifyInput = {
    ...(link.linkText ? { linkText: link.linkText } : {}),
    ...(link.fragment ? { fragment: link.fragment } : {}),
    original: digestOf(snapshot.rawUrl, old),
    candidate: digestOf(candidate.url, page),
  };

  let out;
  try {
    out = await deps.llm.verify(input);
  } catch (err) {
    if (mustPropagate(err)) throw err;
    return {
      candidate,
      score: 0,
      reason:
        `The verifier gave no usable answer: ${err instanceof Error ? err.message : String(err)}`.slice(
          0,
          400,
        ),
      rejected: 'malformed-response',
    };
  }

  const score = clamp01(out.matchScore);
  const grounded =
    isGrounded(out.oldQuote, old.mainText) && isGrounded(out.newQuote, page.mainText);
  const evidence: Evidence = {
    oldQuote: out.oldQuote,
    newQuote: out.newQuote,
    oldSource: { kind: 'archive', url: snapshot.url, timestamp: snapshot.timestamp },
    newSource: { url: candidate.url },
    grounded,
  };

  const anchor = link.fragment
    ? repairAnchor(link.fragment, page, out.anchorSuggestion)
    : undefined;

  let rejected: Verification['rejected'];
  if (!grounded) rejected = 'ungrounded-quote';
  else if (out.sameTopicDifferentContent || score < config.verify.confidenceThreshold) {
    rejected = 'below-threshold';
  }

  return {
    candidate,
    score,
    reason: out.reason,
    evidence,
    ...(rejected ? { rejected } : {}),
    ...(anchor ? { anchor } : {}),
  };
}

/** Highest-scoring survivor; ties keep candidate order (redirect, then search rank). */
export function selectBest(verifications: readonly Verification[]): Verification | undefined {
  let best: Verification | undefined;
  for (const v of verifications) {
    if (v.rejected) continue;
    if (!best || v.score > best.score) best = v;
  }
  return best;
}

export async function verifyAll(
  deps: VerifyDeps,
  link: LinkRef,
  snapshot: ArchiveSnapshot | undefined,
  candidates: readonly Candidate[],
  config: VerifyConfig,
): Promise<{ verifications: Verification[]; best?: Verification }> {
  const verifications: Verification[] = [];
  for (const c of candidates)
    verifications.push(await verifyCandidate(deps, link, snapshot, c, config));
  // Best first, so the report lists what was considered in order of promise.
  const ordered = [...verifications].sort((a, b) => b.score - a.score);
  const best = selectBest(verifications);
  return { verifications: ordered, ...(best ? { best } : {}) };
}
