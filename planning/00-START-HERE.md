# Start here: recovery runbook for Kiro IDE

> **To the human:**
> - **Move fully to Kiro IDE.** Close any open Kiro Web sessions for this repo and don't start new ones. Two agents committing to the same repo will conflict.
> - Open the local clone in Kiro IDE: `/Users/igorbond/devpost/2026/kiroween/link-necromancer`.
> - **Permission mode: "Approve for me"** (accept file changes). In Kiro's permission settings, add deny rules for:
>   - `git push --force`, `git push -f`
>   - `git reset --hard`
>   - `git filter-repo`
>   - `rm -rf` outside the workspace
> - **Credentials:** create `.env` in the repo root with `NEBIUS_API_KEY`, `TAVILY_API_KEY` and `GITHUB_TOKEN` (fine-grained, contents + pull requests on a demo repo). `.env` is git-ignored. Never paste keys into chat.
> - **Start:** open a chat with the **Default** agent and send:
>   *"Read #File planning/00-START-HERE.md and execute it."*
> - **Running spec tasks (§5):** when Kiro tells you a spec is ready, open that spec's `tasks.md` and click **Run all tasks**. Deferred tasks will have been moved out of the checklist, so they won't run.
> - **Hooks check (2 minutes, once):** open the **Agent Hooks** panel. If the six hooks from `.kiro/hooks/` are not listed, tell Kiro: *"The hooks don't show in the IDE; do §3 step 4."*
> - Kiro stops only for the items in §2 and for these handoffs. **Stay near the IDE while it runs**, since questions now appear in the chat panel rather than a browser tab.
>
> **To Kiro:** this is your operating manual from now until submission. Follow it from top to bottom. **If this is a new session, read `docs/progress.md` first and continue from where it says.**

---

## 1. Situation and mission

**Mission:** ship **Link Necromancer**, the Kiroween 2026 entry in the **Frankenstein** category. It finds dead and zombie links, finds where the content went, proves the replacement with quoted evidence, and proposes the fix.

**Hard deadline:** Fri 4 Dec 2026, 2:00 pm PT (10:00 pm GMT). Be submission-ready by **Fri 4 Dec, 9:00 am PT**.

**Where things stand (30 Nov):**
- Kiro Web wrote five specs (304 tasks), the steering, the hooks and the workspace scaffold.
- Done: core-pipeline tasks 1–2.
- Task 3 (provider cache) is committed on `origin/feat/core-types-config` (commit `946505d`) but **not merged** into `main`.
- `main` is green: typecheck, lint, 76 tests.
- The plan in the specs is far larger than the 4 days left. **This runbook cuts it to a demo-able product.**

**Inputs, drafted with Claude:** this file and `planning/brief.md`. Treat them as input, not as the spec. You own the steering, specs, tasks and code. Improve on this plan where you can, within §2.

---

## 2. Operating rules

### Autonomy
- **Decide, don't ask.** For anything not listed under "Stop and ask", make the call, record it (see Logging) and continue.
- When a spec task is larger than its value for the demo, implement the smallest version that satisfies the acceptance test. Record that in the log.

### Stop and ask the human only when
1. A change would break a **fixed constraint** (below).
2. You need **credentials or an interactive login**, for example `wrangler login`, a git push authentication failure, or a missing key in `.env`.
3. You need to **install system software**. Ask once and give the exact command.
4. You are about to do something **destructive**: force-push, rewrite history, or delete files you didn't create.
5. A dependency's **licence is unclear** or incompatible with MIT distribution.
6. **The Cloudflare free plan is not enough** for the hosted demo even with the smallest caps (CPU time, subrequests, Workflows or KV limits). Explain which limit was hit, with numbers, and what the paid plan would change. The human decides whether to pay. Until then, fall back to replay-only mode (see §5.3).
7. You are **more than half a day behind** the schedule in §6. Apply the cut order first, then report.

### Fixed constraints (change these only with human approval)
- **No fix without grounded evidence.** Both quotes must be found in their source texts, or the candidate is rejected.
- **Byte-exact edits.** A fix changes only the URL bytes.
- The hosted demo runs on the **Cloudflare free plan** by default (`plan: free`).
- The hosted demo has a **replay mode** (the haunted demo repo with recorded provider responses), so it works even when live APIs fail or caps are hit.
- `/.kiro/` is committed and never git-ignored. MIT licence. Public repo.
- No credentials in the repo, in logs or in reports.
- **Never edit `planning/`.** It is a frozen record of the input.

### Logging (this is the evidence for the Kiro write-up)
- **`docs/progress.md`:** keep it short and current. Record the current phase, spec and task, what's done, what's next, any blockers, and the live URLs. Update it after every task group.
- **`docs/kiro-usage-log.md`:** append a dated entry after every phase and every spec. Each entry covers:
  - which Kiro feature you used (steering, spec, hook, MCP, PBT, custom agent, Web vs IDE);
  - what it produced;
  - **decisions and deviations, with the reason**;
  - **PBT findings**: shrunk counterexamples and their fixes;
  - anything surprising.
