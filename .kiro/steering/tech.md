---
inclusion: always
---

# Stack and conventions

TypeScript, strict mode, ESM, Node 20+. pnpm workspace. Vitest with fast-check for tests.

## Commands

```bash
pnpm install
pnpm build                   # tsc -b tsconfig.build.json
pnpm typecheck               # build projects, then root tsconfig.json (which covers tests)
pnpm test                    # vitest --run   (never watch mode)
pnpm test:prop               # the *.prop.test.ts files only
pnpm lint
pnpm format
```

Always pass `--run` to Vitest. Watch mode blocks in an agent session and in CI.

## TypeScript config layout

Two configs per concern, because tests must be typechecked but must not land in `dist/`:

- **`tsconfig.build.json`** — root solution file referencing one per package. Each is composite,
  emits, and excludes `*.test.ts`.
- **`tsconfig.json`** — root only; typechecks everything including tests, emits nothing. No package
  has a plain `tsconfig.json`, which is deliberate: it makes this the config
  `typescript-eslint`'s project service resolves to, and that is what lets ESLint lint test files.

A new package needs a `tsconfig.build.json` and an entry in the root solution's `references`. It
does **not** get a `tsconfig.json`; the root `include` globs already cover `packages/*/src/**/*`
and `apps/*/src/**/*`.

Because packages are composite, `tsc --noEmit` inside a package directory fails. Typecheck from the
root instead.

## Toolchain pins — do not casually bump

| Pin | Constraint |
| --- | --- |
| `typescript@6` | `typescript-eslint@8` peers on `typescript <6.1.0`. TS 7 breaks linting entirely. |
| `vitest@4` | Vitest 5 requires Node ≥ 22.12, which breaks the Node 20 support floor. |
| `@types/node@20` | Pins the visible API surface to the floor, so a Node 22-only API fails typecheck. |

`baseUrl` is deprecated in TS 6 and removed in 7, so `paths` entries resolve relative to their own
config file. Don't reintroduce `baseUrl`.

CI runs the tests on Node 20 and 22 and smoke-tests the built CLI on both, so the floor is verified
rather than assumed.

## Credentials

Read from the environment only. Never from a committed config file, never a default value in code,
never printed — including under `--verbose` and in error messages.

| Variable | Used for | Absent means |
|---|---|---|
| `NEBIUS_API_KEY` | LLM classify and verify | heuristics-only degraded mode, stated in the report |
| `TAVILY_API_KEY` | search and extract | degraded discovery: redirect target and archive only |
| `GITHUB_TOKEN` | PR creation, dashboard repo reads | `--pr` exits 2; dashboard cannot scan |

Degraded mode is a first-class path, not an error. A run with no keys must complete and say so.

## Providers

- **LLM:** OpenAI-compatible API at `https://api.tokenfactory.nebius.com/v1/` (Nebius Token
  Factory). Two model slots in config — a fast classifier and a stronger verifier. Validate both
  IDs against `GET /v1/models` on first use and fail with the available IDs listed; never hardcode
  a model ID in source.
- **Search:** Tavily `search` with domain restriction, then `extract`.
- **Archive:** Wayback CDX for snapshot selection, and the `id_` modifier
  (`https://web.archive.org/web/<ts>id_/<url>`) to fetch snapshot content. Always `id_` for content
  comparison — the plain snapshot URL injects the Wayback toolbar into the DOM and skews every
  similarity score.

## Style

- Prefer a pure function with injected dependencies over a class with state. Every pipeline stage
  is a module of pure functions plus one orchestrator.
- Validate external data at the boundary with Zod: config, LLM responses, API payloads. A parsed
  type is trusted inside; an unparsed one is not.
- No thrown errors for expected conditions. A dead link, a missing snapshot and a rejected candidate
  are results, not exceptions. One link can never abort a run.
- Tunable numbers — thresholds, weights, caps, timeouts — live in config with a documented default,
  not as inline constants. They need calibrating against the haunted repo.
