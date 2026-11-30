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
