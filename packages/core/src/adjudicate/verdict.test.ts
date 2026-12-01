import { describe, expect, it } from 'vitest';
import { LOREM, pageOf } from '../autopsy/fixtures.test-util.js';
import { NecroConfig } from '../config/schema.js';
import type { ArchiveSnapshot, Candidate, Condition, Verification } from '../model/types.js';
import { CAUSES, type Cause, type Verdict } from '../model/verdict.js';
import { adjudicate, isVerifiedSuccessor } from './index.js';

const config = NecroConfig.parse({});
const noArchive = NecroConfig.parse({ deliver: { archiveFallback: false } });

const goodSnap: ArchiveSnapshot = {
  url: 'u',
  rawUrl: 'r',
  timestamp: '20200101000000',
  status: 200,
  page: pageOf('Docs', ['A'], LOREM),
};
const SNAPSHOTS = {
  good: goodSnap,
  none: undefined,
  thin: { ...goodSnap, page: pageOf('Docs', [], 'short') },
  'archived 404': { ...goodSnap, page: pageOf('Page Not Found', [], LOREM) },
  'non-200': { ...goodSnap, status: 404 },
} as const;

const candidate: Candidate = { url: 'https://a.example/new', source: 'search' };
const ev = (grounded: boolean) => ({
  oldQuote: 'q',
  newQuote: 'q',
  grounded,
  oldSource: { kind: 'archive' as const },
  newSource: { url: 'x' },
});
const SUCCESSORS: Record<string, Verification | undefined> = {
  none: undefined,
  verified: { candidate, score: 0.9, reason: 'r', evidence: ev(true) },
  'at threshold': { candidate, score: 0.85, reason: 'r', evidence: ev(true) },
  'below threshold': { candidate, score: 0.84, reason: 'r', evidence: ev(true) },
  'rejected flag': {
    candidate,
    score: 0.99,
    reason: 'r',
    evidence: ev(true),
    rejected: 'below-threshold',
  },
  ungrounded: { candidate, score: 0.99, reason: 'r', evidence: ev(false) },
  'no evidence': { candidate, score: 0.99, reason: 'r' },
};

const cond = (cause: Cause, snapshot?: ArchiveSnapshot): Condition => ({
  cause,
  decidedBy: 'status',
  signals: [],
  needsHuman: false,
  ...(snapshot ? { snapshot } : {}),
});

/**
 * The precedence rules, written out per row rather than recomputed from the implementation.
 * A threshold or rule change fails a named row.
 */
function expected(
  cause: Cause,
  snapshot: keyof typeof SNAPSHOTS,
  successor: string,
  archiveFallback: boolean,
): Verdict {
  const verified = successor === 'verified' || successor === 'at threshold';
  if (cause === 'OK') return 'ALIVE';
  if (verified) return 'RESURRECTED';
  const zombieOrDead = cause !== 'CONTENT_DRIFT';
  if (zombieOrDead && archiveFallback && snapshot === 'good') return 'ARCHIVED';
  return {
    PARKED: 'PARKED',
    SOFT_404: 'SOFT_404',
    CONTENT_DRIFT: 'DRIFTED',
    HTTP_ERROR: 'UNRESOLVED',
    NETWORK_ERROR: 'UNRESOLVED',
  }[cause] as Verdict;
}

describe('adjudicate precedence table', () => {
  for (const archiveFallback of [true, false]) {
    for (const cause of CAUSES) {
      for (const snap of Object.keys(SNAPSHOTS) as (keyof typeof SNAPSHOTS)[]) {
        for (const successor of Object.keys(SUCCESSORS)) {
          const want = expected(cause, snap, successor, archiveFallback);
          it(`${cause} | snapshot ${snap} | successor ${successor} | fallback ${archiveFallback} -> ${want}`, () => {
            const r = adjudicate(
              cond(cause, SNAPSHOTS[snap]),
              SUCCESSORS[successor],
              archiveFallback ? config : noArchive,
            );
            expect(r.verdict).toBe(want);
          });
        }
      }
    }
  }
});

