/**
 * Terminal summary (necro-cli requirement 2.3): a verdict table, then the actionable items
 * grouped by verdict with file, line, old URL, new URL and match score.
 *
 * Pure: returns a string and touches no stream. The verdict and cause names come from core
 * unchanged. `color: false` (from `--no-color`) yields output with no ANSI escapes.
 */
import { VERDICTS, editFor } from '@necro/core';
import type { LinkResult, RunReport, Verdict } from '@necro/core';

export interface SummaryOptions {
  /** False under `--no-color`. */
  readonly color: boolean;
}

const COLORS: Readonly<Record<Verdict, string>> = {
  ALIVE: '32',
  RESURRECTED: '36',
  ARCHIVED: '34',
  DRIFTED: '33',
  PARKED: '33',
  SOFT_404: '33',
  UNRESOLVED: '31',
};

const paint = (color: boolean, code: string, text: string): string =>
  color ? `\u001b[${code}m${text}\u001b[0m` : text;

/** The URL a result proposes, if any: the edit's replacement, else the best candidate, else the snapshot. */
function newUrl(r: LinkResult): string | undefined {
  return editFor(r)?.replacement ?? r.best?.candidate.url ?? r.condition.snapshot?.url;
}

function score(r: LinkResult): string {
  const s = r.best?.score ?? r.condition.similarity;
  return s === undefined ? '-' : s.toFixed(2);
}

function item(r: LinkResult): string {
  const next = newUrl(r);
  const arrow = next === undefined ? '(no replacement)' : `-> ${next}`;
  return `  ${r.link.file}:${r.link.line}  ${r.link.rawUrl}  ${arrow}  [${r.condition.cause}, score ${score(r)}]`;
}

export function renderSummary(report: RunReport, options: SummaryOptions): string {
  const { color } = options;
  const lines: string[] = [];

  const width = Math.max(...VERDICTS.map((v) => v.length));
  lines.push('Verdict summary');
  for (const v of VERDICTS) {
    const count = report.counts[v] ?? 0;
    const name = paint(color, COLORS[v], v.padEnd(width));
    lines.push(`  ${name}  ${String(count).padStart(4)}`);
  }

  for (const v of VERDICTS) {
    if (v === 'ALIVE') continue;
    const group = report.results.filter((r) => r.verdict === v);
    if (group.length === 0) continue;
    lines.push('');
    lines.push(paint(color, COLORS[v], `${v} (${group.length})`));
    for (const r of group) lines.push(item(r));
  }

  return `${lines.join('\n')}\n`;
}
