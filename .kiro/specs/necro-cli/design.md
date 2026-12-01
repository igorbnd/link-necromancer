# necro CLI — design

## Overview

A thin, mostly-declarative shell over `scan()` from `packages/core`, plus one substantial piece of
its own: the GitHub PR writer. The CLI's job is argument parsing, provider construction, progress
rendering, report writing and exit-code selection. Any logic that is not about those five things
belongs in core.

## Architecture

```
argv ──▶ commander ──▶ resolveConfig(flags, file, env)
                              │
                              ▼
                      buildProviders(config)        ──▶ real HttpClient / Wayback / Tavily / Llm
                              │                         wrapped in the core cache decorator
                              ▼
                      core.scan({ root, config, providers, onEvent })
                              │
          ┌───────────────────┼────────────────────┐
          ▼                   ▼                    ▼
    ProgressRenderer    ReportWriter          FixApplier
    (TTY or plain)      (json + md)                │
                                          ┌────────┴────────┐
                                          ▼                 ▼
                                    working tree       PrWriter (Octokit)
                                    or --patch
```

## Package layout

```
apps/cli/src/
  bin.ts                   shebang entry, top-level error handling, exit codes
  commands/
    scan.ts
    fix.ts
    explain.ts
    doctor.ts
  flags.ts                 shared flag definitions and coercions
  providers.ts             buildProviders()
  render/
    progress-tty.ts        ora/log-update based live renderer
    progress-plain.ts      line-oriented fallback
    summary.ts             verdict table + grouped actionable items
    evidence.ts            quote pair formatting
  fix/
    apply.ts               working-tree application, dirty-tree guard
    patch.ts               --patch writer
  github/
    remote.ts              origin parsing, owner/repo/default branch
    pr-writer.ts           branch, tree, commit, ref, PR create-or-update
    pr-body.ts             body template
  exit.ts                  ExitCode enum and mapping
```

## Command structure

`commander` with two primary commands sharing a flag group. `scan` and `fix` differ in exactly one
way at the core level — `scan` never constructs a `FixApplier` — which keeps the "scan cannot write"
guarantee structural rather than conditional.

### Exit code mapping

```ts
export enum ExitCode {
  Ok = 0,
  FailOnMatched = 1,
  ConfigError = 2,
  InternalError = 3,
  Truncated = 4,
}
```

`bin.ts` is the single place that calls `process.exit`. Commands return a result object; `bin.ts`
maps it. This makes exit behaviour unit-testable without spawning a process.

Precedence when several conditions apply: `ConfigError` > `InternalError` > `Truncated` >
`FailOnMatched` > `Ok`. A truncated run that also matched `failOn` exits `4`, because the truncation
is the more important fact — the `failOn` result may be incomplete.

## Progress rendering

The core emits structured events; the CLI chooses a renderer at startup based on
`process.stdout.isTTY` and `--quiet`. Both renderers consume the same event stream, so there is no
branching inside the pipeline.

When `--json -` is used, every byte of human-facing output moves to stderr so the report on stdout
stays machine-parsable. This matters for the Action, which pipes the report.

## GitHub PR writer

Octokit REST only. The sequence avoids any local push, so it works in environments with no write
credentials in the git config (CI, containers, the Action):

1. `GET /repos/{o}/{r}` → default branch; `GET /repos/{o}/{r}/git/ref/heads/{base}` → base SHA.
2. For each changed file, `POST /repos/{o}/{r}/git/blobs` with the post-fix content.
3. `POST /repos/{o}/{r}/git/trees` with `base_tree` = base commit tree and one entry per blob.
4. `POST /repos/{o}/{r}/git/commits` with that tree and the base commit as parent.
5. `POST /repos/{o}/{r}/git/refs` creating `refs/heads/{branch}`, or `PATCH .../git/refs/heads/{branch}` when it already exists.
6. `GET /repos/{o}/{r}/pulls?head={o}:{branch}&state=open` → update body via `PATCH` if found, else `POST /repos/{o}/{r}/pulls`.

One tree, one commit, one PR. Step 6's create-or-update is what delivers the idempotency
requirement; step 6 combined with a closed-PR check delivers the new-branch-on-closed-PR behaviour.

The branch name hashes the edit set, so an unchanged set of fixes reuses the same branch and the
same PR across runs, while a changed set gets a new branch. That is a cheap, stateless way to get
"running fix twice produces no second PR".

### PR body template

