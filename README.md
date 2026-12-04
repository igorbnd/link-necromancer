# Link Necromancer

Checks the links in the docs of a code repository, on GitHub, GitLab, Bitbucket or any other git
host. It finds dead and zombie links, finds where the content went, proves the replacement is the
same content, and opens a PR with the evidence.

- **The website** scans public GitHub repositories, with nothing to install.
- **The CLI** scans a local clone from any git host, including private repositories. Opening the
  pull request (`--pr`) is GitHub-only; on other hosts, `necro fix` edits the files and
  `--patch` writes a patch you can push or attach yourself.

[![Link Necromancer demo video on YouTube](https://img.youtube.com/vi/XstEOkR_mtk/hqdefault.jpg)](https://youtu.be/XstEOkR_mtk)

**Demo video (under 3 minutes):** <https://youtu.be/XstEOkR_mtk>

Link checkers tell you a URL returned 404. They don't tell you where the page moved to, and they
miss the links that return **200 OK** while actually being a parked domain, a soft 404, or an
entirely different page than the one you linked.

It uses **LLMs via [Nebius Token Factory](https://nebius.com/services/token-factory)** (open-weight models
over an OpenAI-compatible API) to classify zombie pages and verify replacements, **web search via
[Tavily](https://www.tavily.com/)** to find where content moved, the **Wayback Machine** for what a page
said when the link was added, and **git history** for when that was.

**Try it:** <https://link-necromancer.bond777.workers.dev>, or open the haunted demo directly at
<https://link-necromancer.bond777.workers.dev/?demo> for a recorded run with no waiting and no API
calls. You can also paste a public GitHub repository for a live scan (the free plan scans the first
10 unique links; the CLI scans everything).

## Screenshots

The haunted demo: a seeded repository with ten planted cases, scanned in replay mode.

![Link Necromancer: the title card](docs/images/title.png)

The graveyard. Resurrected links point to the live successor, archived ones to a Wayback snapshot.

![The graveyard: verdict counts and a tombstone for each link](docs/images/graveyard.png)

Every fix carries a quote from the old page and a quote from the new page, both checked against their source text.

![Evidence cards: old and new quotes, match score and the repaired anchor](docs/images/evidence.png)

A link whose replacement is not proven is never rewritten. It goes to a human, with a suggestion.

![A drifted link and two unresolved links, flagged as needing a human](docs/images/needs-a-human.png)

![The four parts: git history, web archive, Tavily and Nebius Token Factory](docs/images/four-parts.png)

![Built in Kiro: specs, steering and hooks](docs/images/built-in-kiro.png)

## Quick start

```bash
git clone https://github.com/igorbnd/link-necromancer && cd link-necromancer
pnpm install
pnpm necro:demo                          # the seeded haunted repo, replayed, no API keys needed
pnpm necro scan path/to/repo             # any local clone, any git host; keys in .env (see .env.example)
pnpm necro fix path/to/repo --pr         # apply the proven fixes and open one PR with the evidence
```

**Status:** built for [Kiroween 2026](https://kiroween.devpost.com/), category Frankenstein.

- **Works end to end:** the pipeline (`packages/core`), the CLI (`apps/cli`), and the graveyard
  dashboard on Cloudflare Workers (`apps/web`). Its security limits are in
  [`apps/web/README.md`](apps/web/README.md#ssrf-on-workers-what-is-and-is-not-covered).
- **MCP server (`apps/mcp`):** ships one read-only tool, `check_links`. Run it with
  `node apps/mcp/dist/bin.js --root .`. It is registered for Kiro in `.kiro/settings/mcp.json`.
- **Roadmap:** the GitHub Action (`apps/action` holds a placeholder) and the other MCP tools are
  specified in [`.kiro/specs/`](.kiro/specs/) but not built.
- **How it was built with Kiro:** see [`docs/kiro-usage-log.md`](docs/kiro-usage-log.md).

## Two invariants

1. **No fix without grounded evidence.** A fix to a live successor carries a quote from the old page
   and a quote from the new page, and both are verified to occur in their source text before the fix
   is emitted. A model that invents a quote gets its candidate rejected, not scored lower. A fix to an
   archived copy carries the snapshot itself, its date and a verbatim excerpt.
   Links the checker cannot judge (a bot wall, a rate limit, a 401 or 403, or a failure on our side)
   are never rewritten; they are reported as "could not check".
2. **Byte-exact edits.** A fix rewrites the URL span and leaves every other byte of the file
   untouched — line endings, trailing whitespace, encoding, link text.

## Verdicts

Two fields travel together: `cause` says why a link is broken, `verdict` says what to do about it.
So a parked domain with a good 2019 snapshot is `verdict: ARCHIVED, cause: PARKED` — the fix is the
snapshot, and the report still shows it was detected as parked.

| Verdict       | Meaning                                                     | Action                    |
| ------------- | ----------------------------------------------------------- | ------------------------- |
| `ALIVE`       | Reachable, content still matches                            | none                      |
| `RESURRECTED` | Dead or zombie, live successor found and verified           | replace the URL           |
| `ARCHIVED`    | Dead or zombie, no verified successor, good snapshot exists | replace with the snapshot |
| `DRIFTED`     | Reachable, but materially different content                 | flag for a human          |
| `PARKED`      | Domain parked or for sale                                   | flag for a human          |
| `SOFT_404`    | Returns 200 but is an error or not-found page               | flag for a human          |
| `UNRESOLVED`  | Dead with nothing to replace it, or could not be checked    | flag for a human          |

## Layout

```
packages/core     the pipeline: exhume → probe → autopsy → resurrect → verify → adjudicate → deliver
apps/cli          necro scan / necro fix, and the GitHub PR writer
apps/web          the public graveyard dashboard (Cloudflare Workers + Workflows)
apps/mcp          the MCP server: the read-only check_links tool
apps/action       the GitHub Action (placeholder; on the roadmap)
fixtures/         the seeded haunted repo, recorded provider responses, the recorded report
scripts/hooks/    the scripts the agent hooks call, also used by CI
docs/             progress and the Kiro usage log
.kiro/            specs, steering, hooks, MCP settings and a custom agent, all committed
```

## Development

Requires Node ≥ 20.19 and pnpm (pinned via `packageManager`, so Corepack will fetch it).

```bash
pnpm install
pnpm build          # tsc -b over the project references
pnpm typecheck      # build projects, then the root config which also covers tests
pnpm test           # vitest --run
pnpm test:prop      # the fast-check property suite only
pnpm lint
pnpm format
```

### TypeScript config layout

Two configs per concern, because tests must be typechecked but must not land in `dist/`:

- `tsconfig.build.json` (root) — solution file; references one `tsconfig.build.json` per package,
  each composite, emitting, and excluding `*.test.ts`.
- `tsconfig.json` (root) — typechecks everything including tests, emits nothing. No package has a
  plain `tsconfig.json`, so this is also what `typescript-eslint`'s project service resolves to,
  which is what lets ESLint lint test files.

`vitest.config.ts` aliases `@necro/core` to its TypeScript source, so tests and the save hook run
without needing a current build.

### Toolchain pins

| Pin              | Why not latest                                                                        |
| ---------------- | ------------------------------------------------------------------------------------- |
| `typescript@6`   | `typescript-eslint@8` peers on `typescript <6.1.0`, so TS 7 is not yet lintable       |
| `vitest@4`       | Vitest 5 requires Node ≥ 22.12, which breaks the Node 20 support floor                |
| `@types/node@20` | Pins the visible API surface to the support floor so Node 22-only APIs fail typecheck |

CI runs tests on Node 20 and 22, and smoke-tests the built CLI on both, so the floor is verified
rather than assumed.

## Credentials

Read from the environment only, never from a committed file. All are optional; missing ones degrade
capability rather than failing a run, and the report always states when it ran degraded.

| Variable         | Used for                | Absent means                                  |
| ---------------- | ----------------------- | --------------------------------------------- |
| `NEBIUS_API_KEY` | LLM classify and verify | heuristics-only mode                          |
| `TAVILY_API_KEY` | search and extract      | redirect target and archive candidates only   |
| `GITHUB_TOKEN`   | PR creation             | `necro fix --pr` exits 2; scanning unaffected |

## License

MIT. See [LICENSE](LICENSE).

## Provenance

The brief, research and recovery runbook (`planning/`) were drafted with Claude outside Kiro; the
specs, steering, hooks and code were produced in Kiro.
