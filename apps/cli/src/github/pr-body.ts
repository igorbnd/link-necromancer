/**
 * Pull request body (necro-cli requirement 4.6, design "PR body template").
 *
 * Pure: `(report, applied edits, config) -> markdown`. No clock, no I/O. The run timestamp is
 * `report.startedAt`, so the same report always renders the same body.
 *
 * Sections: verdict summary, applied-fix table, one collapsed evidence block per fix (both quotes
 * and the archive timestamp), a "needs a human" section, and a footer naming the tool and the
 * model IDs from config.
 *
 * Idempotency (task 4.5 / 4.7): the footer carries a run timestamp, which differs on every run.
 * The writer must not treat that as a body change, or an unchanged rerun would PATCH the PR.
 * The timestamp therefore sits alone on a line starting `Run timestamp: `, and `bodiesEqual`
 * compares two bodies with that line removed. No untrusted text can produce such a line start,
 * because every quote is rendered behind a `> ` prefix and every other value is on a line with a
 * different prefix or inside a table row.
 *
 * Untrusted text (URLs, file paths, quotes, model reasons, model IDs) goes through `escapeText`.
 * It never emits a raw `|`, `<`, `>` or `&`, backslash-escapes markdown punctuation, and breaks
 * `@mention` and `#ref` autolinks, so a hostile page cannot close `<details>`, inject HTML, add
 * table cells, or ping anyone. Known limit: GitHub caps a PR body at 65536 characters and this
 * does not truncate (see design Deviations).
 */
import type { Edit, LinkResult, ResolvedConfig, RunReport, Verdict } from '@necro/core';
import { VERDICTS, editFor } from '@necro/core';
import { formatArchiveTimestamp } from '../render/evidence.js';

export interface PrBodyInput {
  readonly report: Pick<RunReport, 'results' | 'counts' | 'startedAt'>;
  /** The edits actually applied (after threshold selection). Results are matched on the span. */
  readonly edits: readonly Edit[];
  readonly config: Pick<ResolvedConfig, 'llm'> & {
    readonly verify: Pick<ResolvedConfig['verify'], 'confidenceThreshold'>;
  };
}

const RUN_LINE_PREFIX = 'Run timestamp: ';

/** Characters that would start emphasis, code, links, strikethrough or an issue ref. */
const BACKSLASH_ESCAPED = new Set('\\`*_[]~#'.split(''));

/**
 * Neutralises untrusted text for use in running text, a table cell, a summary or a blockquote.
 * The result is a single line. `<`, `>`, `&` and `|` become entities (no raw `|` can split a
 * table row), `@` is followed by a zero-width space entity so no mention fires, and markdown
 * punctuation is backslash-escaped. `#` is escaped so `#123` does not link an issue.
 */
export function escapeText(text: string): string {
  let out = '';
  for (const ch of text.replace(/\s+/g, ' ').trim()) {
    switch (ch) {
      case '<':
        out += '&lt;';
        break;
      case '>':
        out += '&gt;';
        break;
      case '&':
        out += '&amp;';
        break;
      case '|':
        out += '&#124;';
        break;
      case '@':
        out += '@&#8203;';
        break;
      default:
        out += BACKSLASH_ESCAPED.has(ch) ? `\\${ch}` : ch;
    }
  }
  return out;
}

/** The body with the run-timestamp line removed: what idempotency compares. */
export function stripRunLine(body: string): string {
  return body
    .split('\n')
    .filter((line) => !line.startsWith(RUN_LINE_PREFIX))
    .join('\n');
}

/** True when two bodies differ only in the run timestamp line. */
export function bodiesEqual(a: string, b: string): boolean {
  return stripRunLine(a) === stripRunLine(b);
}

const editKey = (e: Pick<Edit, 'file' | 'byteStart' | 'byteEnd'>): string =>
  `${e.file}\u0000${e.byteStart}\u0000${e.byteEnd}`;

const score = (r: LinkResult): string => (r.best ? r.best.score.toFixed(2) : 'n/a');

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function archiveDate(r: LinkResult): string {
  const ts = r.best?.evidence?.oldSource.timestamp ?? r.condition.snapshot?.timestamp;
  return ts === undefined ? 'n/a' : formatArchiveTimestamp(ts);
}

function fixRow(r: LinkResult): string {
  const cells = [
    escapeText(r.link.file),
    String(r.link.line),
    escapeText(r.link.rawUrl),
    escapeText(editFor(r)?.replacement ?? ''),
    r.verdict,
    r.condition.cause,
    score(r),
  ];
  return `| ${cells.join(' | ')} |`;
}

