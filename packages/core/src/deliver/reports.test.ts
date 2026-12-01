import { describe, expect, it } from 'vitest';
import { LOREM, linkOf, pageOf, probeOf } from '../autopsy/fixtures.test-util.js';
import { NecroConfig } from '../config/schema.js';
import { Redactor } from '../log/redact.js';
import type { Condition, LinkResult, RunReport } from '../model/types.js';
import { VERDICTS, type Verdict } from '../model/verdict.js';
import { excerpt, formatSnapshotTime } from './format.js';
import { REPORT_SCHEMA_VERSION, serializeReport, toJsonReport } from './report-json.js';
import { toMarkdownReport } from './report-md.js';

const config = NecroConfig.parse({});
const SECRET = 'nb-secret-key-1234567890';
const BODY = 'UNIQUE-BODY-MARKER ' + LOREM.repeat(3);

const snap = {
  url: 'https://web.archive.org/web/20210922140500/https://old.example/api',
  rawUrl: 'https://web.archive.org/web/20210922140500id_/https://old.example/api',
  timestamp: '20210922140500',
  status: 200,
  page: pageOf('API', ['API'], BODY),
};
const cond = (over: Partial<Condition> = {}): Condition => ({
  cause: 'HTTP_ERROR',
  decidedBy: 'status',
  signals: ['http-404'],
  needsHuman: false,
  ...over,
});
const quoteOld = 'Every function in this reference is stable across minor versions';
const quoteNew = 'Every function in this reference is stable across minor versions';

const bestVerification = {
  candidate: {
    url: 'https://new.example/api',
    source: 'search' as const,
    page: pageOf('New', [], BODY),
  },
  score: 0.96,
  reason: 'Same title and the same passage on stability.',
  evidence: {
    oldQuote: quoteOld,
    newQuote: quoteNew,
    grounded: true,
    oldSource: { kind: 'archive' as const, url: snap.url, timestamp: snap.timestamp },
    newSource: { url: 'https://new.example/api' },
  },
  anchor: { original: 'legacy', repaired: 'deprecated', lost: false },
};
const resurrected: LinkResult = {
  link: linkOf({
    id: 'a1',
    file: 'docs/api.md',
    line: 4,
    rawUrl: 'https://old.example/api#legacy',
    docUrl: 'https://old.example/api',
    fragment: 'legacy',
    linkText: 'API | ref',
    byteStart: 5,
    byteEnd: 35,
  }),
  probe: probeOf({ ok: false, status: 404, page: pageOf('404', [], BODY) }),
  condition: cond({ snapshot: snap }),
  candidates: [bestVerification.candidate],
  verifications: [bestVerification],
  best: bestVerification,
  verdict: 'RESURRECTED',
  action: 'replace',
  needsHuman: false,
};

const archived: LinkResult = {
  link: linkOf({
    id: 'b2',
    file: 'README.md',
    line: 9,
    rawUrl: 'http://wiki.invalid/start',
    docUrl: 'http://wiki.invalid/start',
  }),
  condition: cond({
    cause: 'NETWORK_ERROR',
    decidedBy: 'network',
    signals: ['network-dns'],
    snapshot: snap,
  }),
  candidates: [],
  verifications: [],
  verdict: 'ARCHIVED',
  action: 'replace',
  needsHuman: false,
};
const drifted: LinkResult = {
  link: linkOf({
    id: 'c3',
    file: 'docs/ci.md',
    line: 2,
    rawUrl: 'https://blog.example/ci',
    docUrl: 'https://blog.example/ci',
  }),
  condition: cond({
    cause: 'CONTENT_DRIFT',
    decidedBy: 'similarity',
    signals: [],
    similarity: 0.12,
    snapshot: snap,
  }),
  candidates: [],
  needsHuman: true,
  verdict: 'DRIFTED',
  action: 'flag',
  verifications: [
    {
      candidate: { url: 'https://blog.example/other', source: 'search' },
      score: 0.41,
      reason: 'Same topic only.',
      rejected: 'below-threshold',
      evidence: {
        oldQuote: 'q'.repeat(400),
        newQuote: 'n',
        grounded: true,
        oldSource: { kind: 'archive' },
        newSource: { url: 'x' },
      },
    },
  ],
};
const alive: LinkResult = {
  link: linkOf({ id: 'd4' }),
  condition: cond({ cause: 'OK' }),
  candidates: [],
  verifications: [],
  verdict: 'ALIVE',
  action: 'none',
  needsHuman: false,
};

const counts = (rs: LinkResult[]) =>
  Object.fromEntries(
    VERDICTS.map((v: Verdict) => [v, rs.filter((r) => r.verdict === v).length]),
  ) as Record<Verdict, number>;
const run = (results: LinkResult[], over: Partial<RunReport> = {}): RunReport => ({
  schemaVersion: 1,
  startedAt: '2026-01-15T12:00:00.000Z',
  root: '/repo',
  results,
  counts: counts(results),
  fileErrors: [],
  degraded: { llm: false, search: false, reasons: [] },
  stats: {
    linksFound: results.length,
    linksProbed: results.length,
    cacheHits: 0,
    cacheMisses: 0,
    elapsedMs: 5,
    tokens: { prompt: 0, completion: 0 },
  },
  ...over,
});
const all = [resurrected, archived, drifted, alive];

describe('formatting', () => {
  it('formats a Wayback timestamp', () => {
    expect(formatSnapshotTime('20210922140500')).toBe('2021-09-22 14:05 UTC');
    expect(formatSnapshotTime('weird')).toBe('weird');
  });
  it('excerpts at a word boundary', () => {
    expect(excerpt('short', 10)).toBe('short');
    expect(excerpt('aaaa bbbb cccc dddd', 14)).toBe('aaaa bbbb…');
    expect(excerpt('x'.repeat(50), 10)).toBe('x'.repeat(10) + '…');
  });
});

