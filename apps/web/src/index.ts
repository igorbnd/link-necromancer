/**
 * Graveyard dashboard — workspace slot.
 *
 * Deliberately not a Next.js app yet. Scaffolding the App Router project, the
 * GitHub-API-backed FileSystem and Git adapters, and the SSRF guard is
 * `graveyard-dashboard` tasks 1 and 2, and that spec's task 3 (the SSRF guard)
 * must land before anything here probes a URL from visitor input.
 *
 * This file keeps the package a valid workspace member and TypeScript project
 * reference until then.
 */
export const WEB_PACKAGE = '@necro/web' as const;
