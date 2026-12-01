# Progress

**Phase:** core-pipeline complete (non-deferred tasks). **Next:** necro-cli (spec 2).

## Done

- core-pipeline tasks 1-16 (scaffold, types, cache, URL, haunted repo, exhume, probe, Wayback, autopsy, LLM, resurrect, verify, adjudicate, deliver, scan, calibration, acceptance). 1118 tests green.
- Haunted acceptance, negative-evidence, degraded-mode and calibration tests pass in replay with 0 cache misses.
- Recorded haunted report: `fixtures/reports/haunted/` (JSON and Markdown), for the dashboard demo and the evidence-reviewer agent.
- R0: logs, recovery steering, MCP config, evidence-reviewer agent, log-usage steering, `.env` loading.
- R0 step 7: scope cut applied to all five specs, Deviations added.
- necro-cli 1.1: `apps/cli` skeleton (commander, `program.ts` `run()` returns an exit code, `bin.ts` sole `process.exit` caller, `pnpm necro`).
- necro-cli 1.2: `flags.ts` shared and fix-only flags (incl. `--allow-dirty`), Zod-validated, `flagsToConfigOptions` maps to core config. Not yet registered on commands (tasks 2.1, 3).
- necro-cli 1.3: `exit.ts` pure `resolveExitCode` (ConfigError > InternalError > Truncated > FailOnMatched > Ok), table and property test. Not yet called by commands.
- necro-cli 1.4: `providers.ts` `buildProviders()` builds http, Wayback, Tavily (needs `TAVILY_API_KEY`) and LLM (needs `NEBIUS_API_KEY` and an `llm` block), each through the core cache, honouring `cacheMode` (`--cache`). Missing keys leave the provider out (degraded). Replay skips model validation. Added `@necro/core/node` subpath (file cache store, node fs and git) and exported `PROVIDER_NAMES`. Not yet called by commands.