function quoteBlock(quote: string | undefined): string {
  const text = quote === undefined ? '' : escapeText(quote);
  return text === '' ? '> (none: no quote pair for this fix)' : `> ${text}`;
}

function evidenceBlock(r: LinkResult): string {
  const ev = r.best?.evidence;
  const where = `${escapeText(r.link.file)}:${r.link.line}`;
  const lines = [
    `<details><summary>Evidence: ${where}</summary>`,
    '',
    `**Then** (archive snapshot, ${escapeText(archiveDate(r))})`,
    quoteBlock(ev?.oldQuote),
    '',
    `**Now** (${escapeText(editFor(r)?.replacement ?? '')})`,
    quoteBlock(ev?.newQuote),
  ];
  if (r.best) {
    lines.push('', `Match ${score(r)}: ${escapeText(r.best.reason)}`);
  }
  lines.push('</details>');
  return lines.join('\n');
}

function reasonFor(r: LinkResult, threshold: number): string {
  if (r.verdict === 'RESURRECTED' || r.verdict === 'ARCHIVED') {
    if (r.best !== undefined && r.best.score < threshold) {
      return `match ${score(r)} is below the threshold ${threshold.toFixed(2)}`;
    }
    return 'not applied';
  }
  const why: Partial<Record<Verdict, string>> = {
    DRIFTED: 'reachable, but the content has materially changed',
    PARKED: 'the domain is parked or for sale',
    SOFT_404: 'returns 200 but is an error or not-found page',
    UNRESOLVED: 'dead, and no verified replacement was found',
  };
  return why[r.verdict] ?? r.verdict;
}

function needsHumanRow(r: LinkResult, threshold: number): string {
  const cells = [
    escapeText(r.link.file),
    String(r.link.line),
    escapeText(r.link.rawUrl),
    r.verdict,
    r.condition.cause,
    escapeText(reasonFor(r, threshold)),
  ];
  return `| ${cells.join(' | ')} |`;
}

const code = (s: string): string => {
  // A fence one longer than any backtick run inside, so the text cannot close the span.
  const longest = Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const one = s.replace(/\s+/g, ' ').trim();
  const pad = one.startsWith('`') || one.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${one}${pad}${fence}`;
};

export function renderPrBody(input: PrBodyInput): string {
  const { report, edits, config } = input;
  const applied = new Set(edits.map(editKey));
  // Results do not carry their edit; core derives it from the result (`editFor`), as `collectEdits`
  // does, so match on that and not on a stored field.
  const fixes = report.results.filter((r) => {
    const e = editFor(r);
    return e !== undefined && applied.has(editKey(e));
  });
  const fixSet = new Set(fixes);
  const human = report.results.filter((r) => !fixSet.has(r) && r.verdict !== 'ALIVE');
  const threshold = config.verify.confidenceThreshold;

  const out: string[] = [];
  out.push(
    `## 🪦 Link Necromancer: ${fixes.length} ${plural(fixes.length, 'link', 'links')} resurrected`,
    '',
    '| Verdict | Count |',
    '|---|---|',
  );
  for (const v of VERDICTS) {
    const n = report.counts[v] ?? 0;
    if (n === 0) continue;
    const flagged = v !== 'ALIVE' && v !== 'RESURRECTED' && v !== 'ARCHIVED';
    out.push(`| ${v}${flagged ? ' (needs a human)' : ''} | ${n} |`);
  }

  out.push('', '### Applied fixes', '');
  if (fixes.length === 0) {
    out.push('No fixes were applied.');
  } else {
    out.push(
      '| File | Line | Was | Now | Verdict | Cause | Score |',
      '|---|---|---|---|---|---|---|',
      ...fixes.map(fixRow),
      '',
      ...fixes.flatMap((r) => [evidenceBlock(r), '']),
    );
    out.pop();
  }

  out.push('', '### Needs a human', '');
  if (human.length === 0) {
    out.push('Nothing needs a human.');
  } else {
    out.push(
      '| File | Line | URL | Verdict | Cause | Why |',
      '|---|---|---|---|---|---|',
      ...human.map((r) => needsHumanRow(r, threshold)),
    );
  }

  const llm = config.llm;
  const models = llm
    ? `Classifier ${code(llm.classifierModel)}, verifier ${code(llm.verifierModel)}.`
    : 'No model was used (heuristics-only degraded mode).';
  out.push(
    '',
    '---',
    `Generated by Link Necromancer. ${models}`,
    '',
    `${RUN_LINE_PREFIX}${escapeText(report.startedAt)}`,
    '',
  );
  return out.join('\n');
}
