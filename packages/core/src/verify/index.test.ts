/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { LOREM, linkOf, pageOf } from '../autopsy/fixtures.test-util.js';
import { NecroConfig } from '../config/schema.js';
import type { ArchiveSnapshot, Candidate } from '../model/types.js';
import type { Llm, VerifyInput, VerifyOutput } from '../providers/types.js';
import { selectBest, verifyAll, verifyCandidate } from './index.js';

const config = NecroConfig.parse({});
const OLD = pageOf(
  'Gravel API | Docs',
  ['API', 'Site'],
  LOREM + ' Every function in this reference is stable across minor versions.',
);
const NEW = pageOf(
  'Gravel API | Docs',
  ['API', 'Site', 'Deprecated options'],
  LOREM + ' Every function in this reference is stable across minor versions. Plugins are new.',
);
const snapshot: ArchiveSnapshot = {
  url: 'https://web.archive.org/web/20200101000000/https://a.example/old',
  rawUrl: 'https://web.archive.org/web/20200101000000id_/https://a.example/old',
  timestamp: '20200101000000',
  status: 200,
  page: OLD,
};
const cand = (url = 'https://a.example/new', page = NEW): Candidate => ({
  url,
  source: 'search',
  page,
});
const link = linkOf({ linkText: 'API reference' });

const GOOD_QUOTE = 'Every function in this reference is stable across minor versions';
const answer = (over: Partial<VerifyOutput> = {}): VerifyOutput => ({
  matchScore: 0.95,
  reason: 'Same page.',
  oldQuote: GOOD_QUOTE,
  newQuote: GOOD_QUOTE,
  sameTopicDifferentContent: false,
  ...over,
});
const llm = (respond: (i: VerifyInput) => VerifyOutput | Error) => {
  const seen: VerifyInput[] = [];
  const l: Llm = {
    async classify() {
      throw new Error('unused');
    },
    async verify(i) {
      seen.push(i);
      const r = respond(i);
      if (r instanceof Error) throw r;
      return r;
    },
    async listModels() {
      return [];
    },
  };
  return { llm: l, seen };
};

describe('verifyCandidate with a model', () => {
  it('accepts a grounded, high-scoring candidate and records full evidence', async () => {
    const m = llm(() => answer());
    const v = await verifyCandidate({ llm: m.llm }, link, snapshot, cand(), config);
    expect(v.rejected).toBeUndefined();
    expect(v.score).toBe(0.95);
    expect(v.evidence).toEqual({
      oldQuote: GOOD_QUOTE,
      newQuote: GOOD_QUOTE,
      grounded: true,
      oldSource: { kind: 'archive', url: snapshot.url, timestamp: '20200101000000' },
      newSource: { url: 'https://a.example/new' },
    });
  });

  it('sends link text, the archived id_ URL and the candidate to the model', async () => {
    const m = llm(() => answer());
    await verifyCandidate({ llm: m.llm }, { ...link, fragment: 'site' }, snapshot, cand(), config);
    expect(m.seen[0]).toMatchObject({
      linkText: 'API reference',
      fragment: 'site',
      original: { url: snapshot.rawUrl },
      candidate: { url: 'https://a.example/new' },
    });
  });

  // Requirement 7.2 and success criterion 2: the negative-evidence test (task 12.6).
  describe('fabricated evidence', () => {
    const fabricated = [
      [
        'old quote invented',
        { oldQuote: 'The reference promises backwards compatibility for a full decade' },
      ],
      [
        'new quote invented',
        { newQuote: 'Every endpoint is guaranteed to stay stable for ten whole years' },
      ],
      [
        'both invented',
        {
          oldQuote: 'Plausible sounding but never written on the old page',
          newQuote: 'Also plausible sounding but never written on the new page',
        },
      ],
      ['quote from the wrong page', { oldQuote: 'Plugins are new.  Plugins are new.' }],
      [
        'paraphrase',
        { newQuote: 'All functions in this reference stay stable between minor releases' },
      ],
    ] as const;
    it.each(fabricated)('rejects %s as ungrounded-quote, whatever the score', async (_n, over) => {
      const v = await verifyCandidate(
        { llm: llm(() => answer({ matchScore: 0.99, ...over })).llm },
        link,
        snapshot,
        cand(),
        config,
      );
      expect(v.rejected).toBe('ungrounded-quote');
      expect(v.evidence?.grounded).toBe(false);
      expect(selectBest([v])).toBeUndefined();
    });

    it('produces no best candidate from a verifier that always fabricates', async () => {
      const m = llm(() =>
        answer({
          matchScore: 1,
          oldQuote: 'completely made up text that is not there',
          newQuote: 'also made up text that is not there',
        }),
      );
      const r = await verifyAll(
        { llm: m.llm },
        link,
        snapshot,
        [cand('https://a.example/1'), cand('https://a.example/2')],
        config,
      );
      expect(r.best).toBeUndefined();
      expect(r.verifications.map((v) => v.rejected)).toEqual([
        'ungrounded-quote',
        'ungrounded-quote',
      ]);
    });
  });

  it.each([
    [0.84, 'below-threshold'],
    [0.85, undefined],
    [0.5, 'below-threshold'],
    [0, 'below-threshold'],
  ])('score %s -> rejected %s', async (matchScore, rejected) => {
    const v = await verifyCandidate(
      { llm: llm(() => answer({ matchScore })).llm },
      link,
      snapshot,
      cand(),
      config,
    );
    expect(v.rejected).toBe(rejected);
  });

  it('rejects a high score the model itself flags as same topic, different content', async () => {
    const v = await verifyCandidate(
      { llm: llm(() => answer({ matchScore: 0.95, sameTopicDifferentContent: true })).llm },
      link,
      snapshot,
      cand(),
      config,
    );
    expect(v.rejected).toBe('below-threshold');
  });

  it('clamps out-of-range and non-finite scores', async () => {
    expect(
      (
        await verifyCandidate(
          { llm: llm(() => answer({ matchScore: 7 })).llm },
          link,
          snapshot,
          cand(),
          config,
        )
      ).score,
    ).toBe(1);
    expect(
      (
        await verifyCandidate(
          { llm: llm(() => answer({ matchScore: NaN })).llm },
          link,
          snapshot,
          cand(),
          config,
        )
      ).score,
    ).toBe(0);
  });

  it('records a verifier failure as malformed-response, not an exception', async () => {
    const v = await verifyCandidate(
      { llm: llm(() => new Error('bad json')).llm },
      link,
      snapshot,
      cand(),
      config,
    );
    expect(v).toMatchObject({ rejected: 'malformed-response', score: 0 });
    expect(v.reason).toContain('bad json');
  });

  it('propagates a cache miss so replay gaps are loud', async () => {
    const miss = Object.assign(new Error('miss'), { name: 'CacheMissError' });
    await expect(
      verifyCandidate({ llm: llm(() => miss).llm }, link, snapshot, cand(), config),
    ).rejects.toThrow('miss');
  });

  it('rejects with no-evidence when there is no archived page', async () => {
    const m = llm(() => answer());
    const v = await verifyCandidate({ llm: m.llm }, link, undefined, cand(), config);
    expect(v.rejected).toBe('no-evidence');
    expect(m.seen).toHaveLength(0);
  });

  describe('anchors', () => {
    const withFragment = { ...link, fragment: 'legacy-options' };
    it('repairs through the model suggestion, validated against the page', async () => {
      const v = await verifyCandidate(
        { llm: llm(() => answer({ anchorSuggestion: 'Deprecated options' })).llm },
        withFragment,
        snapshot,
        cand(),
        config,
      );
      expect(v.anchor).toEqual({
        original: 'legacy-options',
        repaired: 'deprecated-options',
        lost: false,
      });
    });
    it('drops an unverifiable suggestion and flags the fragment lost', async () => {
      const v = await verifyCandidate(
        { llm: llm(() => answer({ anchorSuggestion: 'Made up' })).llm },
        withFragment,
        snapshot,
        cand(),
        config,
      );
      expect(v.anchor).toEqual({ original: 'legacy-options', lost: true });
      expect(v.rejected).toBeUndefined();
    });
    it('records no anchor when the link had no fragment', async () => {
      expect(
        (await verifyCandidate({ llm: llm(() => answer()).llm }, link, snapshot, cand(), config))
          .anchor,
      ).toBeUndefined();
    });
  });
});

