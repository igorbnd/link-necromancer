/**
 * The human-readable report (task 14.5, requirements 9.2 and 9.3).
 *
 * Built from the JSON report, so the two can never disagree. Fixes that clear the bar are kept
 * apart from anything that needs a person, and every fix carries the evidence a reviewer can
 * check without trusting the tool: both quotes for a successor, the snapshot time and link for an
 * archived copy.
 */
import { formatSnapshotTime } from './format.js';
import type { JsonLink, JsonReport, JsonVerification } from './report-json.js';
import { ACTION_FOR, VERDICTS, type Verdict } from '../model/verdict.js';

const MEANING: Record<Verdict, string> = {
  ALIVE: 'Reachable and the content still matches.',
  RESURRECTED: 'Dead or replaced, and a live successor was found and proven. Replaced.',
  ARCHIVED: 'Dead or an error page, with no proven successor. Replaced with an archived copy.',
  DRIFTED: 'Reachable, but the content is materially different. Needs a human.',
  PARKED: 'A parked or for-sale domain. Needs a human.',
  SOFT_404: 'An error page served with 200 OK. Needs a human.',
  UNRESOLVED:
    'Dead with nothing to replace it, or could not be checked (bot wall, rate limit). Needs a human.',
};

/** Make text safe inside a table cell, a code span or a blockquote line. */
function esc(s: string): string {
  return s.replace(/\r?\n+/g, ' ').replace(/[|\\`*_[\]<>]/g, (c) => `\\${c}`);
}
function code(s: string): string {
  return `\`${s.replace(/`/g, "'").replace(/\r?\n/g, ' ')}\``;
}
function where(l: JsonLink): string {
  return `${l.file}:${l.line}`;
}
function quote(label: string, text: string): string {
  return `> **${label}:** “${esc(text)}”`;
}

function fixBlock(l: JsonLink): string[] {
  const fix = l.fix;
  if (!fix) return [];
  const out = [`### ${code(where(l))}  ${code(l.url)} → ${code(fix.edit.replacement)}`, ''];
  out.push(
    `${code(l.verdict)} · cause ${code(l.cause)}${l.linkText ? ` · link text “${esc(l.linkText)}”` : ''}`,
    '',
  );
  if (fix.successor) {
    const v = fix.successor;
    const old = v.evidence?.oldSource;
    const when = old?.timestamp ? ` ${formatSnapshotTime(old.timestamp)}` : '';
    out.push(
      `Confidence ${v.score.toFixed(2)}. ${esc(v.reason)}`,
      '',
      quote(`Old page (archived${when})`, v.evidence?.oldQuote ?? ''),
      quote('New page', v.evidence?.newQuote ?? ''),
      '',
      `Old copy: ${old?.url ? `<${old.url}>` : 'n/a'}  `,
      `New page: <${v.url}>`,
    );
    if (v.anchor) {
      out.push(
        '',
        v.anchor.lost
          ? `Anchor ${code(`#${v.anchor.original}`)} was not found on the new page and was dropped.`
          : v.anchor.repaired
            ? `Anchor repaired: ${code(`#${v.anchor.original}`)} → ${code(`#${v.anchor.repaired}`)}.`
            : `Anchor ${code(`#${v.anchor.original}`)} exists on the new page.`,
      );
    }
  } else if (fix.archive) {
    out.push(
      `Archived copy from ${formatSnapshotTime(fix.archive.timestamp)}: <${fix.archive.url}>`,
      '',
      `> “${esc(fix.archive.excerpt)}”`,
      '',
      'No live successor was proven, so the link points at the archived copy of the page as it was.',
    );
  }
  out.push('');
  return out;
}

function suggestion(l: JsonLink): string | undefined {
  const top: JsonVerification | undefined = l.verifications.find(
    (v) => v.rejected !== 'malformed-response',
  );
  if (!top || top.score <= 0) return undefined;
  const why =
    top.rejected === 'no-evidence'
      ? 'unverified (no model)'
      : (top.rejected ?? 'considered').replace(/-/g, ' ');
  return `Possible successor: <${top.url}> (score ${top.score.toFixed(2)}, ${why}). ${esc(top.reason)}`;
}

function humanBlock(l: JsonLink): string[] {
  const out = [
    `- ${code(where(l))} ${code(l.url)}`,
    `  - ${code(l.verdict)} · cause ${code(l.cause)} · decided by ${l.decidedBy}`,
  ];
  if (l.couldNotCheck) out.push(`  - **${esc(l.couldNotCheck)}**`);
  if (l.signals.length > 0) out.push(`  - signals: ${l.signals.map(code).join(', ')}`);
  if (l.similarity !== undefined)
    out.push(`  - similarity to the archived page: ${l.similarity.toFixed(2)}`);
  const s = suggestion(l);
  if (s) out.push(`  - ${s}`);
  if (l.snapshot)
    out.push(`  - archived copy ${formatSnapshotTime(l.snapshot.timestamp)}: <${l.snapshot.url}>`);
  if (l.error) out.push(`  - error in ${l.error.stage}: ${esc(l.error.message)}`);
  return out;
}

export function toMarkdownReport(report: JsonReport): string {
  const L = report.links;
  const fixes = L.filter((l) => l.fix);
  const human = L.filter((l) => ACTION_FOR[l.verdict] === 'flag');
  const out: string[] = ['# Link graveyard', ''];

  out.push(
    `Scanned ${code(report.root)} at ${report.startedAt}. ${report.stats.linksFound} links found, ${report.stats.linksProbed} probed.`,
    '',
  );

  if (report.degraded.llm || report.degraded.search) {
    out.push(
      '> **Degraded mode.** ' +
        (report.degraded.reasons.length > 0
          ? report.degraded.reasons.map(esc).join(' ')
          : 'Some providers were unavailable.'),
    );
    out.push(
      '> No fix is applied without a model-verified quote pair; suggestions are listed under “Needs a human”.',
      '',
    );
  }
  if (report.truncated) {
    out.push(
      `> **Partial run** (${report.truncated}). Not every link was scanned. Run the CLI against the whole repository for a full pass.`,
      '',
    );
  }
  for (const w of report.warnings) out.push(`> ${esc(w)}`, '');

  out.push('## Summary', '', '| Verdict | Links | Meaning |', '|---|---:|---|');
  for (const v of VERDICTS)
    out.push(`| ${code(v)} | ${report.summary.counts[v]} | ${MEANING[v]} |`);
  out.push('');

  out.push(`## Fixes (${fixes.length})`, '');
  if (fixes.length === 0) out.push('No fixes proposed.', '');
  for (const l of fixes) out.push(...fixBlock(l));

  out.push(`## Needs a human (${human.length})`, '');
  if (human.length === 0) out.push('Nothing to review.', '');
  else out.push(...human.flatMap(humanBlock), '');

  if (report.fileErrors.length > 0) {
    out.push(
      '## Files that could not be read',
      '',
      ...report.fileErrors.map((e) => `- ${code(e.file)}: ${esc(e.message)}`),
      '',
    );
  }
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;
}
