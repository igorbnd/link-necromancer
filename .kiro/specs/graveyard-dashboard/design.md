# Graveyard dashboard — design

## Platform decision

**Cloudflare Workers.** Superseding the original Next.js-on-Vercel design. Recorded here because it
changes the architecture and materially changes the SSRF threat model.

### Why Cloudflare

**Workflows fits the actual problem.** A scan is a long multi-step job with flaky third-party calls.
The Vercel design worked around a single function timeout by capping links and writing partial
reports to KV so a dying invocation left something behind. [Cloudflare Workflows](https://developers.cloudflare.com/workflows)
is GA durable execution: each step is independently retryable, state persists, and an instance
resumes from the last successful step after a crash. That deletes the workaround rather than
reimplementing it.

**The limits are adequate on the paid plan.** Per the [Workers limits docs](https://developers.cloudflare.com/workers/platform/limits/)
and the [subrequest changelog](https://developers.cloudflare.com/changelog/post/2026-02-11-subrequests-limit/),
a paid Worker gets 10,000 subrequests per invocation (raisable) and 30 s CPU, configurable to 5
minutes; Workflows can take 5 minutes of CPU per instance. A 50-link scan needs roughly 200–350
subrequests.

**There is no cloud metadata service to attack.** See the SSRF section.

### Free tier viability

**The free plan is viable with lower caps.** An earlier draft of this document claimed Workers Paid
was a hard prerequisite. That was wrong, and the reason it was wrong is worth recording.

Two facts from the [Workflows limits](https://developers.cloudflare.com/workflows/reference/limits/):

| | Workers Free | Workers Paid |
|---|---|---|
| Compute time **per step** | 10 ms | 30 s, up to 5 min |
| Wall clock **per step** | Unlimited | Unlimited |
| External subrequests | 50 | 10,000, up to 10 million |
| Max steps per Workflow | 1,024 | 10,000+ |
| Workflow executions | 100,000/day | Unlimited |

**The 10 ms is CPU, and it is per step.** Cloudflare's docs are explicit that "CPU time is active
processing time: not time spent waiting on network requests, storage calls, or other general I/O",
and wall clock per step is unlimited on both plans. A scan is overwhelmingly I/O. So the budget
that matters is not "10 ms for the whole scan", it is "10 ms of actual computation per step", with
up to 1,024 steps.

**Cache hits barely count.** The free limit is 50 *external* subrequests plus 1,000 to Cloudflare
services. KV reads are the latter. So a scan whose provider cache is warm spends almost none of the
external budget — which is exactly the demo path, since the haunted repo's cache is pre-warmed.

#### The one genuinely unresolved number

The limits table labels its row "Maximum number of subrequests per Workflow **instance**: 50/request",
while the prose below it says free Workers are "limited to 50 external subrequests … per
**invocation**". Those readings differ by three orders of magnitude for our purposes: 50 external
fetches for an entire scan, or 50 per step across up to 1,024 steps.

**Design for the conservative reading** (50 per instance), because it is the one that constrains:
roughly 8–10 cold links per scan at ~5–7 external fetches each. That is enough for the seeded demo
repo, which plants about a dozen links, most of them cache-warm.

This must be settled empirically rather than by more documentation archaeology — see
`graveyard-dashboard` task 1.4, a spike that counts actual external fetches across steps on a free
account.

#### Tiered caps

| Knob | Free | Paid |
|---|---|---|
| Max unique links probed | 10 | 50 |
| Probe batch per step | 2 | 10 |
| Max files read | 50 | 200 |

Set by a single `plan` config value. Upgrading is then a one-line change, taken late and
reversibly, rather than a prerequisite decided before anything is built.

**Development needs no plan at all.** `wrangler dev` runs the same Worker, Workflow and KV
locally. Only deployment touches an account.

#### What stays tight on free

The 10 ms per step is the real constraint, and it is a CPU constraint, so it binds on the two
CPU-heavy pieces: HTML-to-text extraction and the 5-gram shingle Jaccard similarity. Mitigations,
all already config knobs: a small probe batch, an aggressive `mainText` cap, and preferring
Tavily's extracted text over parsing HTML ourselves where both are available. If a step still
exceeds its budget it fails deterministically, and Workflows will retry it forever — so the probe
batch size needs a test at the free-tier setting, not just a default.

### No Next.js

The dashboard is a form, a progress stream and a results grid behind a job. It needs no SSR, no
RSC and no SEO. Running Next.js here would buy nothing and add the riskiest dependency in the
stack: Cloudflare's own [framework guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/index.md)
now steers new Next.js apps away from OpenNext toward `vinext`, which is only weeks old. Betting a
judged demo on either is poor risk management.

Instead: **Vite + React SPA on Workers Static Assets, with a Hono API in the same Worker.** Every
API route in the requirements maps one-to-one onto a Hono route. If SSR is ever wanted, it can be
added later without unpicking this.

### Why not AWS

Lambda plus Step Functions, DynamoDB and CloudFront is a workable equivalent, and its Node runtime
would let the SSRF guard keep IP pinning (see below). It loses on setup cost and on the metadata
service being reachable, which makes SSRF strictly more dangerous. Keep it as the fallback if
Cloudflare's lack of connection pinning proves unacceptable.

---

## Overview

One Worker serves the static SPA, the API and the Workflow. The server runs the same
`core.scan()` the CLI runs, with adapters swapped in: a `FileSystem` backed by the GitHub contents
API, a `Git` backed by the GitHub GraphQL blame API, a KV-backed cache storage backend, and the
fetch-based `HttpClient`. No pipeline logic exists in this app. Core requirement 12 (runtime
neutrality) is what makes this possible, and it exists because of this decision.

## Architecture

```
  Browser                     Cloudflare                          External
  ───────                     ──────────                          ────────
  paste repo URL
      │  POST /api/scan         ┌────────────────────────┐
      ├───────────────────────▶ │ Worker (Hono)          │──▶ GitHub REST: repo, ref → SHA
      │  { jobId }              │  validate, rate limit  │
      │◀──────────────────────  │  cache hit? → return   │
      │                         └───────────┬────────────┘
      │                                     │ create Workflow instance
      │                         ┌───────────▼────────────┐
      │                         │ ScanWorkflow           │
      │                         │  step: list files      │──▶ GitHub REST tree + contents
      │                         │  step: blame           │──▶ GitHub GraphQL blame
      │  GET /api/scan/:id      │  step: probe (batched) │──▶ target sites (guarded)
      ├───────────────────────▶ │  step: autopsy         │──▶ Wayback CDX + id_ snapshots
      │   poll: status + report │  step: resurrect       │──▶ Tavily search + extract
      │◀══════════════════════  │  step: verify          │──▶ Nebius Token Factory
      │                         │  step: adjudicate      │
      │                         │  step: deliver         │
      │                         └───────────┬────────────┘
      │                                     ▼
      │                         ┌────────────────────────┐
      │                         │ KV: report, provider   │
      │                         │     cache, rate limit  │
      ▼                         └────────────────────────┘
  render graveyard, download patch
```

### Progress: polling, not SSE

The Vercel design streamed progress over SSE from the same invocation that ran the scan. With
Workflows the scan runs in a separate instance, so there is no open request to stream from. The
client polls `GET /api/scan/:id`, which returns the Workflow's status plus whatever the report
contains so far.

Polling is also more robust for the demo: a dropped connection costs nothing, and a reload resumes.
Each completed step writes its slice of the report to KV, so progress granularity is per stage —
which is exactly what the UI displays.

## Budget design

Workflows removes the hard timeout, but caps still matter for cost and for honest demo latency.

| Knob | Default | Reason |
|---|---|---|
| Max files read | 200 | One tree call, batched contents |
| Max unique links probed | 50 | ~200–350 subrequests, well inside the paid ceiling |
| Max bytes fetched per scan | 32 MB | Bounds memory and egress |
| Per-link LLM calls | 2 (classify, verify) | Bounds cost and latency |
| Probe batch size per step | 10 | Keeps a single step's CPU inside the default 30 s |

Probing is batched across steps rather than run as one step, so a step retry re-probes ten links
rather than fifty. Completed scans are cached by commit SHA, and the provider cache is shared in
KV, so the seeded haunted repo stays warm and the demo returns in seconds.

## Repository access adapters

### `GithubFileSystem`

- `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` for the file list, filtered by the core
  extension set and the optional subdirectory, truncated to the file cap.
- Contents in batches via `GET /repos/{o}/{r}/contents/{path}?ref={sha}` with the raw media type.
  A `truncated: true` tree response is reported and what was returned is scanned.
- Read-only: no `write` method exists, which makes "the dashboard cannot modify a repo" structural
  rather than a policy.

### `GithubGit`

GraphQL blame, because the Worker has no clone and so no `git blame`:

```graphql
query($owner:String!, $name:String!, $ref:String!, $path:String!) {
  repository(owner:$owner, name:$name) {
    object(expression:$ref) { ... on Commit {
      blame(path:$path) { ranges { startingLine endingLine commit { authoredDate oid } } }
    }}
  }
}
```

Ranges expand into the line-indexed map core's `Git` interface expects. Blame is requested only for
files that produced links. On failure or rate limit it falls back to the earliest commit touching
the file and marks the date approximate, which the UI shows on the evidence card.

The server uses its own read-scoped token, server-side only, because unauthenticated GitHub limits
are too low.

## SSRF defence on Workers

**This is a deliberate, documented weakening of the original guard.** The Vercel design pinned each
connection to a pre-validated IP using a custom undici connector, and re-validated every redirect
hop. On Workers that is not implementable: `fetch` exposes no connector and no way to bind a request
to a resolved address. Pretending otherwise would be the exact failure the original design warned
about, so here is the honest position.

**What makes the residual risk acceptable:**

1. **Workers cannot fetch IP literals at all.** The runtime rejects them, so the entire
   "URL contains `127.0.0.1`" class is closed by the platform, not by our code.
2. **There is no cloud metadata service.** A Worker has no `169.254.169.254` to reach and no VPC to
   pivot into. Egress is to the public internet. This is the single biggest difference from Lambda
   or a VM, and it removes the highest-severity SSRF outcome.

**What we still implement:**

3. Reject non-`http(s)` schemes, IP literals (belt and braces), and internal-looking hostnames:
   `localhost`, `*.local`, `*.internal`, `*.localhost`, and bare single-label hosts.
4. `redirect: 'manual'` on every probe, with the `Location` header re-validated through the same
   checks before the next hop is followed. The redirect chain is followed by our own code, never by
   `fetch`, which is how we keep a public URL from redirecting into something disallowed.
5. Redirect cap, per-response byte cap, and a per-scan total byte cap.
6. Per-IP rate limiting, so the Worker cannot be used as a free scanning proxy or an amplifier.

**What remains genuinely unmitigated, and must be written in the README:**

- A hostname that resolves to a private address is not caught, because we cannot see the resolved
  address. The consequence is limited to reaching a private network that Cloudflare's egress can
  already reach, which is the public internet.
- A Worker's requests originate from Cloudflare's network, so an origin that allowlists Cloudflare
  IP ranges will trust them. This is a Workers-specific exposure with no equivalent on Vercel or
  Lambda, and it is the reason the rate limit is a security control here and not just a cost
  control.

If this residual risk is judged unacceptable, the AWS fallback restores full IP pinning; that is
the trade being made.

## UI structure

```
apps/web/
  src/
    client/                      Vite + React SPA
      App.tsx
      SubmitForm.tsx
      Graveyard.tsx              grid, filters, sort, summary
      Headstone.tsx              one card; variant per verdict
      EvidenceCard.tsx           two quotes, timestamps, score, reason, deciding tier
      ResurrectionAnimation.tsx  reduced-motion aware, replayable
      DegradedNotice.tsx
      PartialNotice.tsx
      ExportBar.tsx              patch, markdown, PR body, JSON
    worker/
      index.ts                   Hono app + static asset serving
      routes/scan.ts             POST /api/scan, GET /api/scan/:id, /patch
      workflow.ts                ScanWorkflow: one step per pipeline stage
      github-fs.ts               GithubFileSystem
      github-git.ts              GithubGit
      guard.ts                   the URL guard above
      kv-cache.ts                KV storage backend for the core cache
      ratelimit.ts
  wrangler.jsonc
```

### Verdict to visual mapping

| Verdict | Visual | Icon | Text badge |
|---|---|---|---|
| `ALIVE` | living ground, collapsed by default | 🌱 | ALIVE |
| `RESURRECTED` | ghost rising from an open grave | 👻 | RESURRECTED |
| `ARCHIVED` | sealed crypt | ⚱️ | ARCHIVED |
| `DRIFTED` | cracked tombstone | 🪦 | DRIFTED |
| `PARKED` | tombstone with a "for sale" sign | 🏚️ | PARKED |
| `SOFT_404` | tombstone, hollow | 🕳️ | SOFT_404 |
| `UNRESOLVED` | plain tombstone | 🪦 | UNRESOLVED |

Icon plus text badge means colour is never the only carrier, satisfying requirement 5.3 without a
separate accessibility pass. The `cause` badge sits beside the `verdict` badge, which is how a judge
sees "200 OK, and parked" — the point the demo turns on.

### Motion

The resurrection animation is CSS-driven and gated on a `useReducedMotion` hook. Under reduced
motion the ghost appears in its final state immediately and the replay control is hidden. The
animation is decorative: no information is conveyed by movement alone.

## Export

`ExportBar` contains no generation logic. The patch comes from `GET /api/scan/:id/patch`, which
calls the core unified-diff emitter over the stored report, so the browser download and the CLI's
`--patch` output come from one implementation. The Markdown report and PR body likewise reuse the
core and CLI renderers.

## Error handling

| Case | Behaviour |
|---|---|
| Private or missing repo | 404 with a specific message; UI suggests the CLI for private repos |
| Rate limited | 429 with `Retry-After`; UI shows the time |
| Tree truncated by GitHub | Scan what was returned, partial notice naming the cause |
| Blame unavailable | Approximate dates, marked on the evidence card |
| Cap hit | Partial report, notice naming the cap, completed verdicts fully usable |
| A Workflow step fails transiently | Workflows retries that step; no client-visible failure |
| A Workflow step fails permanently | Report marks the stage failed, prior stages stay usable |
| No links found | Empty-graveyard state, not an error |
| Client poll interrupted | Reload re-reads the report; no progress lost |

## Testing strategy

- **URL guard suite** first and in depth: scheme rejection, IP-literal rejection, internal-hostname
  rejection, and redirect-hop re-validation including a public URL whose `Location` points
  somewhere disallowed. Each unmitigated case from the SSRF section gets a test asserting the
  documented behaviour, so the residual risk stays visible instead of being forgotten.
- **Adapter tests** for `GithubFileSystem` and `GithubGit` against recorded GitHub API fixtures,
  covering the truncated-tree and blame-failure paths.
- **Workflow tests** with the Workers Vitest pool: step ordering, a forced step failure retrying
  without redoing earlier steps, and cap enforcement producing a correctly-named partial report.
- **Component tests** for each `Headstone` variant and for `EvidenceCard` with and without a
  repaired anchor.
- **Accessibility**: axe checks on both views, a keyboard-only walkthrough, a reduced-motion
  snapshot.
- **End-to-end** against the seeded haunted repo through a replay-mode cache, asserting every
  planted verdict renders with the expected variant and that resurrected cards show two quotes.

## Deviations

Recorded 2026-11-30 (recovery R0, see `planning/00-START-HERE.md` §4).

- **Lean live scan.** Deferred: 2.3 and 2.4 (GraphQL blame; link-added date falls back to the scan date), 4.3 (completed-scan cache), 7.5 (axe and walkthrough tests), 8.2 (permalink), 9.2 (pre-warm, replaced by replay mode). Why: free-plan caps and the 4-day schedule.
- **Added task 5.6:** a "Try the haunted demo" button that loads the recorded report with no API calls. Why: the hosted demo must work when live APIs fail or caps are hit.
- **Export:** 8.1 only needs patch/report download. Sharing, extra formats and paid-plan configuration are out.
- **Built 2026-12-01 (tasks 1 to 8).** One Worker: Hono API (`worker/app.ts`, testable with `app.request()`), the Workflow (`worker/workflow.ts`, thin), and the job logic as plain functions (`worker/scan-job.ts`). A "stage" is a Workflow step over a batch of files that calls the same `core.scan()` the CLI calls, not a core stage API: core has no staged entry point and adding one would split the pipeline. Steps are `plan` (list, read, find links with `exhume`, cut to caps, batch), `scan-N` (one `scan()` per batch of files, result slice stored in KV) and `finalize` (merge). File contents are kept in KV between steps so a retried step never goes back to GitHub; the API never returns them.
- **Free-plan body cap (task 4.9).** Measured in Node, `extractMain` takes about 24 ms on a 512 KB page and about 3 ms on 64 KB; similarity on two 20k-character pages takes about 2 ms. The free plan's 10 ms CPU per step cannot take 24 ms, so the free plan reads at most 64 KB of any page (`CAPS.free.maxBodyBytes`), against 512 KB on paid. Timing assertions are relative (capped vs uncapped) because absolute milliseconds flake under load; the real 10 ms check is the deployed spike (task 1.4).
- **Unified diff moved into core (task 14.3, previously deferred).** The dashboard's patch download needs it, and surfaces must not hold pipeline logic. `apps/cli/src/fix/diff.ts` now re-exports it.
- **`@necro/core/report`.** A small subpath (verdict vocabulary, report types, Markdown renderer) so the SPA bundle is 256 KB (80 KB gzipped) instead of 737 KB from importing the whole pipeline.
- **No blame (tasks 2.3, 2.4 deferred).** Without `git blame`, links carry no added date and the autopsy compares against the oldest archive snapshot (core requirement 3.3).
- **Deviations from the task list.** 4.8: the Workflow retry semantics are the platform's; the tests cover step ordering, caps and partial reports over the step functions, and do not use the Workers Vitest pool. 7.4: controls are labelled and keyboard reachable by construction (native elements, visible focus, 44 px targets, skip link) but the manual keyboard and screen-reader walkthrough is part of 9.5. Task 1.4 (the subrequest spike) and 9.x need a Cloudflare account and are waiting on a login.
- **Found by tests.** `parseRepoInput('../x')` accepted `..` as an owner (path traversal in the GitHub URL); fixed with an explicit `.` and `..` rejection.
- **Deployed 2026-12-01** to <https://link-necromancer.bond777.workers.dev> on the free plan. Model IDs are set as `vars`, keys as `wrangler secret`.
- **Task 1.4 answered empirically.** The free plan's 50 external subrequests are per *invocation*, and consecutive Workflow steps can run in one invocation, so they share the budget: a cold scan failed with "Too many subrequests by single Worker invocation" after about 50 fetches across three steps. A `step.sleep('1 second')` between batches lets the instance hibernate, and each batch then starts in a fresh invocation. With that, a cold 10-link scan completes on the free plan. Free caps stand at 10 links, 2 per step.
- **Free-plan CPU.** "Worker exceeded CPU time limit" on a step that re-parsed an 81-link README. The plan step now stores the extracted links in KV and batch steps pass them to `scan()` through the new `ScanOptions.links`, so Markdown is parsed once per scan, not once per step. `ScanOptions.onlyUrls` gives each step its fixed share of URLs; batches are cut by unique URL (at most 2 on free), not by file.
- **Probes only go through the guard.** The first deploy wrapped every provider's fetch in the SSRF guard, which requires `redirect: 'manual'`; the model SDK, Tavily and Wayback do not set it, so every one failed with "Connection error". The guard now wraps only probes of the pages a repository links to. The providers call fixed, trusted hosts.
- **Hung body reads.** A 4 MB page (`nodejs.org/api/stream.html`) hung a step until its 5 minute timeout: on Workers, cancelling a body that runs through a `TransformStream` waited for the whole upstream body. Fixes in core and the guard: the body read races the request timeout, a truncated body's request is aborted (which closes the connection; an invocation has only six), and the guard counts bytes with a pull-based stream whose cancel goes straight upstream. Also `limits.budgetMs: 120000` per step.
- **Inconclusive failures are never rewritten (core change).** Live scans showed three ways a working link was about to be rewritten: a probe failing for a reason of our own (`network-other`, e.g. the subrequest limit), a guard refusal (`network-blocked`), and bot protection or rate limits (npm answers a Worker with 403, bundlephobia with 429). `isInconclusive()` in `model/verdict.ts` covers `network-other`, `network-blocked`, `http-401`, `http-403` and `http-429`; the adjudicator returns `UNRESOLVED` (flag for a human) for them before any other rule, and `scan()` skips resurrection for them. Property-tested. Requirements and Deviations of core-pipeline updated.
- **Transient failures are not cached (core change).** `CallOptions.shouldStore`; the probe cache refuses `other` and `blocked` results, which had been replayed from the shared KV cache for 24 h. Five poisoned entries from the first runs were deleted from KV by hand.
- **Truncated bodies are not drift evidence (core change).** At the free plan's 64 KB read cap, a long page (MDN) is only its navigation: thin and link-heavy, and dissimilar from the archived whole page, so every MDN link came out `DRIFTED`. With `bodyTruncated`, `thin-content` and `ad-only` are ignored and a non-matching similarity is not a drift verdict; the link stays `OK` with signal `body-truncated`. Parking and soft-404 signals still apply.
- **Task 9.3.** The haunted repo uses reserved hostnames, so it is not a live GitHub repository; per the recovery runbook the hosted demo is the "Try the haunted demo" button, which renders the recorded replay report. The served bundle was checked for the planted cases (both zombies, the repaired anchor, the quotes) and contains no credentials. 9.5 (keyboard and reduced motion on the live page) needs a person at a browser.
- **The plan step shared its budget with the first batch (2026-12-03).** A live scan of `igorbnd/link-necromancer` (52 Markdown files) failed at stage `scan` with "Connection error.". The plan step made 1 tree request plus 50 file reads, which is already past 50, and batch 0 ran in the same invocation because the sleep came only before batches 1 and up. Its first request, the model check `GET /v1/models`, hit "Too many subrequests", which the OpenAI SDK reports as "Connection error.". `wrangler dev` does not enforce the limit, so the scan passed locally. Fixes: a sleep before every batch, including the first; free `maxFiles` lowered from 50 to 40 (requirement 2.3 updated); a failed job records the error's cause chain. The step sequence moved to `run.ts` so `run.test.ts` can run it against a model of the 50-per-invocation budget.
