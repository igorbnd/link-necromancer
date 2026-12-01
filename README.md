# Link Necromancer

Finds dead and zombie links in docs and repos. Finds where the content went, proves the replacement
is the same content, and opens a PR with the evidence.

Link checkers tell you a URL returned 404. They don't tell you where the page moved to, and they
miss the links that return **200 OK** while actually being a parked domain, a soft 404, or an
entirely different page than the one you linked.

**Try it:** <https://link-necromancer.bondarenko-12.workers.dev>. Press **Try the haunted demo**
for a recorded run with no waiting, or paste a public GitHub repository for a live scan (the free
plan scans the first 10 unique links; the CLI scans everything).

```bash
pnpm install
pnpm necro:demo                          # the seeded haunted repo, replayed, no API keys needed
pnpm necro scan path/to/repo             # live; keys in .env (see .env.example)
pnpm necro fix path/to/repo --pr         # apply the proven fixes and open one PR with the evidence
```

**Status:** the pipeline, the CLI and the dashboard work end to end. The MCP server ships one tool,
`check_links` (`node apps/mcp/dist/bin.js --root .`; registered for Kiro in `.kiro/settings/mcp.json`).
The GitHub Action and the other MCP tools are on the roadmap ([`.kiro/specs/`](.kiro/specs/)). The dashboard's security limits are in
[`apps/web/README.md`](apps/web/README.md#ssrf-on-workers-what-is-and-is-not-covered).

## Two invariants

1. **No fix without grounded evidence.** Every applied fix carries a quote from the old page and a
   quote from the new page, and both are verified to occur in their source text before the fix is
   emitted. A model that invents a quote gets its candidate rejected, not scored lower.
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
| `UNRESOLVED`  | Dead, no successor and no usable archive                    | flag for a human          |

## Layout

```
packages/core     the pipeline: exhume → probe → autopsy → resurrect → verify → adjudicate → deliver
apps/cli          necro scan / necro fix, and the GitHub PR writer
apps/web          the public graveyard dashboard (Cloudflare Workers + Workflows)
apps/action       the GitHub Action
apps/mcp          the MCP server (stretch)
scripts/hooks/    the scripts the agent hooks call, also used by CI
.kiro/            specs, steering and hooks, all committed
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

The product brief and its background research were drafted with Claude outside Kiro. The specs,
design and implementation in this repository were produced in Kiro from that brief.
