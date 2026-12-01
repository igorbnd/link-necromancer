# Raising dead links, with proof: building Link Necromancer for Kiroween 2026

Every docs repo has a graveyard. A README links to a wiki that shut down in 2020, a tutorial on a
blog that was sold, an API reference that moved twice. Link checkers will tell you a URL is a 404.
They won't tell you where the page went, and they can't see the worst cases: links that still
return `200 OK` but now land on a parked domain, a "page not found" page served as a success, or a
completely different article.

For Kiroween 2026 I built **Link Necromancer** in the Frankenstein category. It stitches together a
link checker, git history, the Wayback Machine, Tavily search, open-weight models on Nebius Token
Factory and the GitHub API. It finds dead and zombie links, finds where the content went, proves the
replacement is the same content, and opens one pull request with the evidence.

Try it: https://link-necromancer.bondarenko-12.workers.dev (press "Try the haunted demo").

## Proof, not suggestions

The easy version of this tool asks a model "what's the new URL?" and trusts the answer. I didn't
want that. Every replacement has to carry two quotes, one from the old page as the Wayback Machine
saw it when the link was added, and one from the new page. The quotes are checked against the real
text of both pages before the fix exists. A model that invents a quote doesn't get a lower score.
Its candidate is rejected. The verifier prompt is adversarial on purpose: the model's job is to find
a reason to say no.

The second rule is about the file. A fix rewrites the URL's bytes and nothing else. Edits are byte
spans with a guard on the expected bytes, so CRLF files, BOMs and emoji earlier in the line all
survive. Property tests check that applying changes only URL bytes, that inverting restores the
file, and that applying twice equals applying once. Fast-check found a real bug in the third:
replacing `a` with `ah` twice gave `ahh`.

## Specs first, in Kiro

I started in Kiro with five specs and no code, and wrote steering files holding the two rules. I
added hooks that run the property tests before an agent turn can end. The plan was far too big for
the time left, so a recovery pass cut it to a demo slice. Deferred tasks moved out of the checklist,
and every design doc got a "Deviations" section, so the specs stayed true to what was built.

The best moment was the deploy. The replay test suite passed on recorded data. The first live scans
on Cloudflare's free plan then found six bugs no fixture could have planted. One mattered more than
the rest. npm answers a Cloudflare Worker with a 403, and under the original rules that 403 would
have rewritten a perfectly good npm link with an archive copy. That breaks the product's own promise.
The fix went into the spec first: an answer that means "bot wall" or "rate limited" is flagged for a
human, never rewritten. A false fix costs more than a missed one.

## What's next

A GitHub Action, more MCP tools (the server ships `check_links` today, so an agent can check links while it edits), and Ward, which saves
every new link to the Wayback Machine so a snapshot always exists. After that: links rot, and facts
rot too. Version numbers and pricing claims in docs drift the same way links do, and the same
quote-grounded evidence works for them.

Code (MIT): https://github.com/igorbnd/link-necromancer
