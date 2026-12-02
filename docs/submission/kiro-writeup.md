# How Kiro was used

_Draft for the Devpost "How we built it with Kiro" field. Source: [`docs/kiro-usage-log.md`](../kiro-usage-log.md)._

> The brief, research and this recovery runbook were drafted with Claude outside Kiro; the specs,
> steering, hooks and code were produced in Kiro.

## Kiro Web first, then the IDE

The project started in **Kiro Web** on 24 November with the specs and no code. Five specs (core
pipeline, CLI, dashboard, GitHub Action, MCP server) came to 304 tasks. Steering files and six hooks
followed the same day. Work ran one branch and one PR per task.

By 30 November three problems had appeared:

- The plan was far larger than the days left.
- The per-task PR flow cost a review round trip on every step.
- Three of the six hooks were save hooks, and `PostFileSave` hooks do not fire in Kiro Web. Web runs
  Prompt Submit, Agent Stop, Session Start and the tool hooks only, so half the hook set was inert.

Save hooks, MCP servers, custom agents and "Run all tasks" need the IDE, so the project moved to
**Kiro IDE** and dropped Web entirely. Two agents committing to one repository would have
conflicted. The six hook files already used the IDE schema, so no conversion was needed.

## Specs, and how the cut was handled

The specs are the source of truth, and they changed as the build taught us things:

- **The cut.** A recovery pass moved deferred tasks into a `## Deferred` section as plain bullets,
  so "Run all tasks" would skip them. It marked deferred requirements, and gave every `design.md` a
  "Deviations" section. The GitHub Action and the MCP server became the roadmap.
- **Contradictions found by building.** The verdict precedence as written would have sent every
  drifted link to `ARCHIVED`. Drift is only detectable when a snapshot exists, so `DRIFTED` would
  have been unreachable. We fixed the requirement, not just the code.
- **Rules added by live traffic.** After deployment, real repositories showed that a 403 from npm's
  bot protection, or a failure caused by our own subrequest limit, was about to rewrite a working
  link. Rule 0 now says these are flagged for a human and never rewritten. It is in the requirements,
  the design and a property test.

**"Run all tasks"** executed the CLI spec end to end, one commit per task. That run also found real
bugs:

- credential leaks through four error paths, confirmed by switching redaction off;
- a renderer reading a field that did not exist;
- a replay cache that expired its own fixtures.

The same button on the dashboard spec produced nothing in the repository, so that spec was done in
an agent session instead. We logged that rather than hiding it.

## Steering

Eight steering files. Four of them shaped the code the most:

- **`product.md`** holds the two invariants (no fix without grounded evidence, byte-exact edits) and
  the verdict vocabulary. The invariants are stated as "a change that breaks either one is wrong,
  regardless of how it reads".
- **`structure.md`** holds the layering rules: no pipeline logic outside core, all I/O through
  injected providers, and PR creation only in the CLI. These are why the dashboard runs the same
  `scan()` on Cloudflare Workers with no clone, and has no code path that can write to a repository.
- **`testing.md`** sets the rules: no test touches the network, and a shrunk counterexample becomes a
  regression test before the fix.
- **`providers.md`** holds the SSRF rules for Workers, including the two risks that cannot be
  mitigated and must be documented rather than implied away.

## Hooks

- **Session start** prints the branch, the working-tree state, which credentials are present (never
  their values) and spec progress.
- **Property-test gate.** When a turn touched core or fixtures, it runs the property suite before
  the turn can end.
- **Secret-leak guard.** It runs on writes. It crashed on macOS's bash 3.2 because it was written in
  Web on Linux, which is a lesson in itself.
- **"Log usage"** is a manual steering file (`/log-usage`), because the IDE cannot create manual
  hooks.

## Property-based testing: real counterexamples

The specs named six properties, and each lives in a `*.prop.test.ts` file. The shrunk
counterexamples:

- **Idempotent edits.** With file `"a"` and edit `a → ah`, applying twice gave `ahh`, and undoing
  `ah → a` was misread as already applied because the replacement starts with the original. Fix:
  check "every replacement already sits at its shifted position" first, and make undo a separate
  mode.
- **Inversion.** With file `"hh"` and edits `[0,1) h → ""` and `[1,2) h → p`, undoing a deletion
  needs a zero-length span, which the validator rejected.
- **No links in code.** The generator put an indented URL after a list item, and CommonMark treats
  that as a list continuation, not code. Here the extractor was right and the generator was wrong.
- Table tests caught two more. `[::ffff:127.0.0.1]` is rewritten by the URL parser to hex, which
  slipped past the private-IP filter. And `../x` was accepted as a GitHub owner.

Each counterexample became a named unit test. The adjudicator's properties (total, one action per
verdict, `ALIVE` never edits, `RESURRECTED` only with grounded evidence, inconclusive probes never
rewritten) run 2,000 cases each.

## MCP, used and built

`.kiro/settings/mcp.json` configures the **Tavily** and **GitHub** MCP servers. They let the agent
check real API behaviour, Tavily's extract response and the Wayback CDX shape, against the docs
while building the providers.

The project also **ships** an MCP server, registered in the same file. `necro-mcp` has one
read-only tool, `check_links`, which returns each fix with its quotes or flags it for a human. Its
description tells the agent plainly that it never writes files. Run on this repository's own
`README.md`, `docs/` and specs, it found 18 links, all alive.

## A custom agent

`.kiro/agents/evidence-reviewer` is a read-only agent: it can read files, and write and shell are
denied. It reviews a report or a PR body and flags weak or ungrounded quotes, anchors that were not
repaired, and fixes that should have gone to "needs a human". On the haunted-repo report it
confirmed every quote against the recorded page text. It also raised that archive fixes carry an
excerpt rather than a quote pair (true, and now stated in the report), and it caught a stale note in
the fixtures.

## What we would tell another team

Recording the provider fixtures before the stages existed meant the haunted-repo acceptance test
passed on its first run. The live deploy then found six bugs that no fixture could have planted:

- platform limits (subrequests and CPU counted per invocation);
- a 4 MB page hanging a stream cancel;
- bot walls;
- transient failures cached for a day.

One of them was a working link about to be rewritten, which would have broken the product's own
first rule. Replay proves the logic. Only live traffic tests your assumptions about the world. Plan
for both.

Two more lessons came late:

- **A user's scan beat our test suite.** A scan of a real repository flagged a working YouTube link.
  YouTube had sent the Worker to Google's bot check. The rule we had added kept the link from being
  rewritten, but the report still called it dead. Every surface now says "could not check", with
  the reason.
- **Watch CI, not just local runs.** CI was red for two days while every local run was green. Two of
  its steps (formatting and the CLI smoke test) were not in the local loop. Its randomized seeds
  also caught a property failure the local runs had missed: `http://münchen/?%%610` normalized
  differently on a second pass. The session-start hook now prints the last CI result, so a red
  pipeline is the first thing a new session sees.
