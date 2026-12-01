# Progress
**Phase:** graveyard-dashboard built; waiting on a Cloudflare login to deploy. **Next:** deploy, the free-plan spike, acceptance (tasks 1.4, 9.x).
## Done
- core-pipeline tasks 1-16 (all non-deferred). Haunted acceptance, negative-evidence, degraded and calibration tests pass in replay.
- necro-cli (all non-deferred tasks): scan, fix, `--pr`, redaction, acceptance. `pnpm necro:demo` works with no keys.
- graveyard-dashboard tasks 1-8 except 1.4: URL guard, GitHub file system, KV cache, rate limit, scan job, Hono API, Workflow, SPA with the "Try the haunted demo" button, export bar. 1,615 tests green. A live scan of a public repo ran end to end under `wrangler dev` with no account.
- Recorded haunted report: `fixtures/reports/haunted/` (bundled into the SPA for the demo button).
- R0: logs, recovery steering, MCP config, evidence-reviewer agent, log-usage steering, `.env` loading.
## Next
- **Human, once:** `pnpm exec wrangler login`, then `wrangler kv namespace create SCAN_KV` (paste the id into `apps/web/wrangler.jsonc`), then `wrangler secret put GITHUB_TOKEN`, `NEBIUS_API_KEY`, `TAVILY_API_KEY`. Commands are in `apps/web/README.md`.
- Then: deploy (9.1), the free-plan subrequest spike (1.4, settles the free caps), acceptance on the hosted URL (9.3 to 9.5), URL into the README and this file.
- If the free plan is too small for a live scan: ship replay-only (the demo button already works) and ask before paying.
## Blockers
- Cloudflare login (interactive). Nothing else.
## Live URLs
- None yet.
## Schedule check
- 30 Nov evening: on schedule.
- 1 Dec: core-pipeline, necro-cli and the dashboard code are done. The runbook had the dashboard replay demo on Thu 3 Dec morning and deploy that afternoon, so about two days ahead. The remaining risk is the deploy and the free-plan limits, not code.
