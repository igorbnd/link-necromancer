/**
 * Regression from a live dashboard scan of github.com/igorbnd/podlikar (2 Dec): YouTube sent the
 * Worker to Google's bot check (`google.com/sorry`, HTTP 429) instead of the video page. The link
 * works in a browser. It must be flagged, never rewritten, and every surface must say "could not
 * check" rather than "dead".
 */
import { describe, expect, it } from 'vitest';
import { adjudicate } from '../adjudicate/index.js';
import { linkOf, probeOf } from '../autopsy/fixtures.test-util.js';
import { NecroConfig } from '../config/schema.js';
import type { Condition, LinkResult, RunReport } from '../model/types.js';
import { inconclusiveReason, VERDICTS, type Verdict } from '../model/verdict.js';
import { editFor } from './edits.js';
import { jsonLink, toJsonReport } from './report-json.js';
import { toMarkdownReport } from './report-md.js';

const config = NecroConfig.parse({});
const url = 'https://www.youtube.com/watch?v=bjh2Cmaes9k';
const sorry =
  'https://www.google.com/sorry/index?continue=https://www.youtube.com/watch%3Fv%3Dbjh2Cmaes9k&q=EgSsRlpL';

/** The probe exactly as the deployed scan recorded it. */
const probe = probeOf({
  docUrl: url,
  ok: false,
  status: 429,
  finalUrl: sorry,
  redirectChain: [url, sorry],
  contentType: 'text/html',
});
const condition: Condition = {
  cause: 'HTTP_ERROR',
  decidedBy: 'status',
  signals: ['http-429'],
  needsHuman: false,
};

function result(): LinkResult {
  const { verdict, action } = adjudicate(condition, undefined, config);
  return {
    link: linkOf({ rawUrl: url, docUrl: url, file: 'README.md', line: 3 }),
    probe,
    condition,
    candidates: [],
    verifications: [],
    verdict,
    action,
    needsHuman: action === 'flag',
  };
}

describe('a link behind a bot check', () => {
  it('is flagged, never rewritten', () => {
    const r = result();
    expect(r).toMatchObject({ verdict: 'UNRESOLVED', action: 'flag' });
    expect(editFor(r)).toBeUndefined();
  });

  it('names the bot check, and says the link is probably fine', () => {
    const reason = inconclusiveReason(condition.cause, condition.signals, probe);
    expect(reason).toMatch(/bot check \(www\.google\.com\)/);
    expect(reason).toMatch(/probably fine/);
  });

  it('carries the reason in the JSON report and the Markdown report', () => {
    const r = result();
    expect(jsonLink(r).couldNotCheck).toMatch(/bot check/);
    const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
    counts.UNRESOLVED = 1;
    const run: RunReport = {
      schemaVersion: 1,
      startedAt: 't',
      root: 'r',
      results: [r],
      counts,
      fileErrors: [],
      degraded: { llm: false, search: false, reasons: [] },
      stats: {
        linksFound: 1,
        linksProbed: 1,
        cacheHits: 0,
        cacheMisses: 0,
        elapsedMs: 0,
        tokens: { prompt: 0, completion: 0 },
      },
    };
    const md = toMarkdownReport(toJsonReport(run, { config }));
    expect(md).toContain('Could not check');
    expect(md).toContain('bot check');
  });
});

describe('inconclusiveReason', () => {
  it.each([
    [['http-429'], { status: 429 }, /rate-limited/],
    [['http-403'], { status: 403 }, /refused our checker \(HTTP 403\)/],
    [['http-401'], { status: 401 }, /refused our checker \(HTTP 401\)/],
    [['network-other'], {}, /reason on our side/],
  ])('%j explains itself', (signals, p, re) => {
    const cause = signals[0]!.startsWith('http') ? 'HTTP_ERROR' : 'NETWORK_ERROR';
    expect(inconclusiveReason(cause, signals, p)).toMatch(re);
  });

  it('recognises a Cloudflare challenge redirect', () => {
    expect(
      inconclusiveReason('HTTP_ERROR', ['http-403'], {
        status: 403,
        finalUrl: 'https://example.com/cdn-cgi/challenge-platform/x',
      }),
    ).toMatch(/bot check/);
  });

  it.each([
    ['HTTP_ERROR', ['http-404']],
    ['HTTP_ERROR', ['http-500']],
    ['NETWORK_ERROR', ['network-dns']],
    ['OK', []],
  ] as const)('is undefined for real evidence: %s %j', (cause, signals) => {
    expect(inconclusiveReason(cause, signals)).toBeUndefined();
  });
});

describe('a probe that the checker could not judge but that is not inconclusive', () => {
  it('a real 404 is not "could not check"', () => {
    const c: Condition = { ...condition, signals: ['http-404'] };
    const r: LinkResult = { ...result(), condition: c, probe: { ...probe, status: 404 } };
    expect(jsonLink(r).couldNotCheck).toBeUndefined();
  });
});

export {};
