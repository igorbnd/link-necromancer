# Kiro usage log

Dated entries, appended after every phase and spec. Source for `docs/submission/kiro-writeup.md`.

## 2026-11-24 to 2026-11-30: Kiro Web (backfilled from `git log`)

- **Features:** specs, steering, hooks, Kiro Web sessions.
- **Spec-first start (24 Nov).** Five specs written before any code: core-pipeline, necro-cli, graveyard-dashboard, github-action, mcp-server (304 tasks). Steering (product, tech, structure, testing, providers, demo-runbook) and six hooks followed the same day.
- **Branch-and-PR-per-task workflow (29-30 Nov).** Each task went on its own branch and PR: workspace scaffolding (#3), types, verdict vocabulary, config and redactor (#4), provider cache (task 3, branch `feat/core-types-config`, never merged).
- **Finding: `PostFileSave` hooks do not fire in Kiro Web.** Per the hook types docs, Web runs only Prompt Submit, Agent Stop, Session Start, Pre Tool Use and Post Tool Use. Three of the six hooks (`core-save-check`, `spec-sync-reminder`, `fixture-expectations-reminder`) were therefore inert there. See `.kiro/hooks/README.md`.
- **Why the project moved to the IDE.** The spec plan (304 tasks) exceeded the days left. The per-task PR flow cost review round trips. Save hooks, MCP, custom agents and "Run all tasks" need the IDE. Two agents committing to one repo would conflict, so Web was dropped entirely.
- **Surprising:** the Web session wrote a spec-valid but far too large plan; the recovery runbook (drafted with Claude outside Kiro) cut it to a demo slice.

## 2026-11-30: Phase R0, move to the IDE

- **Features:** Kiro IDE Default agent, steering, hooks, MCP, custom agent.
- Merged `origin/feat/core-types-config` (task 3) into `main`. Typecheck, lint and 134 tests green (the runbook said 76 before the merge).
- **Env loading:** `.env.example` added; `pnpm necro` runs the CLI with Node's `--env-file-if-exists=.env`. No dotenv dependency.
- **Hook format finding:** the six existing `.kiro/hooks/*.json` files already use the IDE schema (`version: "v1"`, `hooks[]`, PascalCase triggers, `action.type` command or agent). No conversion needed.
- **"Log usage" is a manual steering file, not a hook.** The IDE docs say new Manual-trigger hooks cannot be created in the IDE; the on-demand route is a steering file with `inclusion: manual`, run as `/log-usage`. Added `.kiro/steering/log-usage.md`.
- **MCP:** `.kiro/settings/mcp.json` with Tavily (stdio, `tavily-mcp`) and GitHub (remote HTTP). Both read keys from environment variables, so Kiro must be launched from a shell that exports them from `.env`.
- **Custom agent:** `.kiro/agents/evidence-reviewer.md`, read-only (`tools: ["read"]`, write and shell denied).
- **Steering:** `.kiro/steering/recovery.md` (always) summarizes the runbook rules and links it.
- **Spec cuts (§4):** deferred tasks moved to `## Deferred (after the hackathon)` as plain bullets so "Run all tasks" skips them. Counts: core-pipeline 11 blocks deferred, necro-cli 5, dashboard 6, github-action and mcp-server all. Each `design.md` gained a "Deviations" section; deferred requirements are marked "(deferred)". Added dashboard task 5.6 (replay-demo button). A small script (not Kiro) did the mechanical move.
- **Pending:** first run of the evidence-reviewer agent happens after core-pipeline produces the haunted-repo report (§5.1).
- **Surprising: the secret-leak guard used `mapfile`, which macOS bash 3.2 lacks.** `check-secrets.sh` crashed on the Mac (it was written and tested on Linux in Kiro Web). Replaced with a portable read loop. Lesson: Web-authored scripts need a run on the developer's machine.

## 2026-11-30: core-pipeline tasks 4 to 6 (URL, haunted repo, exhume)

- **Features:** spec tasks, property tests (fast-check), testing steering.
- Tasks 4 and 5 were finished but uncommitted at session start; one lint error (`\-` in a regex class) blocked the commit. Committed as `7db9341`.
- Task 6 exhume: remark + GFM + MDX AST walk that never visits `code` or `inlineCode`, an offset index (UTF-16 to byte, CRLF, lone CR, BOM, multibyte), URL filter, blame parser, discovery with globs, per-file error isolation. 94 exhume tests; haunted-repo test builds the real git history in a temp dir and checks the 10 planted links, byte spans and 2019 to 2023 blame dates.
- **PBT finding (generator, not code):** the first run of the code-block property failed with a counterexample where `    https://code.example/x` followed `- item`. CommonMark treats an indented line after a list item as a list continuation paragraph, so the link is legitimately a doc link. Fix: the generator separates blocks with an HTML comment that closes any open list. The extractor was right.
- **Decision:** `Git` interface returns porcelain text; parsing lives in core so it is testable without git.
- **Surprising:** the WHATWG URL parser rewrites `[::ffff:127.0.0.1]` to `[::ffff:7f00:1]`, so the private-IP filter needed a hex form. A table test row caught it.

## 2026-11-30: core-pipeline task 7 (probe)

- **Features:** spec tasks, testing steering (no network in tests).
- Built the fetch-based probe client (manual redirects, chain, body cap with stream cancel, timeout), error classifier (code chain, then message fallback for Workers), retry with backoff and Retry-After, per-host and global limiter, `extractMain` on htmlparser2, and a cache wrapper with the 24 h TTL. 99 new tests, all on a scripted fake `fetch`; fake timers for the limiter.
- **Decision:** the client blocks private and local targets on every redirect hop. Not in the spec text; cheap, and the dashboard will fetch user-supplied repos. Recorded in Deviations.
- **Decision:** `Retry-After` travels beside the result (`Attempt`), not inside `ProbeResult`, so the cached payload stays the documented shape.
- **Test bug caught:** limiter starvation test compared absolute fake-clock time to a constant; fixed by anchoring to `t0`.

## 2026-12-01: core-pipeline tasks 8 to 16 (Wayback to acceptance)

- **Features:** spec tasks run in sequence, property tests, table tests, replay fixtures, testing steering.
- Built: Wayback provider, autopsy tiers, OpenAI-compatible LLM provider, Tavily provider, candidate discovery, verifier with quote grounding, pure adjudicator, byte-exact edit engine, JSON and Markdown reports, `scan()` with caps, and the haunted-repo acceptance suite. 1118 tests.
- **The haunted-repo acceptance test passed on its first run** (all 10 planted cases, 0 cache misses). The fixtures written in Kiro Web fixed the exact call shapes (query = archived title, three search scopes, `PageDigest` of 1500 characters), and the stages were written to match them. That is the payoff of recording fixtures before the stages existed.
- **PBT finding 1 (edits, idempotence and undo).** Counterexample `file "a", edit a -> ah`. Applying it twice gave `ahh`, and undoing `ah -> a` was misread as "already applied" because the replacement is a prefix of the original. Fix: check "all replacements already at their shifted positions" first, and make undo use `detectApplied: false`. Both are regression unit tests in `edits.test.ts`.
- **PBT finding 2 (zero-length span).** Counterexample `file "hh", edits [0,1) h -> "" and [1,2) h -> p`. Undoing the deletion produces a zero-length span, which the validator rejected. Fix: allow `byteEnd === byteStart`.
- **Decision (spec contradiction).** Verdict precedence rule 2 ("dead or zombie, good snapshot -> ARCHIVED") would claim every `CONTENT_DRIFT` link, since drift is only detected with a snapshot, making `DRIFTED` unreachable and contradicting `expected.json`. Rule 2 now excludes drift. Recorded in `requirements.md` and Deviations.
- **Decision (stricter than spec).** Edits apply all-or-nothing per file. Offsets move when anything earlier changes, so a partly stale set is not trustworthy.
- **Decision.** The archive snapshot is not a verified candidate; it is the fallback in rule 2. An `ARCHIVED` fix carries a verbatim snapshot excerpt as its evidence.
- **Fixture-driven fixes to earlier work:** the fixtures query `Gravel Forum` (reference-style link text) and `Community` (enclosing heading of an autolink), which exhume did not provide. Added `enclosingHeading` to `LinkRef`, taught definitions to take their text from the reference that uses them, and stopped giving autolinks the URL as link text.
- **Tooling surprise 1:** the shell tool turned `)!;` into `)!\;` inside a heredoc, producing parse errors in a generated test file, and long multi-heredoc commands sometimes returned no output and did not run. Fix: write long text with the file tool, keep shell commands short, and check `git status` after any command that returns nothing.
- **Tooling surprise 2:** the runtime-neutrality script scans every non-`.test.ts` file, so shared test helpers must be named `*.test-util.ts`; they are now excluded from the script and from the build.
- **Licence note:** `openai` (Apache-2.0) and `htmlparser2` (MIT) are compatible with MIT distribution.
- **Evidence-reviewer run (custom agent, runbook 5.1).** Read-only review of `fixtures/reports/haunted/necro-report.json`. Result: all 10 (verdict, cause) pairs match, every quote is grounded in the recorded text, the drifted link was held back. Findings: (1, medium) the four ARCHIVED fixes carry a snapshot excerpt, not a quote pair, which a reader could take as breaking "every fix has both quotes". Recorded as a stated deviation and the report says "No live successor was proven"; the spec exempts archive fallback from model verification. (2, medium) parked and soft-404 links are auto-fixed to a snapshot, matching the verdict precedence. (3, low) the anchor-repair quote is mid-sentence and does not span the renamed heading. (4, low) a stale note in `expected.json` said the fix keeps the path; fixed. (5, low) none to act on. First use of the agent: it did what it was built for, and it caught a real documentation drift in the fixtures.

## 2026-12-01: graveyard-dashboard tasks 1 to 8 (everything that needs no Cloudflare account)

- **Features:** spec tasks, providers steering (URL guard rules), testing steering, local `wrangler dev`.
- **Process note:** the IDE "Run all tasks" run for this spec did not produce any change in the repository (no ticks, no commits, `apps/web` still the stub), so the work was done directly in the Default agent session instead. Recorded because the runbook assumed the IDE run.
- Built the URL guard (51 tests, including every IP-literal spelling and a public URL redirecting into the private network), GitHub file system and repo resolver, KV cache store, per-IP rate limit, the scan job as step functions, the Hono API, the Workflow, and the SPA (submit form, graveyard, headstones, evidence card, resurrection animation, export bar, progress and failure views). 190 dashboard tests.
- **Ran it for real:** `wrangler dev` bundled and ran the Worker and Workflow locally with no account, and a live scan of a small public repository completed in two batches (12 links, all ALIVE, degraded mode stated because no keys were set).
- **PBT-style finding:** a table test on the repo-input parser found `../x` accepted as owner `..`, a path traversal into the GitHub URL. Fixed.
- **Measured finding (CPU):** HTML extraction of a 512 KB page costs about 24 ms, over the free plan's 10 ms per step. Decision: cap the free plan's body read at 64 KB (about 3 ms). Flaky absolute timing assertions were replaced by relative ones.
- **Decision:** a Workflow step is a batch of files run through `core.scan()`, not a new staged core API.
- **Decision:** the unified diff emitter moved from the CLI into core, since the dashboard needs it and surfaces must not hold pipeline logic.
- **Decision:** a `@necro/core/report` subpath cut the SPA bundle from 737 KB to 256 KB.
- **Tooling surprise:** several long shell commands with multiple heredocs again returned nothing and did not run. Writing files with the file tool avoided it.
- **Waiting on the human:** `wrangler login`, KV namespace creation and secrets, then deploy (9.1), the free-plan subrequest spike (1.4) and the acceptance checks (9.3 to 9.5).

## 2026-12-01: dashboard deployed to the free plan, and what live traffic found

- **Features:** wrangler deploy, Workflows, KV, live scans against real repositories (`sindresorhus/is`, `sindresorhus/ky`).
- **Live URL:** <https://link-necromancer.bond777.workers.dev>.
- **Spike answer (task 1.4):** the free 50-subrequest limit is per invocation, and consecutive Workflow steps can share one invocation. A one-second `step.sleep` between batches gives each batch a fresh invocation. A cold 10-link scan now completes on the free plan, so no paid plan is needed.
- Every finding below came from live traffic. None showed up in the replay suite, because recorded fixtures cannot produce platform limits or bot protection:
  1. Wrapping all providers in the SSRF guard broke the model, search and archive calls ("Connection error"), because the guard requires `redirect: 'manual'`. Only page probes go through the guard now.
  2. A 4 MB page hung a step for 5 minutes. Cancelling a body through a `TransformStream` waits for the whole upstream on Workers. Fix: bounded body read, abort on truncation, pull-based byte counting.
  3. **Invariant near-miss:** probes that failed because of our own limits came out `NETWORK_ERROR` and then `ARCHIVED`, which would have rewritten working links. Then npm's 403 for Workers did the same. New rule, property-tested: inconclusive outcomes (`other`, `blocked`, 401, 403, 429) are flagged for a human and never rewritten.
  4. Those transient failures were also being cached in KV for 24 h. The cache now has a `shouldStore` predicate.
  5. At the 64 KB free-plan read cap, MDN pages are only their navigation, so they all looked `DRIFTED`. A truncated body is no longer evidence of drift.
  6. "Worker exceeded CPU time limit" happened because each step re-parsed the README. Links are now extracted once in the plan step and passed to `scan()`.
- **Lesson for the write-up:** the replay suite proved the pipeline's logic, and the live deploy proved its assumptions about the world wrong. Both found real bugs. Live traffic produced the most dangerous one, a working link about to be rewritten, which the haunted repo could not have planted.
- **Waiting on the human:** task 9.5 (keyboard-only and reduced-motion pass on the live page).

## 2026-12-01: necro-cli, run by the IDE's "Run all tasks" (backfilled from the run's progress notes)

- **Features:** spec task execution in the IDE ("Run all tasks" on `necro-cli/tasks.md`), one commit per task.
- Built `necro scan` and `necro fix` (`--dry-run`, `--patch`, `--pr`, `--fail-on`, `--json`/`--markdown`, `--verbose`), the GitHub PR writer (blob, tree, commit, ref, PR, with no local push), create-or-update of an existing PR, and branch suffixing for closed PRs.
- **Structural safety:** `necro scan` never constructs a fix applier, and a test asserts it cannot write.
- **Bug found by the run (4.8):** the summary and evidence renderers read a nonexistent `r.edit`, so fixes rendered without their new URL. Fixed by reading core's `editFor`, with a replay test.
- **Credential leaks found (6.2):** the run disabled central redaction to confirm the leaks were real. Credentials leaked through internal-error messages, failed report-write messages, and GitHub `getRef` and `createBlob` failures. Now every stdout and stderr byte goes through one output redactor. 60 leak tests cover every output path, with and without `--verbose`.
- **Bug found by the acceptance test (6.4):** in replay mode the cache applied the 24 h TTL, so every recorded probe was stale and every link came out `UNRESOLVED / NETWORK_ERROR`. Replay now ignores the TTL. Also added `pnpm necro:demo`, which needs no keys.
- **Found by the run:** the recorded haunted report was git-ignored, so the dashboard demo would have shipped without it. It is now tracked.
- **Acceptance (6.5):** `necro fix --pr` against a stateful fake GitHub opens one PR with one commit. Each changed blob equals the base bytes with only the URL spans replaced. A rerun makes zero mutating calls.
- **Contrast with the dashboard run:** "Run all tasks" on `graveyard-dashboard/tasks.md` changed nothing in the repository, so that spec was executed in the agent session instead.

## 2026-12-02: MCP server, `check_links` (runbook §4 exception)

- **Features:** MCP (building a server rather than only using one), the official `@modelcontextprotocol/sdk` (MIT), Kiro MCP config.
- Built `necro-mcp` over stdio with one read-only tool, `check_links`. It scans a file, a directory or inline Markdown, and returns a summary first, then one entry per link that is not alive, with the proven fix (new URL, score, both quotes, archive date) or a suggestion for a human. It also enforces a root jail (including symlinks), a `maxLinks` partial marker, and structured errors naming the stage and whether a retry could help.
- 18 tests drive a real MCP client over an in-memory transport against the haunted repo in replay. Every planted verdict comes back, a hash of the repository proves no call writes a file, and five path escapes plus a symlink escape are rejected.
- **Registered with Kiro** in `.kiro/settings/mcp.json` as `link-necromancer`. Model IDs come from env (`NECRO_CLASSIFIER_MODEL`, `NECRO_VERIFIER_MODEL`), keys from `.env`, and `check_links` is auto-approved because it cannot write.
- **Used on this repo.** Run live through a stdio MCP client with the real keys: `README.md` has 1 link, ALIVE (7.5 s); `docs/` has 11, all ALIVE (13 s); `.kiro/specs/` has 6, all ALIVE (17 s). This repo's own links are healthy, which is a real result, not a demo.
- **Refactor:** the CLI's provider builder moved into `@necro/core/node`, so the CLI and the MCP server build the same cached providers. The root `tsconfig.json` gained path aliases for the core subpaths, so tests typecheck against core's source and not a stale `dist`.
- **Test finding:** the first MCP test dropped `git` and got replay misses. The recorded archive lookups are keyed by each link's blame date, so the replay harness needs blame for whatever root the tool picks.

## 2026-12-02: a user's live scan flagged a working YouTube link

- **Report:** scanning `github.com/igorbnd/podlikar` on the dashboard showed `https://www.youtube.com/watch?v=bjh2Cmaes9k` as broken, but it plays in a browser.
- **Cause:** from Cloudflare's network, YouTube redirects the Worker to Google's bot check (`google.com/sorry`) with HTTP 429. Rule 0 already did its job, flagging the link and leaving it unchanged, but every surface described it as `UNRESOLVED`, "dead with no successor". The invariant held, but the wording did not.
- **Fix (core, then every surface):** `inconclusiveReason()` turns an inconclusive outcome into plain words, and names a bot check when the redirect lands on `google.com/sorry` or a Cloudflare challenge. It travels as `couldNotCheck` on every JSON link. The Markdown report prints it, and the dashboard shows a neutral "COULD NOT CHECK" card with the reason and a count under the summary. The verdict stays `UNRESOLVED`, because the vocabulary is fixed.
- **Second fix:** 401, 403 and 429 answers are no longer cached. A cached bot wall would replay on every rescan for 24 h. Four such entries were cleared from KV.
- **Rescan:** the YouTube link now reads "Could not check: the site sent our checker to a bot check (www.google.com) instead of the page. The link is probably fine." Nothing was changed. The same scan also caught `igorbond.info/posts/podlikar` as a real zombie: it returns 200 but redirects to a Sedo domain-for-sale page.
- **Residual:** a Worker cannot get past YouTube's wall, because the requests come from Cloudflare IP ranges. The CLI, running from a normal network, sees the page.

## 2026-12-02: CI had been red since 30 Nov, and nobody looked

- Every push since `planning: recovery runbook` failed CI, while the local `typecheck`, `lint` and `test` runs were green. The local loop skipped two CI steps (`format:check` and the CLI smoke test), and no one checked the Actions tab. Four separate causes:
  1. **Prettier:** 56 files had never been formatted. Two of them, the recorded reports and the CLI's golden PR body, are compared byte for byte by tests, so they went into `.prettierignore` instead of being reformatted.
  2. **pnpm 12 `ERR_PNPM_IGNORED_BUILDS`:** adding wrangler and Vite brought esbuild and workerd, whose install scripts pnpm blocks. It wrote placeholder values into `pnpm-workspace.yaml`. Both are now allowed explicitly (MIT and Apache-2.0).
  3. **The smoke test expected the scaffold stub's exit code (3).** The real CLI prints usage and exits 2 with no command, by design. The smoke test now runs `--help` and a real replay scan of the haunted repo on Node 20 and 22.
  4. **PBT finding, randomized in CI:** fast-check shrank a normalization failure to `http://münchen/?%%610`. Decoding `%61` to `a` let the stray `%` before it form a new escape, `%a0`, which changed on the next pass and broke idempotence (requirement 2.4). The fix encodes a stray `%` as `%25` before decoding. A regression test fails without the fix and passes with it. 50,000 fresh runs pass.
- **Lesson:** the session-start hook reports the working tree and spec progress, but not CI. A red pipeline sat unnoticed for two days. Fixed: `scripts/hooks/session-status.sh` now prints the last CI run for the branch at the start of every session.

## 2026-12-02: a spookier graveyard

- Added a night scene in inline SVG and CSS: moon, stars, drifting fog, a hill line with a bare tree, crosses and stones, and flapping bats. There are no image files, no web fonts and no requests. The CSS grew from 6 KB to 12 KB (3.8 KB gzipped).
- Cards became tombstones with a stone texture and a mound of earth. Each verdict has its own shape: the crypt is square, the drifted stone is cracked, the parked plot leans, the soft 404 is hollow, and the living get grass. Headings use an engraved serif from the system font stack. Graves settle in one after another, and risen ghosts hover.
- **Accessibility kept structural:** the scenery is `aria-hidden` and holds nothing focusable, and it is hidden in forced-colors mode. A test parses both stylesheets and fails if any animation is declared outside `prefers-reduced-motion: no-preference`. The text colours still come from the contrast-tested palette.
- Checked with headless Chrome screenshots at 1280 px and 500 px. The narrow view had horizontal overflow from the mounds, fixed with `overflow-x: clip`. Added a `?demo` URL that opens the haunted demo directly, for the video and the Devpost page.

## 2026-12-02: more things flying, and a way home

- Added a flying layer (`Haunts.tsx`, `haunts.css`): three ghosts drifting across the page, a flock of six bats swooping and flapping, three spiders climbing and dropping on their threads, three flickering jack-o'-lanterns on the hill, and a witch who crosses the moon every 40 seconds. Only `transform`, `translate`, `scale` and `opacity` animate, which a test checks frame by frame, so nothing triggers layout. Small screens show fewer items. The CSS is 16 KB (4.7 KB gzipped).
- Each item has a resting place on screen, so reduced motion shows a complete, still scene. The witch then sits as a silhouette in front of the moon. Checked with a headless Chrome screenshot under `--force-prefers-reduced-motion`.
- **Home link:** the title links to `/`, and a labelled site nav adds Home, Haunted demo (`/?demo`) and GitHub. All links are 44 px targets.

## 2026-12-02: a How it works page

- Added `/about`, linked from the header on every screen and from the home page. In plain language and in order, it covers why the tool exists, all seven verdicts (marking which change a file), the six pipeline steps, the two promises, where to run it (website, CLI, MCP), a six-question FAQ and the services it is built from.
- Every claim was checked against the code before shipping, and three were corrected: the dirty-file guard is about uncommitted changes, not unsaved ones; link dates come from git only in the CLI; and without keys the tool still offers archived copies but never swaps in a new page. Tests pin these sentences, the heading outline, the section order and the absence of `npx`.
- The Worker already serves the app shell for any path, so the page needed no server route. Live check: `/about` and `/about/` return 200.

## 2026-12-03: "Connection error." on a live scan of this repo

- **Cause:** the free plan's 50 external subrequests per invocation. The plan step used 51 (tree plus 50 file reads) and the first batch ran in the same invocation, so the first batch's model check failed. The OpenAI SDK hides "Too many subrequests" behind "Connection error.".
- **Reproduction:** `wrangler dev` passed, because it does not enforce the limit. `wrangler tail` showed nothing useful. The fix came from counting fetches per step. `run.test.ts` models the budget (steps share an invocation, a sleep starts a fresh one). Against the old step order it fails with the same "Connection error.".
- **Fix:** sleep before every batch, free plan reads at most 40 files, and failure messages carry the cause chain. Spec requirement 2.3 and the Deviations section were updated.
