---
inclusion: always
---
# Recovery runbook (30 Nov to 4 Dec 2026)

Full text: #[[file:planning/00-START-HERE.md]]. Read `docs/progress.md` first in a new session and continue from there.

## Operating rules in short
- Decide, don't ask. Record decisions in `docs/kiro-usage-log.md` and in the spec's "Deviations" section.
- Stop and ask only for: a fixed-constraint break, credentials or interactive login, system software installs, destructive actions, unclear licences, Cloudflare free plan too small, or more than half a day behind schedule.
- Fixed constraints: no fix without grounded evidence; byte-exact edits; Cloudflare free plan by default; replay mode in the hosted demo; `/.kiro/` committed; MIT; no credentials anywhere; never edit `planning/`.
- Git: work on `main`, commit per task as `<spec>: <task number> <summary>`, push after each task group and deploy, no AI co-author trailers, never force-push.
- Keep chat output brief. Use plain shell for installs, builds, git and deploys.
- Deadline: submission-ready Fri 4 Dec 9:00 am PT. Cut order is in section 6 of the runbook.
