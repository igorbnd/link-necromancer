/**
 * The machine-readable report (task 14.4, requirements 9.1 and 9.4).
 *
 * Schema-versioned, so consumers (the dashboard, the Action, the MCP server) can reject a shape
 * they do not know. It carries no credentials, no page bodies and no model transcripts: only
 * what a reviewer needs, with every quote and excerpt bounded.
 */
import type { ResolvedConfig } from '../config/schema.js';
import type { Redactor } from '../log/redact.js';
import type {
  AnchorRepair,
  Candidate,
  DegradedMode,
  Edit,
  FileError,
  LinkResult,
  RunReport,
  RunStats,
  Truncation,
  Verification,
} from '../model/types.js';
import type { Action, Cause, Verdict } from '../model/verdict.js';
import { inconclusiveReason, VERDICTS } from '../model/verdict.js';
import { editFor } from './edits.js';
import { excerpt } from './format.js';

export const REPORT_SCHEMA_VERSION = 1;
const MAX_QUOTE = 300;
const MAX_REASON = 400;
const MAX_ARCHIVE_EXCERPT = 240;

export interface JsonVerification {
  readonly url: string;
  readonly source: Candidate['source'];
  readonly score: number;
  readonly reason: string;
  readonly rejected?: Verification['rejected'];
  readonly evidence?: {
    readonly oldQuote: string;
    readonly newQuote: string;
    readonly grounded: boolean;
    readonly oldSource: {
      readonly kind: string;
      readonly url?: string;
      readonly timestamp?: string;
    };
    readonly newSource: { readonly url: string };
  };
  readonly anchor?: AnchorRepair;
}

export interface JsonFix {
  readonly edit: Edit;
  /** A successor verified with two grounded quotes. */
  readonly successor?: JsonVerification;
  /** An archived copy. Not model-verified; the excerpt is verbatim from the snapshot text. */
  readonly archive?: { readonly url: string; readonly timestamp: string; readonly excerpt: string };
}

export interface JsonLink {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly url: string;
  readonly docUrl: string;
  readonly fragment?: string;
  readonly linkText?: string;
  readonly addedAt?: string;
  readonly cause: Cause;
  readonly verdict: Verdict;
  readonly action: Action;
  readonly needsHuman: boolean;
  readonly decidedBy: string;
  readonly signals: readonly string[];
  readonly similarity?: number;
  readonly probe?: {
    readonly status?: number;
    readonly finalUrl?: string;
    readonly redirectChain: readonly string[];
    readonly networkError?: string;
    readonly contentType?: string;
  };
  readonly snapshot?: { readonly url: string; readonly timestamp: string; readonly status: number };
  readonly verifications: readonly JsonVerification[];
  readonly fix?: JsonFix;
  readonly error?: { readonly stage: string; readonly message: string };
  /** Set when the link could not be checked (bot wall, rate limit, our own limit). Not a dead link. */
  readonly couldNotCheck?: string;
}

export interface JsonReport {
  readonly schemaVersion: typeof REPORT_SCHEMA_VERSION;
  readonly tool: { readonly name: 'link-necromancer'; readonly version: string };
  readonly startedAt: string;
  readonly root: string;
  readonly config: ResolvedConfig;
  readonly summary: {
    readonly counts: Readonly<Record<Verdict, number>>;
    readonly fixes: number;
    readonly needsHuman: number;
  };
  readonly degraded: DegradedMode;
  readonly truncated?: Truncation;
  readonly warnings: readonly string[];
  readonly fileErrors: readonly FileError[];
  readonly stats: RunStats;
  readonly links: readonly JsonLink[];
}