```markdown
## 🪦 Link Necromancer — {n} links resurrected

| Verdict | Count |
|---|---|
| RESURRECTED | 4 |
| ARCHIVED | 2 |
| DRIFTED (needs a human) | 1 |

### Applied fixes

| File | Line | Was | Now | Verdict | Cause | Score |
|---|---|---|---|---|---|---|
| docs/setup.md | 42 | `old.example.com/guide` | `docs.example.com/guide` | RESURRECTED | HTTP_ERROR | 0.94 |

<details><summary>Evidence — docs/setup.md:42</summary>

**Then** (archive snapshot, 2019-03-11)
> …quoted text from the archived page…

**Now** (docs.example.com/guide)
> …quoted text from the live page…

Match 0.94 — {model reason}
</details>

### Needs a human
…

---
Generated by Link Necromancer. Classifier `{classifierModel}`, verifier `{verifierModel}`. Run {timestamp}.
```

Every evidence block is collapsed so a PR with twenty fixes stays readable, and the summary table is
always visible. The footer names the models because a reviewer should know what produced the claim.

## Safety design

- **`scan` cannot write.** Enforced by not constructing the applier, not by a flag check.
- **Dirty-tree guard.** `fix` runs `git status --porcelain` and intersects the modified set with the
  files it intends to edit. Only an actual overlap blocks, so unrelated local work does not.
- **Path containment.** Every edit path is resolved and checked to be inside the scanned root before
  any write.
- **Base-branch guard.** `--branch` resolving to the base branch is a config error, not a warning.

## Error handling

| Failure | Behaviour |
|---|---|
| Missing or under-scoped `GITHUB_TOKEN` with `--pr` | Exit 2 naming the required scopes |
| `origin` is not GitHub | Exit 2 naming the non-goal |
| Invalid model ID | Exit 2 with the available IDs, surfaced from core |
| Blob or tree API 422 | Retry once, then exit 3 with the API message |
| Branch ref race (two runs at once) | Re-read the ref and retry the update once |
| Zero fixes above threshold with `--pr` | Exit 0, no branch created, print the needs-a-human list |
| Partial run from cap or budget | Write the partial report, exit 4 |

## Testing strategy

- **Command-level tests** drive each command in-process with a fake provider set and the core cache
  in `replay` mode, asserting rendered output and the returned exit code.
- **Exit-code table test** over the precedence rules.
- **PR writer tests** against a mocked Octokit, asserting the exact call sequence and that only one
  commit and one PR are produced. A second run with the same edit set must produce zero mutating
  calls beyond the body `PATCH`.
- **Golden-file tests** for the PR body and the terminal summary, so a formatting regression is
  visible in review.
- **End-to-end** against `fixtures/haunted-repo`: `scan` output matches a golden snapshot, `fix
  --dry-run` diff touches only URL bytes, `fix` followed by `fix` is a no-op.

## Deviations

Recorded 2026-11-30 (recovery R0, see `planning/00-START-HERE.md` §4).

- **Deferred:** task 5 (`explain`, `doctor`), 6.1 (npx packaging, no npm publish), 6.3 (golden files). Why: demo runs from the repo with `pnpm necro`.
- **Task 4 (PR writer) kept, but first on the cut list.** If cut, `necro fix` prints a ready-to-paste PR body with the evidence table instead.

