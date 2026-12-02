/**
 * Package marker for `@necro/web`. Not an entry point.
 *
 * The dashboard's real entry points are `src/worker/index.ts` (the Cloudflare Worker: Hono API and
 * the scan Workflow, see `wrangler.jsonc`) and `src/client/main.tsx` (the Vite + React SPA). This
 * file only keeps the package's TypeScript project non-empty when it is built on its own.
 */
export const WEB_PACKAGE = '@necro/web' as const;
