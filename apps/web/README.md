# Graveyard dashboard

Paste a public GitHub repository, watch its dead links turn into tombstones, and read the proof
behind every fix. One Cloudflare Worker serves the SPA (Static Assets), the API (Hono) and the scan
Workflow. The scan itself is the same `core.scan()` the CLI runs.

## Try it with no account

```bash
pnpm --filter @necro/web dev        # vite build, then wrangler dev on http://localhost:8787
```

`wrangler dev` runs the Worker, the Workflow and KV locally. No Cloudflare account is needed.
The **Try the haunted demo** button loads a recorded report bundled into the page, so it makes no
API calls at all and works offline.

For live scans, copy `.dev.vars.example` to `.dev.vars` and fill in the keys you have. Every key is
optional: without them the scan runs in degraded mode and says so (no `NEBIUS_API_KEY`: no live
replacement is proven with quotes; no `TAVILY_API_KEY`: candidates come only from redirects and the
archive; no `GITHUB_TOKEN`: GitHub's anonymous rate limit applies).

## Plans and caps

One value, `PLAN` in `wrangler.jsonc`, drives every cap.

| Knob                    | `free` | `paid` |
| ----------------------- | ------ | ------ |
| Unique links probed     | 10     | 50     |
| Links per Workflow step | 2      | 10     |
| Markdown files read     | 50     | 200    |
| Bytes fetched per scan  | 32 MB  | 32 MB  |

When a cap is hit the report says so ("Scanned the first 10 unique links. Run the CLI for the whole
repository.") and every verdict already computed stays usable.

## Deploying

Secrets are never written to `wrangler.jsonc`.

```bash
pnpm exec wrangler login
pnpm exec wrangler kv namespace create SCAN_KV      # paste the id into wrangler.jsonc
pnpm exec wrangler secret put GITHUB_TOKEN          # fine-grained, public repositories, read-only
pnpm exec wrangler secret put NEBIUS_API_KEY
pnpm exec wrangler secret put TAVILY_API_KEY
pnpm --filter @necro/web deploy
```

Set `CLASSIFIER_MODEL` and `VERIFIER_MODEL` under `vars` to model IDs from your provider. They are
validated against `GET /v1/models` on first use.

## What the dashboard can and cannot do

- It reads public repositories with a read-only token. There is no code path that writes to a
  repository: `GithubFileSystem` has no `write` method, and the app never constructs a PR writer.
  Pull requests are opened only by the CLI.
- It keeps scan results and file snapshots for 24 hours so a reload resumes, then deletes them. API
  responses never contain file contents or credentials.

## SSRF on Workers: what is and is not covered

A visitor's repository can contain any URL, and our Worker fetches it. The guard
(`src/worker/guard.ts`) is the only hard security boundary in the app.

**Covered**

- Only `http` and `https`, on the default ports. No credentials in the URL.
- No IP literals in any spelling (`2130706433`, `0x7f.0.0.1`, `[::1]`, `[::ffff:127.0.0.1]`).
- No internal-looking names: `localhost`, `*.local`, `*.internal`, `*.corp`, and bare single-label
  hosts.
- Redirects are followed by our own code with `redirect: 'manual'`, and every `Location` goes
  through the same checks before it is requested. `fetch` is never allowed to follow one.
- Per-response and per-scan byte caps, and per-IP rate limiting.

**Not covered. These are stated limits, not oversights.**

1. **A public hostname that resolves to a private address.** Workers `fetch` exposes no connector,
   so we cannot see the address a name resolved to, and cannot pin the connection to a validated
   one. `guard.test.ts` asserts that such a host is allowed, so this stays visible.
2. **Origins that trust Cloudflare's IP ranges.** Our requests come from Cloudflare's network, so an
   origin that allowlists those ranges will accept them. This is why the rate limit is a security
   control here and not only a cost control.

What keeps the residual risk acceptable: Workers refuse to fetch IP literals at the platform level,
and there is no cloud metadata service to reach from a Worker. If this is judged unacceptable, the
design's fallback is a Node runtime (AWS Lambda) where connections can be pinned to a resolved
address.