describe('verifyCandidate without a model (requirement 7.7)', () => {
  it('scores by similarity, capped at aliveAt, and never clears the threshold', async () => {
    const identical = cand('https://a.example/same', OLD);
    const v = await verifyCandidate({}, link, snapshot, identical, config);
    expect(v.score).toBe(config.autopsy.aliveAt);
    expect(v.score).toBeLessThan(config.verify.confidenceThreshold);
    expect(v.rejected).toBe('no-evidence');
    expect(v.evidence).toBeUndefined();
    expect(selectBest([v])).toBeUndefined();
  });
  it('scores a dissimilar candidate low', async () => {
    const other = cand(
      'https://a.example/x',
      pageOf(
        'Pricing',
        ['Buy'],
        'Start your free trial today and choose the plan that suits your team best.',
      ),
    );
    expect((await verifyCandidate({}, link, snapshot, other, config)).score).toBeLessThan(0.2);
  });
});

describe('verifyAll and selectBest', () => {
  it('picks the highest-scoring survivor and keeps the rest, best first', async () => {
    const scores: Record<string, number> = {
      'https://a.example/1': 0.9,
      'https://a.example/2': 0.97,
      'https://a.example/3': 0.6,
    };
    const m = llm((i) => answer({ matchScore: scores[i.candidate.url]! }));
    const r = await verifyAll(
      { llm: m.llm },
      link,
      snapshot,
      Object.keys(scores).map((u) => cand(u)),
      config,
    );
    expect(r.best?.candidate.url).toBe('https://a.example/2');
    expect(r.verifications.map((v) => v.candidate.url)).toEqual([
      'https://a.example/2',
      'https://a.example/1',
      'https://a.example/3',
    ]);
    expect(r.verifications.at(-1)!.rejected).toBe('below-threshold');
  });
  it('keeps candidate order on a tie', async () => {
    const m = llm(() => answer({ matchScore: 0.9 }));
    const r = await verifyAll(
      { llm: m.llm },
      link,
      snapshot,
      [cand('https://a.example/1'), cand('https://a.example/2')],
      config,
    );
    expect(r.best?.candidate.url).toBe('https://a.example/1');
  });
  it('has no best when nothing survives', async () => {
    const r = await verifyAll(
      { llm: llm(() => answer({ matchScore: 0.2 })).llm },
      link,
      snapshot,
      [cand()],
      config,
    );
    expect(r.best).toBeUndefined();
    expect(r.verifications).toHaveLength(1);
  });
  it('handles no candidates', async () => {
    expect(await verifyAll({}, link, snapshot, [], config)).toEqual({ verifications: [] });
  });
});
