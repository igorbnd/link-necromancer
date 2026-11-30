---
inclusion: fileMatch
fileMatchPattern:
  ["packages/core/src/providers/**", "packages/core/src/probe/**", "apps/web/src/worker/**"]
---

# Working on providers and the probe path

## Everything goes through the cache decorator

A provider is constructed, then wrapped. Never call a provider directly from a stage.

```ts
const archive = withCache(new WaybackArchive(http), { prefix: 'wayback', ttl: WEEK });
```

Cache key is a hash of `(provider, method, canonicalized args, date bucket)`. Canonicalize the args
so argument ordering cannot produce two keys for one request. Three modes: `live`, `prefer-cache`,
and `replay`, where a miss throws — `replay` is what makes the test suite offline and the demo
deterministic.

## Probe discipline

- `GET`, not `HEAD`. The brief calls for it, the autopsy needs the body, and a real share of servers
  mishandle `HEAD`.
- Cap the body read and abort the stream past the cap. A 2 GB file must not sink a scan.
- Classify failures into the six distinct categories (`dns`, `tls`, `timeout`,
  `connection-reset`, `too-many-redirects`, `other`). Never collapse them — "the domain is gone" and
  "the server was slow" lead to different verdicts.
- Rate-limit per **registrable domain**, not per hostname, so `docs.example.com` and
  `www.example.com` share one budget.
- Retry 429 and 5xx and network failures three times with exponential backoff and jitter, honouring
  `Retry-After`. Never retry a 4xx other than 429.
- Send a descriptive `User-Agent` with a contact URL. We are a polite single-URL fetcher, not a
  crawler, and we never follow links to other pages on the target site.

## Runtime neutrality — core runs on Node *and* Cloudflare Workers

The CLI, Action and MCP server run on Node. The dashboard runs on Workers. There is one pipeline,
so core must suit both (core requirement 12):

- Web-standard APIs only in core: `fetch`, `crypto.subtle`, `TextEncoder`, `URL`.
- **`Uint8Array`, never `Buffer`.** `Buffer` does not exist on Workers. This matters most in the
  patcher, where edits are byte spans.
- No Node built-in imports from the package entry point, even transitively. Node-only and
  Workers-only code lives in named adapter modules under `providers/` that only their host imports.
- The cache holds no storage calls; it talks to a `CacheStore` interface with in-memory, on-disk and
  KV backends.

CI fails the build if core gains a Node built-in import outside the permitted adapters.

## URL guard — `apps/web` only

The dashboard takes a repository URL from a stranger and then fetches the URLs inside it. A
parse-time string check alone is not a defence.

On Workers, `fetch` exposes no connector, so **DNS resolution and pinning the connection to a
validated IP are not available.** The original design required them; Workers cannot do it. What is
required instead:

1. Reject non-`http(s)` schemes, IP-literal hosts, and internal-looking hostnames (`localhost`,
   `*.local`, `*.internal`, bare single-label hosts).
2. `redirect: 'manual'` on every probe, following the chain in our own code and re-running step 1
   against each `Location` first. Never delegate redirect following to `fetch`.
3. Enforce the redirect cap, the per-response byte cap and the per-scan total byte cap.
4. Rate-limit per IP. On Workers this is a security control, not just a cost control, because a
   Worker's requests come from Cloudflare's network and some origins trust those ranges.

Two risks stay unmitigated and are documented in the README rather than implied to be handled: a
hostname resolving to a private address, and origins that allowlist Cloudflare IPs. Do not quietly
claim either is covered. What makes the residual risk acceptable is that Workers reject IP literals
outright and have no cloud metadata service to reach — see
`.kiro/specs/graveyard-dashboard/design.md`.

## Degraded mode

Missing credentials narrow capability; they never fail a run.

- No `NEBIUS_API_KEY`: autopsy stops at archive similarity, verification is similarity-only with
  its score capped below the confidence threshold so it cannot auto-fix, and the result is routed to
  "needs a human".
- No `TAVILY_API_KEY`: candidates come from the final redirect target and the archive snapshot only.

Both cases must be stated in the report. A silent degradation is worse than a missing feature,
because the output looks authoritative.
