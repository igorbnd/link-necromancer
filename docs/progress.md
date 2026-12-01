# Progress

**Phase:** submission kit drafted. **Next:** human items: 9.5 browser check, video, blog, social post, Devpost form.

## Done

- core-pipeline tasks 1-16 (all non-deferred). Haunted acceptance, negative-evidence, degraded and calibration tests pass in replay.
- necro-cli (all non-deferred tasks): scan, fix, `--pr`, redaction, acceptance. `pnpm necro:demo` works with no keys.
- graveyard-dashboard tasks 1-9.4: deployed, haunted demo button, live scans complete on the free plan. 1,654 tests green.
- MCP server: `check_links` (read-only, stdio), registered in `.kiro/settings/mcp.json`. Used live on this repo's README, docs and specs: 18 links, all alive.
- Live scans of `sindresorhus/is` and `sindresorhus/ky` complete inside the free caps with no false fix. They found six bugs replay could not (see the usage log, 1 Dec "dashboard deployed").
- Free-plan spike (1.4): the 50-subrequest limit is per invocation; a sleep between Workflow steps resets it.

## Next

- **Human:** 9.5 on the live URL: Tab through the page with no mouse (submit, demo, filters, evidence, replay), and once with the OS "reduce motion" setting on (the ghost should appear without rising and the Replay button should be gone).
- Submission kit drafted in `docs/submission/` (description, Kiro write-up, video script, blog, social post, checklist). The checklist lists what is left for the human.

## Blockers

- None.

## Live URLs

- Dashboard: https://link-necromancer.bondarenko-12.workers.dev

## Schedule check

- 30 Nov evening: on schedule.
- 1 Dec: core-pipeline, necro-cli and the dashboard are done and deployed. The runbook targeted deploy for Thu 3 Dec afternoon, so about two days ahead.
