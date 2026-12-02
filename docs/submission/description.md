# Link Necromancer

_Draft for the Devpost "About the project" field. Category: **Frankenstein**._

**Try it:** https://link-necromancer.bond777.workers.dev, or open the haunted demo directly at https://link-necromancer.bond777.workers.dev/?demo. The demo
needs no login and no waiting.
**Code:** https://github.com/igorbnd/link-necromancer (MIT).

## The problem

Documentation rots. A README from 2019 links to a wiki that no longer exists, a blog that was sold,
a docs page that moved twice. Link checkers report the obvious cases, a 404 or a DNS failure, and
stop there. You still have to find out where each page went, and you have to trust that the
replacement says the same thing.

Link checkers also miss the worst links. A **zombie link** still returns `200 OK`, but the domain
is now parked and for sale, or the page is a "not found" page served with a success status, or the
URL now serves a different page from the one someone linked. A checker sees `200` and moves on.

## Who it is for

Maintainers of open-source docs, developer-relations and docs teams with hundreds of outbound links,
and anyone who keeps a wiki or a blog in git.

## What it does

Link Necromancer finds dead and zombie links, finds where the content went, proves the replacement
is the same content, and opens one pull request with the evidence.

It is a Frankenstein of services, each doing the one job it is best at:

- **LLMs via [Nebius Token Factory](https://nebius.com/services/token-factory)**, the OpenAI-compatible API
  for open-weight models. A small, fast model classifies pages the heuristics cannot decide, and a
  stronger model verifies each candidate replacement and quotes both pages. Model IDs are
  configuration, checked against the provider's model list on first use.
- **Web search via [Tavily](https://www.tavily.com/)**, to find where a page moved: a search built from
  the archived page's own title, tried on the original site first, then Tavily's extract endpoint to
  read each candidate page.
- **The Wayback Machine**, for what the page said when the link was added.
- **git history**, for when each link was added.
- **The GitHub API**, for the pull request.

Without a Nebius key it runs heuristics and archive comparison only, and never auto-fixes. Without a
Tavily key it looks only at redirects and the archive. Either way, the report says so.

1. **Exhume.** It parses Markdown and MDX into a syntax tree, so links inside code blocks are never
   touched. It records each link's exact byte span, and dates it with `git blame`.
2. **Probe.** It fetches each unique URL politely, with per-host limits, retries and `Retry-After`.
   It keeps "the domain is gone" separate from "the server was slow".
3. **Autopsy.** Cheap heuristics run first (parking fingerprints, soft-404 phrases, a redirect to
   the site root). Then it compares today's page with the Wayback Machine snapshot from when the
   link was added, using the `id_` raw snapshot so the archive toolbar does not skew the score. A
   small open-weight model on Nebius Token Factory is called only when the numbers are ambiguous.
4. **Resurrect.** It looks for a new home: the redirect target, and a Tavily search built from the
   archived page's own title, tried on the same host first.
5. **Verify.** A stronger model on Nebius is told to look for a reason to reject the candidate, and must
   quote both pages word for word. Then the quotes are checked against the real page text. **A
   model that invents a quote gets its candidate rejected outright, not scored lower.** A renamed
   `#section` is repaired against the new page's real headings.
6. **Deliver.** It writes a JSON report and a readable Markdown report. Every fix carries both quotes
   and the snapshot date. Anything uncertain goes to a "needs a human" section. The fix rewrites
   only the URL bytes: line endings, encoding and link text stay byte-for-byte identical.

It ships as a **CLI** (`necro scan`, `necro fix --pr`), an **MCP server** with a read-only
`check_links` tool for coding agents, and a **graveyard dashboard** on Cloudflare Workers.

The dashboard is a graveyard at night. Each link is a tombstone shaped by its verdict: a cracked
stone for drift, a sealed crypt for an archived copy, a leaning plot for a parked domain, and grass
for the living. Resurrected links rise as ghosts, and every card opens on its evidence. Fog drifts,
bats and ghosts cross the sky, spiders drop on their threads, jack-o'-lanterns flicker on the hill,
and a witch crosses the moon. All of it is inline SVG and CSS with no image files. Under "reduce
motion" the whole scene stands still, and screen readers skip the decoration.

## How it is different

|                                 | Reports dead links | Finds the live new home | Catches 200-OK zombies | Proves the replacement                 |
| ------------------------------- | ------------------ | ----------------------- | ---------------------- | -------------------------------------- |
| lychee, markdown-link-check     | yes                | no                      | no                     | no                                     |
| notfoundbot, InternetArchiveBot | yes                | no, archive copy only   | no                     | no                                     |
| BloomSEO                        | yes                | AI suggestion           | not stated             | no evidence shown                      |
| **Link Necromancer**            | yes                | yes                     | yes                    | two quotes, checked against both pages |

## Two rules it never breaks

1. **No fix without grounded evidence.** A fix to a live successor needs both quotes found in their
   source text before it is emitted. This is enforced in the adjudicator itself and property-tested.
   A fix to an archived copy carries the snapshot, its date and a verbatim excerpt.
2. **Byte-exact edits.** Edits are byte spans guarded by the expected bytes, never line and column.
   Property tests cover three cases: applying changes only URL bytes, inverting restores the file,
   and applying twice equals applying once.

## When it is not sure, it says so

- **No model key:** it runs heuristics and archive comparison only, states degraded mode in the
  report, and never auto-fixes.
- **Bot walls and rate limits:** a 403 from bot protection, a 429, or a failure caused by its own
  limits is flagged for a human and never rewritten. A false fix rewrites a working link, which
  costs more than leaving a dead one. The report says "could not check" and why. For example,
  YouTube sends a Cloudflare Worker to Google's bot check, so the dashboard reports that the link is
  probably fine rather than calling it dead.
- **Partial dashboard scans:** a scan that hits the free plan's cap says so and points to the CLI
  for the full run.

## Built with

TypeScript, pnpm workspace, Vitest and fast-check, remark, htmlparser2, Hono, React and Vite,
Cloudflare Workers, Workflows and KV, the Wayback CDX API, Tavily, Nebius Token Factory (OpenAI-compatible),
and the GitHub REST API. Built in Kiro: specs, steering, hooks, MCP, a custom agent and property
tests. See the Kiro write-up.

## Roadmap

- **GitHub Action:** scheduled and on-PR scans that open the fix PR or comment. Specified, not built.
- **MCP server:** `check_links` ships today, so an agent like Kiro can check a document's links while
  it edits. Next: `resurrect_link`, `verify_replacement` and `propose_edits`.
- **Ward:** save every newly added link to the Wayback Machine, so a snapshot always exists.
- HTML and code-comment extraction, and `git blame` dates in the dashboard.
- **Links rot. Facts rot too.** Next: check version numbers and pricing claims in docs against the
  live web, with the same quote-grounded evidence.
