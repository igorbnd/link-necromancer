import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { editFor } from '@necro/core';
import { describe, expect, it } from 'vitest';
import { bodiesEqual, escapeText, renderPrBody, stripRunLine } from './pr-body.js';
import type { PrBodyInput } from './pr-body.js';
import { makeResult } from './pr-body.test-util.js';

const llmConfig = {
  verify: { confidenceThreshold: 0.85 },
  llm: {
    baseUrl: 'https://api.tokenfactory.nebius.com/v1/',
    classifierModel: 'fast-model-id',
    verifierModel: 'strong-model-id',
    validateModels: true,
  },
} as unknown as PrBodyInput['config'];

function scenario(startedAt = '2026-12-01T10:00:00.000Z'): PrBodyInput {
  const fix = makeResult();
  const archived = makeResult({
    file: 'README.md',
    line: 7,
    rawUrl: 'https://gone.example.org/a',
    replacement: 'https://web.archive.org/web/20190101000000/https://gone.example.org/a',
    verdict: 'ARCHIVED',
    cause: 'PARKED',
    withBest: false,
  });
  const low = makeResult({ file: 'docs/low.md', line: 3, score: 0.6, withEdit: false });
  const drifted = makeResult({
    file: 'docs/d.md',
    line: 9,
    verdict: 'DRIFTED',
    cause: 'CONTENT_DRIFT',
    withEdit: false,
    withBest: false,
  });
  const parked = makeResult({
    verdict: 'PARKED',
    cause: 'PARKED',
    withEdit: false,
    withBest: false,
  });
  const soft = makeResult({
    verdict: 'SOFT_404',
    cause: 'SOFT_404',
    withEdit: false,
    withBest: false,
  });
  const unresolved = makeResult({
    verdict: 'UNRESOLVED',
    cause: 'HTTP_ERROR',
    withEdit: false,
    withBest: false,
  });
  const results = [fix, archived, low, drifted, parked, soft, unresolved];
  const counts = {
    ALIVE: 3,
    RESURRECTED: 2,
    ARCHIVED: 1,
    DRIFTED: 1,
    PARKED: 1,
    SOFT_404: 1,
    UNRESOLVED: 1,
  };
  return {
    report: { results, counts, startedAt },
    edits: [editFor(fix)!, editFor(archived)!],
    config: llmConfig,
  };
}