describe('the named cases from the spec', () => {
  it('a parked domain with a good 2019 snapshot is ARCHIVED, cause PARKED', () => {
    expect(adjudicate(cond('PARKED', goodSnap), undefined, config)).toEqual({
      verdict: 'ARCHIVED',
      action: 'replace',
    });
  });
  it('archiveFallback off makes PARKED and SOFT_404 reachable', () => {
    expect(adjudicate(cond('PARKED', goodSnap), undefined, noArchive)).toEqual({
      verdict: 'PARKED',
      action: 'flag',
    });
    expect(adjudicate(cond('SOFT_404', goodSnap), undefined, noArchive)).toEqual({
      verdict: 'SOFT_404',
      action: 'flag',
    });
  });
  it('a verified successor beats a good snapshot', () => {
    expect(adjudicate(cond('HTTP_ERROR', goodSnap), SUCCESSORS.verified, config).verdict).toBe(
      'RESURRECTED',
    );
  });
  it('drift is never replaced by an old snapshot', () => {
    expect(adjudicate(cond('CONTENT_DRIFT', goodSnap), undefined, config)).toEqual({
      verdict: 'DRIFTED',
      action: 'flag',
    });
  });
  it('actions: replace for RESURRECTED and ARCHIVED, flag for the rest, none for ALIVE', () => {
    expect(adjudicate(cond('OK'), undefined, config)).toEqual({ verdict: 'ALIVE', action: 'none' });
    expect(adjudicate(cond('HTTP_ERROR'), undefined, config)).toEqual({
      verdict: 'UNRESOLVED',
      action: 'flag',
    });
  });
});

describe('inconclusive probes (found by the first live deploy)', () => {
  const failed = (signal: string): Condition => ({
    ...cond('NETWORK_ERROR', goodSnap),
    signals: [signal],
  });
  it.each(['network-other', 'network-blocked'])(
    '%s is never rewritten, even with a good snapshot and a verified successor',
    (sig) => {
      expect(adjudicate(failed(sig), SUCCESSORS.verified, config)).toEqual({
        verdict: 'UNRESOLVED',
        action: 'flag',
      });
    },
  );
  it.each([
    'network-dns',
    'network-tls',
    'network-timeout',
    'network-connection-reset',
    'network-too-many-redirects',
  ])('%s is evidence and still falls back to the archive', (sig) =>
    expect(adjudicate(failed(sig), undefined, config).verdict).toBe('ARCHIVED'),
  );
});

describe('inconclusive HTTP statuses (found by the first live deploy: npm answers a Worker with 403)', () => {
  const answered = (status: number): Condition => ({
    ...cond('HTTP_ERROR', goodSnap),
    signals: [`http-${status}`],
  });
  it.each([401, 403, 429])('%i is flagged for a human, never rewritten', (status) => {
    expect(adjudicate(answered(status), SUCCESSORS.verified, config)).toEqual({
      verdict: 'UNRESOLVED',
      action: 'flag',
    });
  });
  it.each([404, 410, 500, 503])('%i is evidence and still falls back to the archive', (status) => {
    expect(adjudicate(answered(status), undefined, config).verdict).toBe('ARCHIVED');
  });
});

describe('isVerifiedSuccessor', () => {
  it('rechecks the evidence itself, not only the caller', () => {
    expect(isVerifiedSuccessor(SUCCESSORS.verified, 0.85)).toBe(true);
    expect(isVerifiedSuccessor(SUCCESSORS.ungrounded, 0.85)).toBe(false);
    expect(isVerifiedSuccessor(SUCCESSORS['no evidence'], 0.85)).toBe(false);
    expect(isVerifiedSuccessor(SUCCESSORS['rejected flag'], 0.85)).toBe(false);
    expect(isVerifiedSuccessor(undefined, 0.85)).toBe(false);
  });
  it('honours a raised threshold', () => {
    const strict = NecroConfig.parse({ verify: { confidenceThreshold: 0.95 } });
    expect(adjudicate(cond('HTTP_ERROR'), SUCCESSORS.verified, strict).verdict).toBe('UNRESOLVED');
  });
});
