/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import type { ArchiveSnapshot } from '../model/types.js';
import type { ClassifyLabel, Llm } from '../providers/types.js';
import type { Baseline } from './baseline.js';
import { autopsy, decideBySimilarity } from './index.js';
import { LOREM, linkOf, pageOf, probeOf } from './fixtures.test-util.js';
import { isGoodSnapshot } from './snapshot.js';

const config = NecroConfig.parse({});
const link = linkOf();
const oldPage = pageOf('Docs | Gravel', ['Intro', 'Build'], LOREM);
const snap = (page = oldPage): ArchiveSnapshot => ({
  url: 'https://web.archive.org/web/20200101000000/https://a.example/docs/x',
  rawUrl: 'https://web.archive.org/web/20200101000000id_/https://a.example/docs/x',
  timestamp: '20200101000000',
  status: 200,
  page,
});
const baseline = (b: Baseline) => () => Promise.resolve(b);
const llm = (label: ClassifyLabel | 'throw'): Llm & { calls: number } => {
  const l = {
    calls: 0,
    async classify() {
      l.calls++;
      if (label === 'throw') throw new Error('provider down');
      return { label, reason: 'r' };
    },
    async verify() {
      throw new Error('unused');
    },
    async listModels() {
      return [];
    },
  };
  return l;
};

/** A live page whose similarity to `oldPage` lands in a chosen band. */
const SAME = pageOf('Docs | Gravel', ['Intro', 'Build'], LOREM);
const DIFFERENT = pageOf(
  'Pricing',
  ['Buy'],
  'Start your free trial today and choose the plan that suits your team best. Talk to sales about volume discounts and annual billing for larger organizations and teams everywhere.',
);
const MIDDLE = pageOf(
  'Docs | Gravel',
  ['Intro', 'Pricing'],
  LOREM.split('. ').slice(0, 2).join('. ') +
    '. Start your free trial today and choose the plan that suits your team best. Talk to sales about volume discounts and annual billing for larger teams.',
);

describe('decideBySimilarity', () => {
  const t = { aliveAt: 0.65, driftedBelow: 0.35 };
  it.each([
    [1, 'OK'],
    [0.65, 'OK'],
    [0.6499, 'escalate'],
    [0.5, 'escalate'],
    [0.3501, 'escalate'],
    [0.35, 'CONTENT_DRIFT'],
    [0, 'CONTENT_DRIFT'],
  ] as const)('%s -> %s', (score, expected) => expect(decideBySimilarity(score, t)).toBe(expected));
});

describe('inconclusive network failures', () => {
  it.each(['other', 'blocked'] as const)('%s is flagged for a human', async (kind) => {
    const c = await autopsy(
      {},
      link,
      probeOf({ ok: false, networkError: kind }),
      config,
      baseline({}),
    );
    expect(c).toMatchObject({
      cause: 'NETWORK_ERROR',
      needsHuman: true,
      signals: [`network-${kind}`],
    });
  });
});

