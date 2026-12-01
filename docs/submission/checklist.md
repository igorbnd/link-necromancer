# Submission checklist

Deadline: **Fri 4 Dec 2026, 2:00 pm PT (10:00 pm GMT)**. Target: submitted by 9:00 am PT.

## Devpost form

| Field             | Value                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project name      | Link Necromancer                                                                                                                                             |
| Tagline           | Finds dead and zombie links, finds where they went, and proves the replacement.                                                                              |
| Category          | **Frankenstein**                                                                                                                                             |
| About the project | `docs/submission/description.md`                                                                                                                             |
| How Kiro was used | `docs/submission/kiro-writeup.md`                                                                                                                            |
| Built with        | TypeScript, Kiro, Cloudflare Workers, Cloudflare Workflows, Hono, React, Vite, Vitest, fast-check, Nebius Token Factory, Tavily, Wayback Machine, GitHub API |
| Try it out        | https://link-necromancer.bondarenko-12.workers.dev (haunted demo directly: https://link-necromancer.bondarenko-12.workers.dev/?demo)                         |
| Repository        | https://github.com/igorbnd/link-necromancer                                                                                                                  |
| Video             | _(YouTube or Vimeo link, public or unlisted, under 3 minutes)_                                                                                               |
| Blog post         | _(link once published from `blog-draft.md`; must mention "Kiroween 2026")_                                                                                   |
| Social post       | _(link once posted from `social-post.md`; must start with `#KiroweenHackathon26`)_                                                                           |

## Rule checks

- [ ] Repository is **public**. Check it logged out in a private browser window.
- [x] Licence visible: `LICENSE` (MIT) at the repo root, and GitHub shows it in the sidebar.
- [x] `/.kiro/` committed and not git-ignored. It holds specs, steering, hooks, settings and agents.
      Verify with `git check-ignore .kiro` (prints nothing).
- [x] Working URL with no login: the dashboard and its "Try the haunted demo" button.
- [ ] Video is under 3:00, has no copyrighted music, and its link plays logged out.
- [ ] Blog post mentions "Kiroween 2026".
- [ ] Social post starts with `#KiroweenHackathon26`.
- [x] No credentials in the repository: `pnpm check:secrets`. Keys live in `.env` (git-ignored) and in
      `wrangler secret`.
- [x] Provenance stated in the Kiro write-up: the brief, research and recovery runbook were drafted
      with Claude outside Kiro, and the specs, steering, hooks and code were produced in Kiro.

## Before submitting

- [ ] Task 9.5 on the live URL: keyboard-only pass, and one pass with "reduce motion" on.
- [ ] Optional: a live scan of a small public repo with a really dead link, to film a live
      resurrection. The haunted demo already shows one, from recorded data.
- [ ] `pnpm typecheck && pnpm lint && pnpm test` green on `main`, and the last commit pushed.
- [ ] Open the dashboard once more just before submitting. If a live scan fails, the demo button
      still works with no API calls.
