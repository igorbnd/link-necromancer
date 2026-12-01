/**
 * Stage 6: adjudicate. A pure function from the autopsy and the verification to a verdict and
 * its one action (task 13.1). No I/O, so "each verdict maps to exactly one action" and "ALIVE
 * never produces a change" are unit-level properties.
 *
 * Precedence, evaluated top to bottom (requirements, "Verdict precedence"):
 *   1. a verified successor, and the link is not healthy            -> RESURRECTED
 *   2. dead or zombie, archive fallback on, a good snapshot exists  -> ARCHIVED
 *   3. PARKED  4. SOFT_404  5. CONTENT_DRIFT -> DRIFTED  6. HTTP/NETWORK -> UNRESOLVED
 *   7. otherwise                                                    -> ALIVE
 *
 * Rule 1 re-checks the evidence itself instead of trusting the caller. A verification only
 * counts when it is not rejected, both quotes are grounded and the score clears the threshold.
 * This is the last line of defence for the first invariant: no fix without grounded evidence.
 */
import { isGoodSnapshot } from '../autopsy/snapshot.js';
import type { ResolvedConfig } from '../config/schema.js';
import type { Condition, Verification } from '../model/types.js';
import {
  ACTION_FOR,
  canFallBackToArchive,
  isInconclusive,
  type Action,
  type Verdict,
} from '../model/verdict.js';

export interface Adjudication {
  readonly verdict: Verdict;
  readonly action: Action;
}

export function isVerifiedSuccessor(
  best: Verification | undefined,
  threshold: number,
): best is Verification {
  return (
    best !== undefined &&
    best.rejected === undefined &&
    best.evidence?.grounded === true &&
    best.score >= threshold
  );
}

export function decideVerdict(
  condition: Condition,
  best: Verification | undefined,
  config: Pick<ResolvedConfig, 'verify' | 'autopsy' | 'deliver'>,
): Verdict {
  // A probe that failed for an unknown reason, or one of our own, proves nothing about the link.
  if (isInconclusive(condition.cause, condition.signals)) return 'UNRESOLVED';
  if (condition.cause !== 'OK' && isVerifiedSuccessor(best, config.verify.confidenceThreshold)) {
    return 'RESURRECTED';
  }
  if (
    canFallBackToArchive(condition.cause) &&
    config.deliver.archiveFallback &&
    isGoodSnapshot(condition.snapshot, config.autopsy)
  ) {
    return 'ARCHIVED';
  }
  switch (condition.cause) {
    case 'PARKED':
      return 'PARKED';
    case 'SOFT_404':
      return 'SOFT_404';
    case 'CONTENT_DRIFT':
      return 'DRIFTED';
    case 'HTTP_ERROR':
    case 'NETWORK_ERROR':
      return 'UNRESOLVED';
    case 'OK':
      return 'ALIVE';
  }
}

export function adjudicate(
  condition: Condition,
  best: Verification | undefined,
  config: Pick<ResolvedConfig, 'verify' | 'autopsy' | 'deliver'>,
): Adjudication {
  const verdict = decideVerdict(condition, best, config);
  return { verdict, action: ACTION_FOR[verdict] };
}
