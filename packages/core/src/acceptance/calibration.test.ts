/**
 * Task 16.1: calibration. Records how far each planted case sits from the decision thresholds,
 * so a threshold or weight change that erodes a margin fails here, with the case named, long
 * before it flips a verdict. The rule being protected: no planted DRIFTED case is ever
 * auto-fixed, because a false positive rewrites a URL that was fine.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import type { RunReport } from '../model/types.js';
import { buildHauntedRepo, expected, runHaunted } from './harness.test-util.js';

const cfg = NecroConfig.parse({});
let repo: ReturnType<typeof buildHauntedRepo>;
let report: RunReport;
beforeAll(async () => {
  repo = buildHauntedRepo();
  report = await runHaunted(repo.dir);
}, 120_000);
afterAll(() => repo.cleanup());

const byId = (id: string) => {
  const l = expected.links.find((x) => x.id === id)!;
  return report.results.find((r) => r.link.file === l.file && r.link.rawUrl === l.rawUrl)!;
};

describe('similarity margins', () => {
  it('the healthy page clears aliveAt with room to spare', () => {
    const s = byId('healthy').condition.similarity!;
    expect(s).toBeGreaterThanOrEqual(cfg.autopsy.aliveAt + 0.2);
  });
  it('the drifted page sits well under driftedBelow', () => {
    const s = byId('content-drift').condition.similarity!;
    expect(s).toBeLessThanOrEqual(cfg.autopsy.driftedBelow - 0.2);
  });
});

describe('the confidence threshold', () => {
  const scores = () => report.results.flatMap((r) => r.verifications.map((v) => ({ r, v })));

  it('every accepted successor clears 0.85 with margin', () => {
    for (const { r, v } of scores().filter(({ v }) => !v.rejected)) {
      expect(v.score, r.link.rawUrl).toBeGreaterThanOrEqual(cfg.verify.confidenceThreshold + 0.05);
    }
  });

  it('the same-topic decoy for the DRIFTED case is rejected far below the threshold', () => {
    const drift = byId('content-drift');
    expect(drift.verifications).toHaveLength(1);
    expect(drift.verifications[0]!.score).toBeLessThanOrEqual(cfg.verify.confidenceThreshold - 0.3);
    expect(drift.verifications[0]!.rejected).toBe('below-threshold');
  });

  it('no planted DRIFTED case is auto-fixed', () => {
    for (const l of expected.links.filter((x) => x.verdict === 'DRIFTED')) {
      const r = byId(l.id);
      expect(r.action).toBe('flag');
      expect(r.best).toBeUndefined();
    }
  });
});