- **Each spec you change:** end its `design.md` with a **"Deviations"** section (what, why, impact).

### Git
- Work **directly on `main`** in the local clone. No per-task branches or PRs; that was the Kiro Web workflow.
- Commit after every completed task, with the message `<spec>: <task number> <summary>`.
- Push at the end of each task group and after each deploy.
- Don't add AI co-author trailers to commits. Never force-push.

### Saving credits
- Keep chat output brief. Run targeted tests while iterating, and the full suite at the end of each task group.
- Don't re-read large files you've already read in the session, unless they changed.
- Use plain shell commands for things that don't need reasoning: installs, builds, git, deploys.

---

## 3. Phase R0: move to the IDE (Default agent, at most 2 hours)

1. **Bring in task 3.** `git fetch`, then merge `origin/feat/core-types-config` into `main`. It is one commit ahead of the merged PR #4. Run typecheck, lint and tests. If anything is red, fix it before going on. Tick task 3 in `core-pipeline/tasks.md` only if it really is complete.
1a. **Load `.env`.** The human created a git-ignored `.env` holding `NEBIUS_API_KEY`, `TAVILY_API_KEY` and `GITHUB_TOKEN`. The code currently reads `process.env` only, and nothing loads `.env`.
   - Make the CLI and the scripts load it with Node's built-in `--env-file-if-exists=.env`. Don't add a dotenv dependency.
   - Add a committed `.env.example` with the variable names only. `.gitignore` already allows it.
   - For the Worker, use `.dev.vars` locally and `wrangler secret put` for the deployed app. Tell the human the exact commands when you need the secrets.
   - Never print the values.
2. **Create the logs.**
   - `docs/progress.md`.
   - `docs/kiro-usage-log.md`, with a first entry backfilled from `git log` covering 24–30 Nov in Kiro Web:
     - the spec-first start;
     - the branch-and-PR-per-task workflow;
     - the finding that `PostFileSave` hooks don't fire in Web (see `.kiro/hooks/README.md`);
     - why the project moved to the IDE.
3. **Steering.** Add `.kiro/steering/recovery.md` (inclusion: always). Summarize §2 of this file and link it with `#[[file:planning/00-START-HERE.md]]` rather than copying it.
4. **Hooks in the IDE.**
   - Check that the six hooks in `.kiro/hooks/` follow the format Kiro IDE loads. Use Kiro's hook documentation.
   - If the IDE needs a different format, recreate each hook in that format. Keep the logic in `scripts/hooks/`.
   - Add one hook: **"log usage"**, a manual hook that appends a dated entry to `docs/kiro-usage-log.md` from the session's work.
   - Record the format finding in the usage log. It's useful for the write-up.
5. **MCP.** Add `.kiro/settings/mcp.json` with the Tavily MCP server (it reads `TAVILY_API_KEY` from the environment) and the GitHub MCP server. Use them while building, for example to check Wayback CDX and Tavily API behaviour against real responses. Log what they enabled.
6. **Custom agent.** Add `.kiro/agents/evidence-reviewer`, a read-only agent. It reviews a `necro-report.json` or a PR body and flags:
   - weak or ungrounded quotes;
   - anchors that weren't repaired;
   - fixes that should have gone to "needs a human".

   Use it once on the haunted-repo report in §5.1.
7. **Spec cuts.** Apply §4 to the task lists. Add the "Deviations" sections. Commit as `recovery: R0 cut scope to the demo slice`.
8. Update `docs/progress.md`, then stop and tell the human: *"R0 done. Open `.kiro/specs/core-pipeline/tasks.md` and click Run all tasks."*

---

## 4. Scope cut (apply to the specs in R0)

In each `tasks.md`, move deferred tasks into a final section `## Deferred (after the hackathon)` as **plain bullets, not checkboxes**, so "Run all tasks" skips them. Keep their text. Don't delete requirements; mark deferred ones in `requirements.md` with "(deferred)".

### core-pipeline: keep almost all of it, simplify
- **Keep:** 3, 4, 5, 6.1–6.4, 6.7–6.10, 7, 8, 9, 10.1–10.4, 11, 12, 13, 14.1, 14.2, 14.4, 14.5, 15.1, 15.3, 16.1, 16.3.
- **Simplify:**
  - 7.3: a per-host limit plus a global concurrency cap is enough.
  - 9.4: table test over the decision table's rows, not every combination.
- **Defer:**
  - 6.5 HTML and 6.6 code-comment extraction. Drop those planted cases from `expected.json`, and say so in the deviations.
  - 10.5, 14.3 (unless the dashboard needs the diff), 14.6, 15.2, 16.2, 16.4, 17.