- **Branch name includes the date (task 4.3), cross-day gap closed in 4.5.** Requirement 4.3 mandates `necro/fix-<YYYY-MM-DD>-<hash>`, so the same edit set computes a new branch each UTC day. 4.5 closes the gap: for auto-named branches only, when no open PR has the computed head, the writer lists open PRs and updates one whose head is `necro/fix-<any date>-<same hash>`, same repo (not a fork) and same base. The PR keeps its original branch name. `--branch` overrides match the exact head only. Limit: the second lookup reads one page (100) of the most recently updated open PRs.
- **`--pr` also writes the working tree (task 4.4).** The design says "no local push", which is about git, not files. `necro fix --pr` applies the fixes locally like a plain `fix` (dirty guard included), so the clone matches the PR. `--dry-run` wins over `--pr` (no write, no PR). The PR is opened before the local write, so a failed PR leaves the tree untouched and a rerun is safe. `--pr` with `--patch` is refused (exit 2). Caveat: blobs are the working-tree bytes after the edit, so with `--allow-dirty` a file's other uncommitted changes would be included in the PR.
- **File modes come from the base tree (4.4).** The writer reads the base commit's tree (`getCommit`, recursive `getTree`) and reuses each file's mode (100644 or 100755). A file missing from that tree, a symlink, or a truncated tree listing is a failure result, not a guess. This adds two read calls to design steps 1-4.
- **Repo-relative paths (4.4).** Edit paths are relative to the scan root; `git rev-parse --show-prefix` is prepended so scanning a subdirectory still targets the right files.
- **Writer failures exit 3.** A GitHub API failure during the sequence is a `PrFailure` (`step`, `kind`, `status`) with exit 3. Config problems found earlier (token, repo, branch) stay exit 2. `kind: 'ref-exists'` (HTTP 422 on ref creation) is the seam for 4.5 and 4.6; 4.10 retries use `status`. The PR body is a placeholder until 4.7.
- **Create-or-update (4.5).** `openPullRequest` order: base ref, find open PR (`pulls.list`), then update or create. Update path reads the PR branch head tree and compares each file's blob SHA with a locally computed `git hash-object` id, so no blob or tree is created to test equality. Mutating calls are only `createBlob`, `createTree`, `createCommit`, `createRef`, `updateRef`, `pulls.create`, `pulls.update`. Same content: no commit, and `pulls.update` only when the body differs (identical body: zero mutating calls). Changed content: a new commit on the current base, then `updateRef` with `force: false`. The new commit's parent is the base, not the old head, so GitHub normally answers 422; auto-named branches (which the tool owns) are then retried with `force: true`. A `--branch` override is never force-updated: `not-fast-forward` failure (exit 3). Only the body is patched, not the title. Caveat for 4.7: a body containing a run timestamp would always differ, so the footer timestamp must be left out of the comparison or the "no mutating call" rerun claim fails. A branch that exists with no open PR is still `ref-exists` (4.6).
- **Taken branch, new suffixed PR (4.6, requirement 4.8).** When `createRef` on the computed (auto-named) branch answers 422 and no open PR uses it, the writer reuses the commit it already built and tries `<branch>-2`, `-3`, ... up to `deliver.maxBranchSuffix` (new core config key, default 20, minimum 2). Each candidate is checked with `getRef` (404 means free); a 422 on `createRef` for a candidate means someone took it meanwhile, so the next number is tried. A `pulls.list` with `state=all` and `head=<owner>:<branch>` classifies the old branch as open, merged, closed or none; it is a guard and a message aid, not a gate: a branch with no PR at all, or a failed lookup, takes the same suffix path. If the lookup shows an open PR (a race), the run fails with `ref-exists` instead of opening a second one. The branch is never moved or force-updated on this path. `isAutoBranchForHash` now accepts a trailing `-<n>`, so the next run finds an open PR on `...-2` and updates it (4.5) instead of opening `...-3`. Cap reached: `suffix-exhausted`, exit 3, message names the config key. **`--branch` override: not suffixed.** The requirement says "computed branch", and the user named that branch, so an existing override with no open PR fails with `ref-exists` (exit 3, message says to delete it or pick another) and nothing is created. Exit 3 rather than 2 because the problem is found at the API call, consistent with the other writer failures.
- **PR body (4.7).** Timestamp vs idempotency: the footer's run timestamp (`report.startedAt`) is on its own `Run timestamp: ` line, and `pr-writer.ts` compares bodies with `bodiesEqual`, which drops that line from both sides. So a rerun whose only difference is the timestamp makes no `pulls.update` (the stored body keeps the older timestamp). Chosen over omitting the timestamp because requirement 4.6 asks for it. Untrusted text is escaped, not code-spanned, because a `|` inside a code span still splits a table cell. `@` gets a zero-width space, so a copied URL with `@` carries that character. Needs-a-human lists every non-ALIVE result that has no applied edit, including sub-threshold RESURRECTED. Results do not store `edit`; the body derives it with core `editFor`. Added `--print-pr-body` (cut-order fallback, local fix only). The 65536-character cap is handled in 4.8 (below).
- **Zero fixes with `--pr` (4.8).** When no edit clears the threshold, `runFix` prints `No fixes clear the confidence threshold; no branch or pull request was created.` plus the needs-a-human section (`renderNeedsHumanSection`, the same function the PR body uses) and returns the scan's exit code, so `--fail-on` still applies. This happens before `runPr`, so there is no `repos.get`, token check, branch, ref or PR call at all (the token is only read from the environment). Tested on the fake client: zero calls of any kind. A missing `GITHUB_TOKEN` still exits 2 before the scan, as before.
- **PR body cap (4.8).** `renderPrBody` drops collapsed evidence blocks from the end until the body is at most `PR_BODY_MAX_CHARS` (65536, GitHub's fixed limit, so a constant rather than config; `maxChars` input lets tests lower it) and adds a note with the omitted count. The summary, applied-fix table, needs-a-human table and footer are always kept, so if those alone exceed the cap the body is still over it. Length is counted in UTF-16 units, which is at or above GitHub's character count.
- **Bug fix in 2.3/2.4 found during 4.7.** `render/evidence.ts` and `render/summary.ts` read `r.edit`, which core results never carry, so live `necro scan` printed no evidence block and no edit URL. Both now use core `editFor`, like `collectEdits` and `pr-body.ts`. Their unit fixtures had faked an `edit` field; they now use `action: 'replace'` with a candidate or snapshot URL. A new command test scans the haunted repo from the replay cache and asserts every fix's new URL and both quotes appear in stdout.
- **Retries and ref race (4.10).** One retry is spec-fixed, so there is no config key. `createBlob`, `createTree` and `createCommit` are repeated once on HTTP 422 only (idempotent object creations); 401, 403, 404, 5xx and a second 422 are final (exit 3). Transient 5xx and secondary rate limits are not retried: Octokit's retry plugin is not installed and a blind retry of a mutating call is not trivially safe. `updateRef` on HTTP 409, or 422 on a forced update (no fast-forward rule applies, so it is a lost race), re-reads the ref with `getRef` and repeats the update once; a failed re-read or a second failure is exit 3. The unforced 422 keeps its 4.5 meaning (diverged, then force for auto-named only). Failure messages now carry the API's own message after the status, run through `sanitizeApiMessage`: the token (new optional `PrWriterInput.token`, passed from `fix.ts`) and GitHub token shapes become `[redacted]`, control characters and whitespace runs collapse, and the text is cut to 200 characters (`MAX_API_MESSAGE_LENGTH`, a display cap, not config). This supersedes the 4.4 note that messages carry no response text.
- **`--verbose` and central redaction (6.2).** `--verbose` had been parsed but printed nothing. It now prints stage timings and cache hit/miss counts to stderr, and on an internal error (exit 3) the stack and the `Error.cause` chain; without it only the message is printed. Redaction moved from individual call sites to one place: `run()` wraps `Io` with `createOutputRedactor(env)` (`redact.ts`), so every byte written to stdout or stderr is redacted, whichever command or error path produced it. It removes the exact values of `NEBIUS_API_KEY`, `TAVILY_API_KEY` and `GITHUB_TOKEN`, their URL- and JSON-escaped forms, and known token shapes. Stderr additionally gets core's `key: value` heuristics; stdout does not, so a `--json -` or `--markdown -` report keeps its structure. The PR body is redacted before it is sent. Why: a per-site approach had already missed leaks. With central redaction disabled, tests found raw values in internal-error messages (scan, fix, and the program-level catch), in failed report-write messages, and in GitHub failure messages from `getRef` and `createBlob`, where only `repos.get` had been sanitised. Those writer messages now all go through `sanitizeApiMessage` (4.10) as well, so the PR writer is safe without relying on `run()`. Impact: output written by code outside `run()` (none today) would not be covered. `credential-leak.test.ts` (60 cases: scan, fix, `--dry-run`, `--patch`, `--print-pr-body`, `--pr` failing at three steps and succeeding, throwing providers and construction, failing writes, each with and without `--verbose` and `--json -`) scans stdout, stderr, report files, the patch and the PR body for sentinel values.
- **Replay reachable from flags, no keys (6.4).** The acceptance test runs the CLI's own provider builder, as a user would, and found that `--cache replay` alone could not reproduce the haunted verdicts. Three gaps: (1) without `NEBIUS_API_KEY` and `TAVILY_API_KEY` the model and search providers were not built, so the run was degraded and could not read their recordings; (2) core's cache applied the probe TTL (24 h) in replay, so every recording older than a day was treated as stale and the run reported all 10 links `UNRESOLVED / NETWORK_ERROR`; (3) no config carried the `llm` block and `cacheDir`. Fixes: in `cacheMode: replay`, `runScan` builds the model and search providers with a stand-in value (`replay-mode-no-key`, not a secret) when a key is absent and recomputes the degraded notice from that, because replay never calls a provider; core's `ProviderCache` ignores TTL in replay (a corrupt entry still fails, and a stale-entry failure now counts as a miss; core design Deviations updated); `fixtures/haunted-repo/necro.demo.json` sets `cacheMode: replay`, `cacheDir: fixtures/cache` and placeholder model IDs (replay skips model validation). `cacheDir` is relative to the working directory, so the demo runs from the repo root: `pnpm necro:demo` builds the repo and runs `necro scan fixtures/haunted-repo/repo --config fixtures/haunted-repo/necro.demo.json`. The scan path is `repo/` (the built git history), not `fixtures/haunted-repo`, which would also pick up the `history/` overlays. Without an `llm` block, replay still reports itself degraded, which is accurate.