- necro-cli 2.1: `commands/scan.ts` `runScan()` registered as `necro scan [path]` with the shared flags (path defaults to cwd). Calls `core.scan()` with providers only; no fix applier, no edit set, structurally cannot write (test asserts it). Exit code via `resolveExitCode` (config 2, internal 3, truncated 4, fail-on 1). Rendering and report files are tasks 2.2-2.7 (`onReport` hook).
- necro-cli 2.2: `render/progress.ts` (`ProgressEvent`, `selectProgress`, `progressWriter`), `progress-tty.ts` (one rewritten line, stage and done/total, ESC[2K) and `progress-plain.ts` (one line per event, no ANSI). Quiet gives a no-op. Output goes through an injected writer; `progressWriter` picks stderr when any report target is `-`. Core `scan()` has no event emitter yet, so the event type lives in the CLI. Not yet wired into `runScan` (needs a core `onProgress` hook, to be added with 2.5).
- necro-cli 2.3: `render/summary.ts` `renderSummary(report, { color })` is pure and returns a string. It prints a verdict table (all verdicts, core vocabulary unchanged), then non-ALIVE items grouped by verdict with file:line, old URL, new URL (edit, else best candidate, else snapshot), cause and score. `--no-color` gives no ANSI. Not yet wired into `runScan` (2.5/2.7).

- necro-cli 2.4: `render/evidence.ts` `renderEvidence(report)` is pure and returns a string: for every result with an edit, file:line, old and new URL, the archive snapshot timestamp (`YYYY-MM-DD HH:MM UTC`), and both quotes. A fix with no quote pair (ARCHIVED) says so explicitly. Not yet wired into `runScan` (2.5/2.7).
- necro-cli 2.5: `report-files.ts` resolves `--json`/`--markdown` targets (bare flag = `necro-report.json` / `GRAVEYARD.md`, path as given and relative to cwd with parent dirs created, `-` = stdout), reusing core `toJsonReport`, `serializeReport` and `toMarkdownReport` with a credential redactor. Both on `-` is exit 2; an unwritable path is exit 2 and the other report is still attempted. `runScan` now prints progress, `renderSummary` and `renderEvidence` through injected writers (stdout, or stderr when any report is `-`). Core `scan()` gained an optional `onProgress` (backward compatible; core design Deviations updated; test in `scan-progress.test.ts`).

- necro-cli 2.6: `render/degraded.ts` `renderDegradedNotice(degraded, { color })` is pure; it prints a `DEGRADED MODE` heading plus core's `degraded.reasons` (which name `NEBIUS_API_KEY` heuristics-only and `TAVILY_API_KEY` redirect-and-archive-only). `runScan` prints it before progress through the human writer (stderr when a report is `-`), also under `--quiet`. Only variable names are printed, never values. Tests: unit, no-keys run exits 0, stderr routing, no secret leak.
- necro-cli 3.1: `fix/apply.ts` (`selectEdits`, `applyToTree`) and `necro fix [path]` with shared + fix-only flags. `runFix` reuses `runScan` (so `core.scan()`, summary, evidence, reports), then applies core's `collectEdits`/`applyEdits` (byte-exact, expected-bytes guard). Only RESURRECTED fixes at or above the threshold are applied. Paths are checked lexically and by realpath; escapes (`..`, absolute, symlinks) are `outside-root` results, not throws. `--dry-run`, `--patch`, `--pr` exit 2 until 3.3, 3.4, task 4; `--allow-dirty` is accepted, the guard is 3.2. `onReport` now also receives `{ config, root }`.
- necro-cli 3.2: `fix/dirty-guard.ts` (`checkDirtyTree`, pure `overlapOf`). `runFix` runs it after the scan and before `applyToTree`: dirty files (core `Git.dirtyFiles?`, new optional method; `nodeGit` runs `git status --porcelain -z --untracked-files=all`, paths made relative to the scanned root) intersected with the files to edit. Only an overlap blocks: exit 2 with the overlapping files listed. `--allow-dirty` skips the check. A non-git directory has no guard and stderr says so. Tests use fake git and a real temp repo; no command-level test of the refusal yet (needs a scan that yields edits; covered by 3.5/6.5).
- necro-cli 3.3: `--dry-run` prints a unified diff and writes nothing. No core diff generator exists (core 14.3 deferred), so `fix/diff.ts` (`unifiedDiff`, `renderUnifiedDiff`, `FileChange`) works on before/after bytes of the edit set: line-based, 3 context lines, CRLF kept, `\ No newline at end of file` marker, only edited-URL lines differ. `fix/apply.ts` gained `planTree` (everything except the write, returns `changes` with before/after); `applyToTree` now writes from it, and 3.4 `--patch` can reuse `planTree` + `renderUnifiedDiff`. Dry run skips the dirty guard and never calls `writeFile`; the exit-2 refusal is removed for `--dry-run` only (`--patch`, `--pr` still refused). Tests: `fix/diff.test.ts` (diff shape, CRLF, hunks, tree byte-identical with a throwing writeFile and git guard).
- necro-cli 3.4: `fix/patch.ts` `writePatch()` plans with `planTree`, renders with `renderUnifiedDiff` and writes one patch file (`a/` `b/` paths relative to the scanned root; target relative to cwd, parent dirs created). Tree untouched, no dirty guard (like `--dry-run`). An empty diff writes no file, since `git apply` rejects an empty patch. The `--patch` exit-2 refusal is removed (`--pr` still refused). Tests use a real temp git repo: `git apply --check` passes and a real apply gives the edited bytes; on a tree changed after the patch was made, `git apply` fails and applies nothing (atomic, first file also untouched).
- necro-cli 3.5: `commands/fix.test.ts` drives `run(['fix', ...])` against a copy of the built haunted repo. Providers are core's replay harness (`replayDeps` over `fixtures/cache`) injected through `buildProviders`, because the CLI's own builder needs live credentials to construct the model client; the replay cache does produce real RESURRECTED edits. Tests: (1) run 1 applies edits, commit, run 2 reports `Applied 0 fixes to 0 files.` and changes zero bytes; (2) `--dry-run` with real edits prints a diff and leaves every file byte-identical; (3) dirty edit target gives exit 2 naming the file, writes nothing, and `--allow-dirty` then applies (closes the 3.2 gap). Task 3 complete.
- necro-cli 4.1: `github/remote.ts` `parseGitHubRemote` (pure: https, ssh://, scp-style, with/without `.git`; userinfo never kept) and `resolveRepo` (injected Octokit-like `repos.get` for the default branch). Non-GitHub host, missing origin, bad URL and API failure are exit-2 results (non-GitHub message names the non-goal); no credentials in messages. Added `@octokit/rest` 22.0.1 (MIT) to `apps/cli` only. Not yet wired to `--pr` (4.2+).
- necro-cli 4.2: `github/token.ts` `checkToken` (injected client, result type, exit 2, no throws) and `readToken`/`missingTokenError`. Absent or blank `GITHUB_TOKEN` names the variable and `contents: write` + `pull-requests: write`. Classic tokens: `X-OAuth-Scopes` must include `repo` (or `public_repo` on a public repo). Fine-grained tokens expose no scopes, so it checks `permissions.push` from `repos.get` and returns a caveat that `pull-requests: write` cannot be verified until the PR is opened. 401/403/404 give specific messages; the token is never in any message. Not yet wired to `--pr` (4.4+).
- necro-cli 4.3: `github/branch.ts` (pure, date injected). `resolveBranch` returns `necro/fix-<YYYY-MM-DD>-<10 hex>` or `--branch`; hash is sha256 of the sorted JSON tuples (file, byteStart, byteEnd, expected, replacement), so order-independent. `--branch` must pass git ref-name rules (accepts `refs/heads/` prefix); resolving to the base branch, a bad name or a bad date is an exit-2 result. The date makes the branch change day to day, so 4.7 reuse only holds within one UTC day (see design Deviations). Tests: unit plus fast-check order-independence and change-on-any-field. Not yet wired to `--pr`.
## Next

- Run the evidence-reviewer agent on `fixtures/reports/haunted/necro-report.json` (runbook 5.1).
- necro-cli 2.7 done: `--fail-on <verdict...>` (scan and fix flag group), validated against core `VERDICTS` (unknown value is exit 2), overrides file and `NECRO_FAIL_ON`, default empty set. Tests cover exits 0/1/2/4 and `--json -`.
- necro-cli: open `.kiro/specs/necro-cli/tasks.md`, Run all tasks.

## Blockers

- None.

## Live URLs

- None yet.

## Schedule check

- 30 Nov evening: on schedule.
- 30 Nov night: task 7 done, on schedule.
- 1 Dec early: core-pipeline complete. Plan was through task 9 on 1 Dec and through 16 on 2 Dec, so about a day ahead.
