# Graveyard dashboard — tasks

Prerequisite: `core-pipeline` tasks 1–15, the `FileSystem` / `Git` provider interfaces being genuinely
injectable, and core requirement 12 (runtime neutrality) holding — core must not import Node
built-ins, or it will not bundle for Workers.

**Platform: Cloudflare Workers** (Workflows + KV + Static Assets), not Next.js on Vercel. See
[`design.md`](./design.md#platform-decision). Runs on the free plan with lower caps;
`wrangler dev` needs no account.

Do task 3 (SSRF) before any task that probes a URL from visitor input. It is the only hard security
boundary in this app and retrofitting it is how it gets built wrong.

- [x] 1. App scaffolding
- [x] 1.1 Create `apps/web` as a Vite + React SPA with a Hono Worker in one project, wired into the pnpm workspace, with `wrangler.jsonc` and Static Assets configured
- [x] 1.2 Declare the Workflow binding and KV namespace in `wrangler.jsonc`, and implement the `plan` config value driving the free and paid cap sets
  - Raise `limits.cpu_ms` and `limits.subrequests` only on the paid path; both are no-ops on free
  - _Requirements: 2.3_
- [x] 1.3 Implement the KV `CacheStore` backend for the core cache decorator, so provider caching is shared across invocations and Workflow steps
  - _Requirements: 2.6_
- [x] 1.4 **Spike, do before task 4:** deploy a trivial Workflow to a free account and count how many external `fetch` calls succeed across steps
  - Settles whether the free limit of 50 external subrequests is per Workflow instance or per step; the docs say both in different places, and the readings differ by three orders of magnitude
  - Record the answer in `design.md` and set the free-tier caps from it
  - _Requirements: 2.3_

- [x] 2. Repository access adapters
- [x] 2.1 Implement `lib/github-fs.ts`: recursive tree listing, extension filter, subdirectory filter, file cap, batched raw contents, no `write` method
  - _Requirements: 2.1, 6.4_
- [x] 2.2 Handle GitHub's `truncated: true` tree response by scanning what was returned and flagging the scan partial
  - _Requirements: 2.4, 7.3_
- [x] 2.5 Adapter tests against recorded GitHub API fixtures, including truncated-tree and blame-failure paths

- [x] 3. URL guard (SSRF)
- [x] 3.1 Implement `worker/guard.ts`: reject non-http(s) schemes, IP literals, and internal-looking hostnames (`localhost`, `*.local`, `*.internal`, bare single-label hosts)
  - _Requirements: 3.3_
- [x] 3.2 Document the two unmitigable residual risks in the README: a hostname resolving to a private address, and origins that trust Cloudflare IP ranges
  - Workers `fetch` exposes no connector, so DNS resolution and IP pinning are not available
  - _Requirements: 3.3b_
- [x] 3.3 Follow redirects in our own code with `redirect: 'manual'`, never delegating to `fetch`
  - _Requirements: 3.3a_
- [x] 3.4 Re-run every check in 3.1 against each `Location` before following it
  - _Requirements: 3.3a_
- [x] 3.5 Enforce the per-scan total byte cap
  - _Requirements: 3.4_
- [x] 3.6 **Test suite:** scheme rejection, IP-literal rejection, internal-hostname rejection, and a public URL whose `Location` points somewhere disallowed. Add a test per documented residual risk asserting the documented behaviour, so it stays visible
  - _Requirements: 3.3, 3.3a, 3.3b_

- [x] 4. Scan API and job lifecycle
- [x] 4.1 Implement `POST /api/scan`: parse `owner/repo` and full URLs, validate public existence, resolve ref to a commit SHA, return a jobId
  - _Requirements: 1.1, 1.2_
- [x] 4.2 Implement `lib/ratelimit.ts`: per-IP per-minute and per-hour ceilings returning 429 with `Retry-After`
  - _Requirements: 3.2, 7.5_
- [x] 4.4 Implement `worker/workflow.ts` as a Workflow with one step per pipeline stage, probing batched at 10 links per step, each step persisting its report slice to KV
  - _Requirements: 2.3, 2.4, 2.5, 2.7_
- [x] 4.5 Implement `GET /api/scan/:id` to return Workflow status plus the report so far, for client polling
  - _Requirements: 2.7_
- [x] 4.6 Exclude credentials and raw file contents from every API payload
  - _Requirements: 3.1, 3.5_
- [x] 4.7 Implement `GET /api/scan/:id/patch` delegating to the core unified-diff emitter
  - _Requirements: 6.1_
- [x] 4.8 **Workflow tests:** step ordering, a forced step failure retrying without redoing earlier steps, and a synthetic repo above every cap returning a partial report naming the cap hit
  - _Requirements: 2.4, 2.5_
- [x] 4.9 **Free-tier CPU test:** a probe step at the free batch size stays inside 10 ms of CPU on the heaviest fixture page, so it cannot fail deterministically and retry forever
  - _Requirements: 2.3a_

- [x] 5. Submit page
- [x] 5.1 Implement `SubmitForm` with URL and shorthand input, optional ref and subdirectory
  - _Requirements: 1.1_
- [x] 5.2 Add three one-click example repositories including the seeded haunted demo repo
  - _Requirements: 1.4_
- [x] 5.3 Display the scan limits before submission
  - _Requirements: 1.5_
- [x] 5.4 Display the data-retention statement
  - _Requirements: 3.6_
- [x] 5.5 Implement the specific error states for private, missing and non-GitHub input, suggesting the CLI for private repos
  - _Requirements: 1.2, 7.1_
- [x] 5.6 **"Try the haunted demo" button** loading the recorded haunted-repo report with no API calls (replay mode; the demo works when live APIs fail or caps are hit)
  - Added by the recovery runbook

- [x] 6. Graveyard view
- [x] 6.1 Implement `Headstone` with one variant per verdict per the design's mapping, each carrying an icon and a text badge plus a cause badge
  - _Requirements: 4.1, 4.3, 5.3_
- [x] 6.2 Implement `Graveyard`: grid, verdict summary with counts, verdict and cause filters, sort by file, verdict and score
  - _Requirements: 4.2_
- [x] 6.3 Collapse `ALIVE` links by default
  - _Requirements: 4.5_
- [x] 6.4 Implement `EvidenceCard`: archived quote with snapshot timestamp and snapshot link, replacement quote with URL, match score, model reason, deciding autopsy tier
  - _Requirements: 4.4_
- [x] 6.5 Mark needs-a-human cards explicitly and present their suggestion as a suggestion, not a fix
  - _Requirements: 4.6_
- [x] 6.6 Implement `DegradedNotice` and `PartialNotice`
  - _Requirements: 4.7, 7.3_
- [x] 6.7 Implement the empty-graveyard state
  - _Requirements: 7.2_
- [x] 6.8 Implement stage-by-stage progress display from polling, where a reload loses no progress
  - _Requirements: 2.7, 7.4_
- [x] 6.9 Implement the failure state naming the stage, with a retry control
  - _Requirements: 7.4_

- [x] 7. Theme, motion and accessibility
- [x] 7.1 Implement `ResurrectionAnimation`: plays once on first reveal, with a visible replay control
  - _Requirements: 5.1_
- [x] 7.2 Gate all motion on `prefers-reduced-motion`, replacing it with an instant state change and hiding the replay control
  - _Requirements: 5.2_
- [x] 7.3 Verify WCAG AA contrast and mobile-width readability
  - _Requirements: 5.4_
- [x] 7.4 Make every control keyboard reachable and screen-reader labelled, including cards and the replay control
  - _Requirements: 5.5_
- [x] 8. Export and sharing
- [x] 8.1 Implement `ExportBar`: patch download, Markdown report copy, PR body copy, JSON download, all server-rendered from core and CLI renderers
  - _Requirements: 6.1, 6.2, 6.3_
- [x] 8.3 Confirm no write-scoped GitHub permission is requested anywhere in the app
  - _Requirements: 6.4_

- [ ] 9. Deploy and acceptance
- [x] 9.1 Deploy to Cloudflare Workers with secrets set via `wrangler secret put`, never in `wrangler.jsonc`
  - _Requirements: 3.1_
- [x] 9.3 **Acceptance:** from the hosted URL with no account, scanning the haunted demo repo shows every planted verdict including both zombies, and every resurrected card shows two quotes and a snapshot timestamp
  - _Requirements: success criteria_
- [x] 9.4 **Acceptance:** a small public repo scan completes inside the budget or returns usable partial results
  - _Requirements: success criteria_
- [ ] 9.5 **Acceptance:** the page is fully usable with reduced motion and with a keyboard only
  - _Requirements: success criteria_

## Deferred (after the hackathon)

Moved out of the checklist by the recovery runbook (`planning/00-START-HERE.md` §4) so "Run all tasks" skips them. Text kept as plain bullets.

- 2.3 Implement `lib/github-git.ts`: GraphQL blame expanded into the core's line-indexed map, requested only for files that produced links
  - _Requirements: 2.2_
- 2.4 Implement the earliest-commit fallback with dates marked approximate
  - _Requirements: 2.2_
- 4.3 Implement the completed-scan cache keyed by `(owner, repo, sha, options)` with a short-circuit return
  - _Requirements: 2.6_
- 7.5 Add axe checks on both pages, a keyboard-only walkthrough test and a reduced-motion snapshot
  - _Requirements: 5.2, 5.5_
- 8.2 Implement the shareable permalink that reloads a completed scan from cache
  - _Requirements: 6.5_
- 9.2 Pre-warm the cache for the seeded haunted demo repo so the demo scan returns in seconds
