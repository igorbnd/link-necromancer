# Progress

**Phase:** build complete. **Next:** the submission items only the human can do (below).

## Done

- **core-pipeline:** tasks 1-16 (all non-deferred). Haunted acceptance, negative-evidence,
  degraded-mode and calibration tests pass in replay. Rule 0 added from live traffic: inconclusive
  probes (bot walls, rate limits, our own limits) are flagged "could not check" and never rewritten.
- **necro-cli:** all non-deferred tasks. `necro scan`, `necro fix` (`--dry-run`, `--patch`, `--pr`),
  output redaction. `pnpm necro:demo` runs with no keys.
- **graveyard-dashboard:** tasks 1 to 9.4, deployed on the Cloudflare free plan. The haunted demo,
  live scans, the Halloween night scene (tombstones, ghosts, bats, spiders, pumpkins, a witch, all
  still under reduced motion), a header with Home, demo and GitHub links, and Markdown, JSON and
  patch downloads.
- **mcp-server:** `check_links` only (runbook §4 exception), registered for Kiro.
- **CI:** green on Node 20 and 22 since 2 Dec, after a four-cause repair. The session-start hook
  shows the last CI result.
- **Submission drafts** in `docs/submission/`.
- **GitHub repo:** public, MIT, description, homepage link and topics set.

## Next (human)

- Task 9.5: a keyboard-only pass and a reduced-motion pass on the live site, plus a real phone.
- Record the video (`docs/submission/video-script.md`). It needs a real PR on a scratch repo.
- Publish the blog post and the social post, then fill in the Devpost form (Frankenstein).
- Read the official rules once at https://kiroween.devpost.com/rules: automated fetches are blocked,
  so the agent could not verify every clause.
- After the hackathon: rotate the Nebius, Tavily and GitHub keys.

## Blockers

- None.

## Live URLs

- Dashboard: https://link-necromancer.bond777.workers.dev
- Haunted demo, direct: https://link-necromancer.bond777.workers.dev/?demo
- How it works: https://link-necromancer.bond777.workers.dev/about
- Repository: https://github.com/igorbnd/link-necromancer

## Schedule check

- 30 Nov evening: on schedule.
- 1 Dec: core, CLI and dashboard done and deployed, about two days ahead.
- 2 Dec: Halloween look, MCP `check_links`, CI repair and user-reported fixes done. Only the
  human submission items remain, with two days to the 4 Dec 9:00 am PT target.
- 3 Dec: fixed the hosted live scan failing with "Connection error." (the free plan's subrequest budget). Redeployed; a live scan of `igorbnd/link-necromancer` completes.
