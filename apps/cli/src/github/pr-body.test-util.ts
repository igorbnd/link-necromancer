/** Builders for PR body tests. Not a provider fake: these are plain report values. */
import type { LinkResult, Verdict } from '@necro/core';

export interface FixtureOptions {
  readonly file?: string;
  readonly line?: number;
  readonly rawUrl?: string;
  readonly replacement?: string;
  readonly verdict?: Verdict;
  readonly cause?: LinkResult['condition']['cause'];
  readonly score?: number;
  readonly reason?: string;
  readonly oldQuote?: string;
  readonly newQuote?: string;
  readonly timestamp?: string;
  readonly withEdit?: boolean;
  readonly withBest?: boolean;
}

export function makeResult(o: FixtureOptions = {}): LinkResult {
  const verdict = o.verdict ?? 'RESURRECTED';
  const file = o.file ?? 'docs/setup.md';
  const rawUrl = o.rawUrl ?? 'https://old.example.com/guide';
  const replacement = o.replacement ?? 'https://docs.example.com/guide';
  const withEdit = o.withEdit ?? (verdict === 'RESURRECTED' || verdict === 'ARCHIVED');
  return {
    link: {
      id: `${file}:${rawUrl}`,
      file,
      line: o.line ?? 42,
      column: 1,
      byteStart: 10,
      byteEnd: 10 + rawUrl.length,
      rawUrl,
      docUrl: rawUrl,
      context: 'markdown-link',
    } as unknown as LinkResult['link'],
    condition: {
      cause: o.cause ?? 'HTTP_ERROR',
      decidedBy: 'status',
      signals: [],
      needsHuman: !withEdit,
      ...(verdict === 'ARCHIVED'
        ? {
            snapshot: {
              url: replacement,
              rawUrl: replacement,
              timestamp: '20190101000000',
              status: 200,
            },
          }
        : {}),
    },
    candidates: [],
    verifications: [],
    ...((o.withBest ?? true)
      ? {
          best: {
            candidate: { url: replacement, source: 'search' },
            score: o.score ?? 0.94,
            reason: o.reason ?? 'Same guide, new host.',
            evidence: {
              oldQuote: o.oldQuote ?? 'Install the CLI with npm.',
              newQuote: o.newQuote ?? 'Install the CLI with npm.',
              oldSource: { kind: 'archive', timestamp: o.timestamp ?? '20190311120000' },
              newSource: { url: replacement },
              grounded: true,
            },
          },
        }
      : {}),
    verdict,
    action: withEdit ? 'replace' : 'flag',
    needsHuman: !withEdit,
  };
}
