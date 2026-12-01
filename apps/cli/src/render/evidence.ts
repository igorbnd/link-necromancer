/**
 * Evidence block (necro-cli requirement 2.4): for every proposed fix, both evidence quotes and
 * the archive timestamp.
 *
 * Pure: returns a string and touches no stream. A proposed fix is a result core derives an edit for (`editFor`); results do not store `edit`.
 * Quotes come from the verified evidence, else from the best verification. A fix with no quote
 * pair (an ARCHIVED replacement) says so rather than omitting the lines.
 */
import { editFor } from '@necro/core';
import type { LinkResult, RunReport } from '@necro/core';

/** `20210922140500` to `2021-09-22 14:05 UTC`. Anything else is returned as given. */
export function formatArchiveTimestamp(timestamp: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(timestamp);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]} UTC` : timestamp;
}

const NONE = '(none: no quote pair for this fix)';

function archiveTimestamp(r: LinkResult): string {
  const ts = r.best?.evidence?.oldSource.timestamp ?? r.condition.snapshot?.timestamp;
  return ts === undefined ? 'n/a' : formatArchiveTimestamp(ts);
}

/** Collapse whitespace so a multi-line quote stays on one indented line. */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function renderFixEvidence(r: LinkResult): string {
  const ev = r.best?.evidence;
  const oldQuote = ev && ev.oldQuote.trim() !== '' ? `"${oneLine(ev.oldQuote)}"` : NONE;
  const newQuote = ev && ev.newQuote.trim() !== '' ? `"${oneLine(ev.newQuote)}"` : NONE;
  return [
    `${r.link.file}:${r.link.line}  ${r.link.rawUrl}  -> ${editFor(r)?.replacement ?? ''}`,
    `  Archive snapshot: ${archiveTimestamp(r)}`,
    `  Old page quote:   ${oldQuote}`,
    `  New page quote:   ${newQuote}`,
  ].join('\n');
}

/** Evidence for every proposed fix in the report, or an empty string when there are none. */
export function renderEvidence(report: RunReport): string {
  const fixes = report.results.filter((r) => editFor(r) !== undefined);
  if (fixes.length === 0) return '';
  return `Evidence (${fixes.length})\n${fixes.map(renderFixEvidence).join('\n\n')}\n`;
}