function jsonVerification(v: Verification): JsonVerification {
  return {
    url: v.candidate.url,
    source: v.candidate.source,
    score: v.score,
    reason: excerpt(v.reason, MAX_REASON),
    ...(v.rejected ? { rejected: v.rejected } : {}),
    ...(v.evidence
      ? {
          evidence: {
            oldQuote: excerpt(v.evidence.oldQuote, MAX_QUOTE),
            newQuote: excerpt(v.evidence.newQuote, MAX_QUOTE),
            grounded: v.evidence.grounded,
            oldSource: v.evidence.oldSource,
            newSource: v.evidence.newSource,
          },
        }
      : {}),
    ...(v.anchor ? { anchor: v.anchor } : {}),
  };
}

function jsonFix(r: LinkResult): JsonFix | undefined {
  const edit = editFor(r);
  if (!edit) return undefined;
  if (r.verdict === 'RESURRECTED' && r.best) return { edit, successor: jsonVerification(r.best) };
  const snap = r.condition.snapshot;
  if (r.verdict === 'ARCHIVED' && snap) {
    return {
      edit,
      archive: {
        url: snap.url,
        timestamp: snap.timestamp,
        excerpt: excerpt(snap.page?.mainText ?? '', MAX_ARCHIVE_EXCERPT),
      },
    };
  }
  return undefined;
}

export function jsonLink(r: LinkResult): JsonLink {
  const { link, condition, probe } = r;
  const fix = jsonFix(r);
  const couldNotCheck = inconclusiveReason(condition.cause, condition.signals, probe);
  return {
    id: link.id,
    file: link.file,
    line: link.line,
    column: link.column,
    url: link.rawUrl,
    docUrl: link.docUrl,
    ...(link.fragment !== undefined ? { fragment: link.fragment } : {}),
    ...(link.linkText ? { linkText: link.linkText } : {}),
    ...(link.addedAt ? { addedAt: link.addedAt } : {}),
    cause: condition.cause,
    verdict: r.verdict,
    action: r.action,
    needsHuman: r.needsHuman,
    decidedBy: condition.decidedBy,
    signals: condition.signals,
    ...(condition.similarity !== undefined ? { similarity: condition.similarity } : {}),
    ...(probe
      ? {
          probe: {
            ...(probe.status !== undefined ? { status: probe.status } : {}),
            ...(probe.finalUrl !== undefined ? { finalUrl: probe.finalUrl } : {}),
            redirectChain: probe.redirectChain,
            ...(probe.networkError ? { networkError: probe.networkError } : {}),
            ...(probe.contentType ? { contentType: probe.contentType } : {}),
          },
        }
      : {}),
    ...(condition.snapshot
      ? {
          snapshot: {
            url: condition.snapshot.url,
            timestamp: condition.snapshot.timestamp,
            status: condition.snapshot.status,
          },
        }
      : {}),
    verifications: r.verifications.map(jsonVerification),
    ...(fix ? { fix } : {}),
    ...(r.error ? { error: r.error } : {}),
    ...(couldNotCheck ? { couldNotCheck } : {}),
  };
}

export interface JsonReportOptions {
  readonly config: ResolvedConfig;
  readonly version?: string;
  /** Scrubs credential values and key-shaped strings from the finished report. */
  readonly redactor?: Redactor;
}

export function toJsonReport(report: RunReport, o: JsonReportOptions): JsonReport {
  const links = report.results.map(jsonLink);
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, report.counts[v] ?? 0])) as Record<
    Verdict,
    number
  >;
  const built: JsonReport = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    tool: { name: 'link-necromancer', version: o.version ?? '0.0.0' },
    startedAt: report.startedAt,
    root: report.root,
    config: o.config,
    summary: {
      counts,
      fixes: links.filter((l) => l.fix !== undefined).length,
      needsHuman: links.filter((l) => l.needsHuman).length,
    },
    degraded: report.degraded,
    ...(report.truncated ? { truncated: report.truncated } : {}),
    warnings: report.warnings ?? [],
    fileErrors: report.fileErrors,
    stats: report.stats,
    links,
  };
  return o.redactor ? (o.redactor.value(built) as JsonReport) : built;
}

export function serializeReport(report: JsonReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