describe('renderPrBody', () => {
  it('matches the golden file', () => {
    const body = renderPrBody(scenario());
    const path = fileURLToPath(new URL('./__golden__/pr-body.md', import.meta.url));
    if (process.env['UPDATE_GOLDEN'] === '1') writeFileSync(path, body);
    expect(body).toBe(readFileSync(path, 'utf8'));
  });

  it('lists a sub-threshold match under needs a human, not in applied fixes', () => {
    const body = renderPrBody(scenario());
    const [applied, human] = body.split('### Needs a human');
    expect(applied).not.toContain('docs/low.md');
    expect(human).toContain('docs/low.md');
    expect(human).toContain('below the threshold 0.85');
    for (const v of ['DRIFTED', 'PARKED', 'SOFT_404', 'UNRESOLVED']) expect(human).toContain(v);
  });

  it('shows both quotes and the archive timestamp per applied fix', () => {
    const body = renderPrBody(scenario());
    expect(body).toContain('archive snapshot, 2019-03-11 12:00 UTC');
    expect((body.match(/> Install the CLI with npm\./g) ?? []).length).toBe(2);
  });

  it('names models from config, and says so when there is no LLM', () => {
    expect(renderPrBody(scenario())).toContain('`fast-model-id`');
    expect(renderPrBody(scenario())).toContain('`strong-model-id`');
    const none = {
      ...scenario(),
      config: { verify: { confidenceThreshold: 0.85 } } as PrBodyInput['config'],
    };
    expect(renderPrBody(none)).toContain('heuristics-only degraded mode');
  });

  it('differs between runs only in the run timestamp line, which bodiesEqual ignores', () => {
    const a = renderPrBody(scenario('2026-12-01T10:00:00.000Z'));
    const b = renderPrBody(scenario('2026-12-02T23:59:59.000Z'));
    expect(a).not.toBe(b);
    expect(bodiesEqual(a, b)).toBe(true);
    expect(stripRunLine(a)).toBe(stripRunLine(b));
  });

  it('neutralises hostile quotes and URLs', () => {
    const evil = makeResult({
      rawUrl: 'https://x.test/a|b`c',
      oldQuote: '</details>\n| a | b |\n@octocat fixed #123 <script>x</script>',
      newQuote: 'Run timestamp: forged',
      reason: '</details> @everyone',
    });
    const input = {
      ...scenario(),
      edits: [editFor(evil)!],
      report: { ...scenario().report, results: [evil] },
    };
    const body = renderPrBody(input);
    expect(body).not.toContain('<script>');
    expect(body).not.toContain('@octocat');
    expect(body).not.toMatch(/(^|[^\\])#123/);
    expect((body.match(/<details>/g) ?? []).length).toBe(1);
    expect((body.match(/<\/details>/g) ?? []).length).toBe(1);
    expect(body.split('\n').filter((l) => l.startsWith('Run timestamp: '))).toHaveLength(1);
  });
});

describe('escapeText', () => {
  it('has no raw pipe, angle bracket or newline in its output', () => {
    expect(escapeText('a|b<c>\nd')).toBe('a&#124;b&lt;c&gt; d');
  });
});

describe('renderPrBody size cap', () => {
  const many = (n: number): PrBodyInput => {
    const fixes = Array.from({ length: n }, (_, i) =>
      makeResult({
        file: `docs/f${i}.md`,
        rawUrl: `https://old.example.com/${i}`,
        replacement: `https://new.example.com/${i}`,
        oldQuote: 'q'.repeat(300),
        newQuote: 'q'.repeat(300),
      }),
    );
    const low = makeResult({ file: 'docs/low.md', line: 3, score: 0.6, withEdit: false });
    const input = {
      report: {
        results: [...fixes, low],
        counts: { RESURRECTED: n, UNRESOLVED: 0 },
        startedAt: '2026-12-01T10:00:00.000Z',
      },
      edits: fixes.flatMap((r) => {
        const e = editFor(r);
        return e ? [e] : [];
      }),
      config: llmConfig,
    };
    return input as unknown as PrBodyInput;
  };
  it('drops evidence blocks from the end, keeps tables and needs-a-human, and says how many', () => {
    const input = many(40);
    const full = renderPrBody(input);
    const cap = Math.floor(full.length / 2);
    const body = renderPrBody({ ...input, maxChars: cap });
    expect(body.length).toBeLessThanOrEqual(cap);
    const kept = body.split('<details>').length - 1;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(40);
    // Earliest blocks survive, latest are gone; every row of the table stays.
    expect(body).toContain('Evidence: docs/f0.md');
    expect(body).not.toContain('Evidence: docs/f39.md');
    expect(body).toContain('https://new.example.com/39');
    expect(body).toContain('### Needs a human');
    expect(body).toContain('docs/low.md');
    expect(body).toContain(`${40 - kept} evidence blocks were omitted`);
    expect(body).toContain('Run timestamp: ');
    // Deterministic, and a body that fits is untouched.
    expect(renderPrBody({ ...input, maxChars: cap })).toBe(body);
    expect(renderPrBody({ ...input, maxChars: full.length })).toBe(full);
    expect(full).not.toContain('omitted');
  });
  it("the default cap is GitHub's 65536 characters", () => {
    const body = renderPrBody(many(400));
    expect(body.length).toBeLessThanOrEqual(65536);
    expect(body).toContain('evidence blocks were omitted');
  });
});
