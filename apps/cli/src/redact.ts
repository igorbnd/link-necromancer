/**
 * Central output redaction (necro-cli requirement 6.3).
 *
 * Every byte the CLI hands to its `Io` (stdout and stderr), and the PR body sent to GitHub,
 * passes through here. It removes the exact values of the three credential variables and
 * anything shaped like a token, so an error message from a provider or from the GitHub API,
 * a stack trace, or an `Error.cause` chain cannot carry a key to a terminal or a CI log.
 *
 * Two entry points, because the stream matters. `text` is for stderr and error text and also
 * applies core's `key: value` heuristics. `stream` is for stdout, which may carry a JSON or
 * Markdown report: it replaces only literal credentials and token shapes, which never changes
 * the structure of a document.
 */
import { Redactor, REDACTED } from '@necro/core';
import type { Env } from '@necro/core';

/** The environment variables that hold credentials (see the tech steering). */
export const CREDENTIAL_VARS = ['NEBIUS_API_KEY', 'TAVILY_API_KEY', 'GITHUB_TOKEN'] as const;

/** Shapes that are credentials wherever they appear. Source form avoids a literal token. */
const SHAPES: readonly RegExp[] = [
  /tvly-[A-Za-z0-9_-]{8,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----/g,
];

/** Values shorter than this are not treated as secrets: redacting them would mangle text. */
const MIN_SECRET_LENGTH = 8;

export interface OutputRedactor {
  /** For stderr, error messages and stack traces. */
  readonly text: (input: string) => string;
  /** For stdout, which may carry a report document. Structure-preserving. */
  readonly stream: (input: string) => string;
}

/** Literal forms of a secret: as is, and URL-encoded when that differs. */
function literalsOf(env: Env): string[] {
  const out = new Set<string>();
  for (const name of CREDENTIAL_VARS) {
    const value = env[name];
    if (value === undefined || value.length < MIN_SECRET_LENGTH) continue;
    out.add(value);
    out.add(encodeURIComponent(value));
    out.add(JSON.stringify(value).slice(1, -1));
  }
  // Longest first so a secret containing another is not partly replaced.
  return [...out].sort((a, b) => b.length - a.length);
}

export function createOutputRedactor(env: Env): OutputRedactor {
  const literals = literalsOf(env);
  const core = new Redactor();
  core.addAll(literals);
  const stream = (input: string): string => {
    let out = input;
    for (const literal of literals) out = out.split(literal).join(REDACTED);
    for (const shape of SHAPES) out = out.replace(shape, REDACTED);
    return out;
  };
  return { stream, text: (input) => stream(core.text(stream(input))) };
}