describe('JSON report', () => {
  const json = toJsonReport(run(all), { config, version: '1.2.3' });
  const text = serializeReport(json);

  it('is schema-versioned and summarizes', () => {
    expect(json.schemaVersion).toBe(REPORT_SCHEMA_VERSION);
    expect(json.tool).toEqual({ name: 'link-necromancer', version: '1.2.3' });
    expect(json.summary).toEqual({ counts: counts(all), fixes: 2, needsHuman: 1 });
    expect(Object.keys(json.summary.counts)).toEqual([...VERDICTS]);
  });

  it('carries cause and verdict separately for every link', () => {
    expect(json.links.map((l) => [l.verdict, l.cause])).toEqual([
      ['RESURRECTED', 'HTTP_ERROR'],
      ['ARCHIVED', 'NETWORK_ERROR'],
      ['DRIFTED', 'CONTENT_DRIFT'],
      ['ALIVE', 'OK'],
    ]);
  });

  it('records the fix edit and its evidence', () => {
    const fix = json.links[0]!.fix!;
    expect(fix.edit).toEqual({
      file: 'docs/api.md',
      byteStart: 5,
      byteEnd: 35,
      expected: 'https://old.example/api#legacy',
      replacement: 'https://new.example/api#deprecated',
    });
    expect(fix.successor?.evidence).toMatchObject({
      oldQuote: quoteOld,
      newQuote: quoteNew,
      grounded: true,
    });
    expect(json.links[1]!.fix?.archive).toMatchObject({
      url: snap.url,
      timestamp: '20210922140500',
    });
    expect(json.links[2]!.fix).toBeUndefined();
    expect(json.links[3]!.fix).toBeUndefined();
  });

  it('contains no page bodies, only bounded excerpts', () => {
    expect(text).not.toContain('UNIQUE-BODY-MARKER' + ' ' + LOREM.slice(0, 40).repeat(2));
    expect(json.links[1]!.fix!.archive!.excerpt.length).toBeLessThanOrEqual(241);
    expect(json.links[2]!.verifications[0]!.evidence!.oldQuote.length).toBeLessThanOrEqual(301);
    expect(json.links[0]).not.toHaveProperty('probe.page');
  });

  it('redacts credentials from the whole report', () => {
    const r = new Redactor();
    r.add(SECRET);
    const leaky = run([
      { ...alive, error: { stage: 'probe', message: `failed with key ${SECRET}` } },
    ]);
    const out = serializeReport(toJsonReport(leaky, { config, redactor: r }));
    expect(out).not.toContain(SECRET);
    expect(out).toContain('[redacted]');
  });

  it('parses back and is stable', () => {
    expect(JSON.parse(text)).toEqual(
      JSON.parse(serializeReport(toJsonReport(run(all), { config, version: '1.2.3' }))),
    );
  });
});

describe('Markdown report', () => {
  const md = toMarkdownReport(toJsonReport(run(all), { config }));

  it('has a summary table with every verdict', () => {
    for (const v of VERDICTS) expect(md).toMatch(new RegExp(`\\| \`${v}\` \\| \\d+ \\|`));
    expect(md).toMatch(/\| `RESURRECTED` \| 1 \|/);
  });

  it('shows both quotes, the archive time and the anchor repair for a successor', () => {
    expect(md).toContain(`“${quoteOld}”`);
    expect(md).toContain('Old page (archived 2021-09-22 14:05 UTC)');
    expect(md).toContain('**New page:**');
    expect(md).toContain('Confidence 0.96');
    expect(md).toContain('`#legacy` → `#deprecated`');
    expect(md).toContain('<https://new.example/api>');
  });

  it('shows the snapshot time and link for an archived fix', () => {
    expect(md).toContain('Archived copy from 2021-09-22 14:05 UTC');
    expect(md).toContain(`<${snap.url}>`);
  });

  it('separates fixes from items that need a human', () => {
    const fixes = md.indexOf('## Fixes (2)');
    const human = md.indexOf('## Needs a human (1)');
    expect(fixes).toBeGreaterThan(0);
    expect(human).toBeGreaterThan(fixes);
    const humanPart = md.slice(human);
    expect(humanPart).toContain('docs/ci.md:2');
    expect(humanPart).toContain('Possible successor: <https://blog.example/other>');
    expect(humanPart).toContain('below threshold');
    expect(md.slice(fixes, human)).not.toContain('docs/ci.md');
  });

  it('escapes table and markdown syntax from untrusted text', () => {
    expect(md).toContain('API \\| ref');
    expect(md).not.toMatch(/\|\s*API \| ref/);
  });

  it('states degraded mode and partial runs', () => {
    const d = toMarkdownReport(
      toJsonReport(
        run(all, {
          degraded: { llm: true, search: false, reasons: ['NEBIUS_API_KEY is absent.'] },
          truncated: 'max-links',
        }),
        { config },
      ),
    );
    expect(d).toContain('**Degraded mode.**');
    expect(d).toContain('NEBIUS\\_API\\_KEY is absent.');
    expect(d).toContain('Partial run');
  });

  it('says so when there is nothing to fix or review', () => {
    const e = toMarkdownReport(toJsonReport(run([alive]), { config }));
    expect(e).toContain('No fixes proposed.');
    expect(e).toContain('Nothing to review.');
  });

  it('lists unreadable files', () => {
    const e = toMarkdownReport(
      toJsonReport(run([alive], { fileErrors: [{ file: 'bad.md', message: 'not utf-8' }] }), {
        config,
      }),
    );
    expect(e).toContain('`bad.md`: not utf-8');
  });
});