describe('autopsy decision table', () => {
  it.each([
    ['dns', { ok: false, networkError: 'dns' as const }, 'NETWORK_ERROR', 'network'],
    ['404', { ok: false, status: 404 }, 'HTTP_ERROR', 'status'],
    ['500', { ok: false, status: 500 }, 'HTTP_ERROR', 'status'],
    ['3xx no location', { ok: false, status: 301 }, 'HTTP_ERROR', 'status'],
  ])('%s needs no page', async (_n, over, cause, by) => {
    const c = await autopsy({}, link, probeOf(over), config, baseline({}));
    expect(c).toMatchObject({ cause, decidedBy: by, needsHuman: false });
  });

  it('tier 1: parked', async () => {
    const page = pageOf(
      'x.example - This domain is for sale',
      [],
      'Buy this domain through our partner sedoparking.',
    );
    const c = await autopsy({}, link, probeOf({ page }), config, baseline({ snapshot: snap() }));
    expect(c).toMatchObject({ cause: 'PARKED', decidedBy: 'heuristics' });
    expect(c.signals).toContain('parked-provider');
  });

  it('tier 1: soft 404 never loads the baseline', async () => {
    let loaded = false;
    const page = pageOf(
      'Page Not Found',
      ['Page Not Found'],
      'Sorry, the page you are looking for does not exist.',
    );
    const c = await autopsy({}, link, probeOf({ page }), config, async () => ((loaded = true), {}));
    expect(c).toMatchObject({ cause: 'SOFT_404', decidedBy: 'heuristics' });
    expect(loaded).toBe(false);
  });

  it('tier 2: similar content is OK and records the similarity and snapshot', async () => {
    const c = await autopsy(
      {},
      link,
      probeOf({ page: SAME }),
      config,
      baseline({ snapshot: snap() }),
    );
    expect(c).toMatchObject({ cause: 'OK', decidedBy: 'similarity', needsHuman: false });
    expect(c.similarity).toBeGreaterThanOrEqual(0.65);
    expect(c.snapshot?.timestamp).toBe('20200101000000');
  });

  it('tier 2: different content is CONTENT_DRIFT without calling the model', async () => {
    const m = llm('same');
    const c = await autopsy(
      { llm: m },
      link,
      probeOf({ page: DIFFERENT }),
      config,
      baseline({ snapshot: snap() }),
    );
    expect(c).toMatchObject({ cause: 'CONTENT_DRIFT', decidedBy: 'similarity', needsHuman: false });
    expect(c.similarity).toBeLessThanOrEqual(0.35);
    expect(m.calls).toBe(0);
  });

  describe('ambiguous band', () => {
    const run = (l?: Llm) =>
      autopsy(
        l ? { llm: l } : {},
        link,
        probeOf({ page: MIDDLE }),
        config,
        baseline({ snapshot: snap() }),
      );

    it('sits between the thresholds', async () => {
      const c = await run();
      expect(c.similarity).toBeGreaterThan(0.35);
      expect(c.similarity).toBeLessThan(0.65);
    });

    it.each([
      ['same', 'OK', false],
      ['drifted', 'CONTENT_DRIFT', false],
      ['soft_404', 'SOFT_404', false],
      ['parked', 'PARKED', false],
      ['unclear', 'CONTENT_DRIFT', true],
    ] as const)('classifier %s -> %s (needsHuman %s)', async (label, cause, needsHuman) => {
      const c = await run(llm(label));
      expect(c).toMatchObject({ cause, decidedBy: 'classifier', needsHuman });
      expect(c.signals).toContain(`classifier-${label}`);
    });

    it('degrades to CONTENT_DRIFT for a human with no model', async () => {
      const c = await run();
      expect(c).toMatchObject({ cause: 'CONTENT_DRIFT', decidedBy: 'degraded', needsHuman: true });
      expect(c.signals).toContain('insufficient-confidence');
    });

    it('degrades the same way when the model fails', async () => {
      const c = await run(llm('throw'));
      expect(c).toMatchObject({ cause: 'CONTENT_DRIFT', decidedBy: 'degraded', needsHuman: true });
    });
  });

  it.each([
    ['no capture', {}],
    ['archive unreachable', { error: 'down' }],
    ['capture without readable content', { snapshot: { ...snap(), page: undefined } }],
  ])('no baseline (%s): stays OK, says so', async (_n, b) => {
    const c = await autopsy({}, link, probeOf({ page: SAME }), config, baseline(b));
    expect(c).toMatchObject({ cause: 'OK', decidedBy: 'heuristics' });
    expect(c.signals).toContain('no-baseline');
  });

  it('is deterministic', async () => {
    const a = await autopsy(
      {},
      link,
      probeOf({ page: MIDDLE }),
      config,
      baseline({ snapshot: snap() }),
    );
    const b = await autopsy(
      {},
      link,
      probeOf({ page: MIDDLE }),
      config,
      baseline({ snapshot: snap() }),
    );
    expect(a).toEqual(b);
  });
});

describe('isGoodSnapshot', () => {
  const opts = { thinContentFloorChars: 200 };
  it.each([
    ['good', snap(), true],
    ['not 200', { ...snap(), status: 404 }, false],
    ['no page', { ...snap(), page: undefined }, false],
    ['thin', snap(pageOf('T', [], 'short')), false],
    ['archived 404 title', snap(pageOf('Page Not Found', [], LOREM)), false],
    ['archived error text', snap(pageOf('Site', [], 'Page not found. ' + LOREM)), false],
    ['archived parking page', snap(pageOf('x - This domain is for sale', [], LOREM)), false],
  ])('%s', (_n, s, expected) => expect(isGoodSnapshot(s, opts)).toBe(expected));
  it('rejects undefined', () => expect(isGoodSnapshot(undefined, opts)).toBe(false));
});

describe('a body cut at the read cap (found by the first live deploy)', () => {
  // MDN-style: the first 64 KB of a long page is navigation, so the text is thin and link-heavy.
  const nav = pageOf('Docs | Gravel', ['Intro'], 'Skip to content Menu Search', {
    linkTextChars: 25,
  });

  it('does not call a long page soft-404 or drifted because its prefix is thin', async () => {
    const c = await autopsy(
      {},
      link,
      probeOf({ page: nav, bodyTruncated: true }),
      config,
      baseline({ snapshot: snap() }),
    );
    expect(c.cause).toBe('OK');
    expect(c.signals).toContain('body-truncated');
    expect(c.signals).not.toContain('thin-content');
  });

  it('the same thin page, fully read, is still judged on its content', async () => {
    const c = await autopsy(
      {},
      link,
      probeOf({ page: nav, bodyTruncated: false }),
      config,
      baseline({ snapshot: snap() }),
    );
    expect(c.cause).toBe('CONTENT_DRIFT');
  });

  it('still catches a parked page in a truncated body', async () => {
    const parked = pageOf(
      'x - This domain is for sale',
      [],
      'Buy this domain through sedoparking.',
    );
    const c = await autopsy(
      {},
      link,
      probeOf({ page: parked, bodyTruncated: true }),
      config,
      baseline({}),
    );
    expect(c.cause).toBe('PARKED');
  });

  it('still confirms similar content as OK', async () => {
    const c = await autopsy(
      {},
      link,
      probeOf({ page: SAME, bodyTruncated: true }),
      config,
      baseline({ snapshot: snap() }),
    );
    expect(c).toMatchObject({ cause: 'OK', decidedBy: 'similarity' });
  });
});