### necro-cli
- **Keep:** 1, 2 (`necro scan`, with `--json` and the Markdown report), 3 (`necro fix` writing files locally).
- **Keep if on schedule:** 4 (the GitHub PR writer). It's in the demo script. If cut, `necro fix` prints a ready-to-paste PR body with the evidence table instead.
- **Defer:** 5 (utility commands) and 6 beyond what `pnpm necro …` from the repo needs. No npm publish.

### graveyard-dashboard: the lean live scan
- **Keep the free-plan path the spec already defines** (`plan: free`, small caps). Build the smallest version of it that works:
  - submit a public GitHub repo URL;
  - run a capped scan;
  - render the graveyard (tombstones, resurrected links, an evidence card per fix);
  - download the patch or report.
- **Must have:**
  - the SSRF URL guard (task 3);
  - the caps;
  - a **"Try the haunted demo" button** that loads the recorded haunted-repo report with no API calls;
  - an honest message when a cap is hit ("scanned the first N links; run the CLI for the full repo").
- **Defer:** sharing, extra export formats, the paid-plan configuration, and any polish beyond one memorable resurrection animation plus `prefers-reduced-motion` and keyboard access.
- If the live scan doesn't fit the free plan, apply §2 "Stop and ask" item 6 and ship replay-only meanwhile.

### github-action and mcp-server
- **Defer entirely.** Move all their tasks to Deferred. Mention them as the roadmap in the README and the submission.
- **Exception:** if everything in §6 is done by Thu 3 Dec, 12:00 pm PT, build the MCP server's `check_links` tool only. Connect it to Kiro and use it once on this repo's README. Log it.

### Never cut
- The evidence grounding and the negative-evidence test (12.2, 12.6).
- The byte-exact edit property tests (14.2).
- The haunted-repo acceptance test (16.3).
- Replay mode, and the usage log.

---

## 5. Work order

### 5.1 core-pipeline
Run all remaining tasks. At the end:
- the haunted acceptance test passes in replay mode;
- the full suite is green;
- `scan()` works live with keys and in replay without them.

Run the evidence-reviewer agent on the haunted report. Log the PBT findings. Push.

### 5.2 necro-cli
`pnpm necro scan fixtures/haunted-repo` prints the verdict summary and writes both reports. Then `necro fix`, then the PR writer if kept. Push.

### 5.3 graveyard-dashboard
1. Build the replay demo first, then the live scan.
2. Deploy with wrangler. The human logs in when asked.
3. Put the live URL in `docs/progress.md` and the README.
4. Check the deploy end to end: the haunted demo, plus one live scan of a small public repo.

### 5.4 Final phase: the submission kit (drafts for the human)
Write these into `docs/submission/`:
- `description.md`: the problem, who it's for, how it works, what's different from lychee, notfoundbot and BloomSEO, and the roadmap.
- `kiro-writeup.md`, from the usage log. Cover:
  - Web vs IDE, and why the project moved;
  - specs, and how the cut was handled;
  - steering, hooks, MCP, PBT with real counterexamples, and the custom agent;
  - the provenance line: *"The brief, research and this recovery runbook were drafted with Claude outside Kiro; the specs, steering, hooks and code were produced in Kiro."*
- `video-script.md`: under 3 minutes, following the brief's demo plan. No copyrighted music.
- `blog-draft.md`: must mention "Kiroween 2026".
- `social-post.md`: must start with `#KiroweenHackathon26`.
- `checklist.md`: the Devpost form fields and rule checks. Public repo, licence visible, `/.kiro/` present, working URL, video link, category **Frankenstein**.

---

## 6. Schedule and cut order

| When (PT) | Target |
|---|---|
| Mon 30 Nov, evening | R0 done; core-pipeline tasks 3–6 started |
| Tue 1 Dec | core-pipeline through 9 (exhume, probe, Wayback, autopsy) |
| Wed 2 Dec | core-pipeline 10–16 (LLM, resurrect, verify, adjudicate, deliver, scan, acceptance); `necro scan` working |
| Thu 3 Dec, morning | `necro fix` (+ PR writer); dashboard replay demo |
| Thu 3 Dec, afternoon | Live scan, deploy, end-to-end check. Human records the video in the evening |
| Fri 4 Dec, by 9:00 am | Submission kit final; human submits. Buffer until 2:00 pm |

**Cut in this order when behind:**
1. The PR writer. `necro fix` prints a PR body instead.
2. Model-suggested anchor repair (keep exact and case-insensitive matching).
3. The dashboard live scan. Ship replay-only plus the CLI for live scans.
4. Calibration beyond "no planted DRIFTED case is auto-fixed".
5. The MCP exception in §4.

Check the schedule at the end of each task group. Record the check in `docs/progress.md`.
