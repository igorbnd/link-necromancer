import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pageOf } from '../autopsy/fixtures.test-util.js';
import { NecroConfig } from '../config/schema.js';
import type { Condition, Verification } from '../model/types.js';
import { ACTION_FOR, CAUSES, VERDICTS } from '../model/verdict.js';
import { adjudicate } from './index.js';

const text = fc.string({ minLength: 0, maxLength: 600 });
const snapshot = fc.option(
  fc.record({
    url: fc.constant('u'),
    rawUrl: fc.constant('r'),
    timestamp: fc.constant('20200101000000'),
    status: fc.constantFrom(200, 200, 404, 500),
    page: fc.option(
      fc
        .tuple(
          fc.option(fc.string(), { nil: undefined }),
          fc.array(fc.string(), { maxLength: 3 }),
          text,
        )
        .map(([t, h, body]) => pageOf(t, h, body)),
      { nil: undefined },
    ),
  }),
  { nil: undefined },
);

const condition: fc.Arbitrary<Condition> = fc
  .record({
    cause: fc.constantFrom(...CAUSES),
    decidedBy: fc.constantFrom(
      'status',
      'network',
      'heuristics',
      'similarity',
      'classifier',
      'degraded' as const,
    ),
    signals: fc.array(
      fc.oneof(
        fc.string(),
        fc.constantFrom(
          'network-other',
          'network-blocked',
          'network-dns',
          'http-403',
          'http-429',
          'http-404',
        ),
      ),
      { maxLength: 3 },
    ),
    needsHuman: fc.boolean(),
    snapshot,
  })
  .map(({ snapshot: s, ...rest }) => ({ ...rest, ...(s ? { snapshot: s } : {}) }));

const verification = fc.option(
  fc
    .record({
      candidate: fc.constant({ url: 'https://a.example/n', source: 'search' as const }),
      score: fc.double({ min: -1, max: 2, noNaN: true }),
      reason: fc.string(),
      evidence: fc.option(
        fc.record({
          oldQuote: fc.string(),
          newQuote: fc.string(),
          grounded: fc.boolean(),
          oldSource: fc.constant({ kind: 'archive' as const }),
          newSource: fc.constant({ url: 'x' }),
        }),
        { nil: undefined },
      ),
      rejected: fc.option(
        fc.constantFrom(
          'below-threshold',
          'ungrounded-quote',
          'malformed-response',
          'no-evidence' as const,
        ),
        { nil: undefined },
      ),
    })
    .map(
      (v) =>
        Object.fromEntries(
          Object.entries(v).filter(([, x]) => x !== undefined),
        ) as unknown as Verification,
    ),
  { nil: undefined },
);

const configs = fc
  .record({
    archiveFallback: fc.boolean(),
    confidenceThreshold: fc.double({ min: 0.5, max: 1, noNaN: true }),
  })
  .map((c) =>
    NecroConfig.parse({
      deliver: { archiveFallback: c.archiveFallback },
      verify: { confidenceThreshold: c.confidenceThreshold },
    }),
  );

describe('property: adjudication', () => {
  it('is total, and each verdict maps to exactly one action', () => {
    fc.assert(
      fc.property(condition, verification, configs, (c, v, cfg) => {
        const r = adjudicate(c, v, cfg);
        expect(VERDICTS).toContain(r.verdict);
        expect(r.action).toBe(ACTION_FOR[r.verdict]);
      }),
      { numRuns: 2000 },
    );
  });

  it('ALIVE never produces a change, and a healthy link is always ALIVE', () => {
    fc.assert(
      fc.property(condition, verification, configs, (c, v, cfg) => {
        const r = adjudicate(c, v, cfg);
        if (r.verdict === 'ALIVE') expect(r.action).toBe('none');
        if (c.cause === 'OK') expect(r).toEqual({ verdict: 'ALIVE', action: 'none' });
      }),
      { numRuns: 2000 },
    );
  });

  it('only RESURRECTED and ARCHIVED replace, and RESURRECTED needs grounded, accepted, above-threshold evidence', () => {
    fc.assert(
      fc.property(condition, verification, configs, (c, v, cfg) => {
        const r = adjudicate(c, v, cfg);
        if (r.action === 'replace') expect(['RESURRECTED', 'ARCHIVED']).toContain(r.verdict);
        if (r.verdict === 'RESURRECTED') {
          expect(v?.evidence?.grounded).toBe(true);
          expect(v?.rejected).toBeUndefined();
          expect(v!.score).toBeGreaterThanOrEqual(cfg.verify.confidenceThreshold);
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('ARCHIVED needs the fallback switch on and a 200 snapshot, and never fires for drift', () => {
    fc.assert(
      fc.property(condition, verification, configs, (c, v, cfg) => {
        const r = adjudicate(c, v, cfg);
        if (r.verdict === 'ARCHIVED') {
          expect(cfg.deliver.archiveFallback).toBe(true);
          expect(c.snapshot?.status).toBe(200);
          expect(c.cause).not.toBe('CONTENT_DRIFT');
          expect(c.cause).not.toBe('OK');
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('a link whose probe failed inconclusively is never rewritten', () => {
    fc.assert(
      fc.property(condition, verification, configs, (c, v, cfg) => {
        const inconclusive =
          (c.cause === 'NETWORK_ERROR' &&
            c.signals.some((s) => s === 'network-other' || s === 'network-blocked')) ||
          (c.cause === 'HTTP_ERROR' &&
            c.signals.some((s) => ['http-401', 'http-403', 'http-429'].includes(s)));
        if (inconclusive) expect(adjudicate(c, v, cfg).action).not.toBe('replace');
      }),
      { numRuns: 2000 },
    );
  });

  it('is pure: the same inputs give the same answer', () => {
    fc.assert(
      fc.property(condition, verification, configs, (c, v, cfg) => {
        expect(adjudicate(c, v, cfg)).toEqual(adjudicate(c, v, cfg));
      }),
      { numRuns: 500 },
    );
  });
});
