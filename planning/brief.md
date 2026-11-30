# Link Necromancer: product brief

> This is the input for Kiro's Spec mode. Kiro writes the actual specs (`.kiro/specs/*/requirements.md`, `design.md`, `tasks.md`) from this brief. Don't copy this file into `.kiro/`.
> The research and this brief were drafted with Claude outside Kiro. Say so in the submission write-up.

## One-liner

Link Necromancer finds dead and *zombie* links in docs and repos. It finds where the content went, proves the replacement is the same content, and opens a PR with the evidence.

## Problem

- Docs, READMEs, blogs and code comments rot. Links die, sites move, and domains get parked.
- Existing tools stop early:
  - Link checkers (lychee, markdown-link-check) only report.
  - notfoundbot and InternetArchiveBot swap in a Wayback copy, but never find the live new home.
  - BloomSEO (closed SEO SaaS) suggests AI replacements but shows no proof.
- Nobody catches **zombie links**: pages that still return `200 OK` but are now a parked domain, a soft-404, or different content.

## Audience

- Maintainers of open source docs, developer blogs and internal wikis kept in git.
- Developer-relations and docs teams with hundreds of outbound links.
- AI coding agents editing docs, through the MCP server.

## Category

Primary: **Frankenstein** (Kiroween 2026). It stitches together:
- a link checker
- git history (when each link was added)
- the Wayback Machine (what the link pointed to back then)
- Tavily (where the content lives now)
- open-weight LLMs on Nebius Token Factory (whether the old and new pages are really the same)
- the GitHub API (the PR)

The dashboard has a graveyard theme as a secondary feature, so Costume Contest is a fallback category.

## Link verdicts (the core vocabulary)

| Verdict | Meaning | Action |
|---|---|---|
| `ALIVE` | Reachable, and the content matches what it was when the link was added | none |
| `RESURRECTED` | Dead or zombie, but a live successor was found and verified | replace the URL |
| `ARCHIVED` | Dead, no live successor, but a good Wayback snapshot exists | replace with the snapshot URL |
| `DRIFTED` | Reachable, but the content now says something materially different | flag for a human; suggest a successor if found |
| `PARKED` | The domain is parked or for sale | treat as dead |
| `SOFT_404` | Returns 200 but is an error or "not found" page, or redirects to the homepage | treat as dead |
| `UNRESOLVED` | Dead, with no successor or archive | flag for a human |

## Pipeline

1. **Exhume (extract).** Find links in Markdown, MDX, HTML, and code comments in common languages. Record the file, line and column, the link text, and any `#anchor`. Get the date each link was added from `git blame`.
2. **Probe.** Fetch each unique URL with a GET request, following redirects, with per-host rate limits, timeouts and retries. Classify network failures (DNS, TLS, timeout) separately from HTTP errors.
3. **Autopsy (zombie check).** For reachable links:
   - Run cheap heuristics first: soft-404 phrases, a redirect to the homepage, parked-domain fingerprints.
   - Then fetch the Wayback snapshot nearest the link's added date (CDX API) and compare it to today's page.
   - Call the LLM only when the heuristics can't decide.
4. **Resurrect.** For links that are dead or classified as zombies, gather candidates from:
   - (a) the final redirect target
   - (b) a Tavily search built from the old page's title and headings, from Wayback, preferring the same domain
   - (c) the Wayback snapshot itself

   Fetch candidate content with Tavily extract.
5. **Verify.** A Token Factory model compares the old content with each candidate. It returns a JSON verdict: match score from 0 to 1, a short reason, and **quoted evidence from both pages**. Repair the anchor if the old `#section` was renamed.
6. **Bury or raise (deliver).**
   - Write a JSON report and a Markdown report.
   - Open one PR with all fixes at or above the confidence threshold, with an evidence table in the description.
   - Put fixes below the threshold in a "needs a human" section.
   - Rewrite only the URL bytes. Leave everything else in the file untouched.
7. **Ward (prevention, stretch goal).** When a PR adds new links, save them to the Wayback Machine (Save Page Now) so a backup always exists.

## Deliverables

| Piece | MVP? | Notes |
|---|---|---|
| `core` library | yes | The pipeline above. It works without the LLM in a degraded, heuristics-only mode. |
| CLI `necro` | yes | `necro scan <path>`, `necro fix <path> --pr`, `--json`, `--threshold`, `--changed-only` |
| GitHub Action | yes | Scheduled or on-PR scans that open a fix PR or comment |
| Graveyard dashboard (web) | yes | Paste a public GitHub repo URL to scan it and see the graveyard: each dead link is a tombstone, resurrected ones rise as ghosts, and each card shows the evidence. Fixes download as a patch. Judges can use it without logging in. |
| MCP server | stretch | Tools `check_links`, `resurrect_link` and `verify_replacement`, so Kiro, Claude or any other agent can fix links while editing |
| Ward (Save Page Now) | stretch | Needs archive.org keys |
| Stale-claim detection | future | "Facts rot too": check version and pricing claims in docs against the live web. Mention it only as the roadmap in the pitch. |

## Suggested stack (Kiro may refine it)

- TypeScript on Node 20+, as a pnpm workspace: `packages/core`, `apps/cli`, `apps/action`, `apps/web`, later `apps/mcp`.
- Web: Next.js on Vercel. Scans run in API routes. Cap the number of links per scan so a scan fits the function time limit.
- LLM: Nebius Token Factory through the OpenAI-compatible API (`https://api.tokenfactory.nebius.com/v1/`).
  - Put model IDs in config. Check them against the `/v1/models` list.
  - Use a small, fast model for classification and a stronger one for the final verification.
  - Use JSON or structured output.
- Search and extract: Tavily (search with domain preference, then extract).
- Archive: the Wayback CDX and availability APIs.
- Tests: Vitest, plus fast-check for property-based tests.
- Repo: public GitHub, MIT license, `/.kiro/` committed.

## Properties worth testing (for Kiro's PBT)

- URL normalization is idempotent: `normalize(normalize(u)) == normalize(u)`.
- Applying fixes changes **only** the URL bytes. Removing them restores every other byte of the file.
- Applying the same patch twice gives the same result as applying it once.
- Extraction never reports a link inside a fenced code block as a doc link, unless code-comment mode is on.
- Anchor slugs match how GitHub generates heading anchors, including unicode, duplicate headings and punctuation.
- Each verdict maps to exactly one action, and `ALIVE` never produces a change.

## Non-goals

- Crawling whole external websites.
- Fixing internal relative links between files. (Possible later.)
- Supporting git hosts other than GitHub for PRs.

## Demo plan (3 minutes or less)

1. Problem in 20 seconds: a real-looking docs repo full of rotten links. A link checker prints only "404".
2. Run `necro scan` on a seeded "haunted" demo repo. Show the verdict summary, including two zombies that look fine (a parked domain and a soft-404).
3. Show the graveyard dashboard: tombstones, then the resurrection animation, then an evidence card with quotes from the old page (Wayback, 2019) and the new page.
4. Show the PR on GitHub with the evidence table.
5. Show the Kiro story in 40 seconds: the spec, the hooks firing on save, a PBT catching a real bug.
6. Close on the roadmap: "Links rot. Facts rot too."

## Success criteria

- On the seeded demo repo, every planted case gets the expected verdict.
- No fix is applied without quoted evidence.
- A judge can scan any small public repo from the hosted dashboard with no setup.
