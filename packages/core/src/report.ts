/**
 * What a browser needs to read and render a report: the verdict vocabulary, the report types and
 * the Markdown renderer. Exposed as `@necro/core/report` so the dashboard SPA does not bundle the
 * whole pipeline (the LLM SDK, the Markdown parser) just to show results.
 */
export { ACTION_FOR, VERDICTS } from './model/verdict.js';
export type { Action, Cause, Verdict } from './model/verdict.js';
export { toMarkdownReport } from './deliver/report-md.js';
export type { JsonLink, JsonReport, JsonVerification, JsonFix } from './deliver/report-json.js';
export type { DegradedMode } from './model/types.js';
