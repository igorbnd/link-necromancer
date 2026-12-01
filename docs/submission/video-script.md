# Video script (target 2:45, hard limit 3:00)

No copyrighted music. Use silence, or a track you made or one with a clear free licence (for
example, from the YouTube Audio Library, marked "no attribution required"). Record at 1080p, with
terminal font at 18 pt or larger.

**Before recording**

- Run `bash fixtures/haunted-repo/build.sh` once.
- Have the dashboard open on the "Try the haunted demo" result.
- Have a PR open on a scratch repository. To make one, follow the "Manual live check" in the
  necro-cli notes: `pnpm necro fix /tmp/necro-scratch --pr`.
- Have Kiro IDE open on `.kiro/specs/core-pipeline/requirements.md`.

---

**0:00 to 0:20. The problem**

_Screen:_ a docs repo in the editor, links highlighted. Then a terminal with a classic link checker
printing `404` against two links and `200 OK` against the rest.

_Voice:_ "Docs rot. A link checker tells you this one is a 404. It doesn't tell you where the page
went. And it says this one is fine, 200 OK, when the domain is actually parked and for sale."

**0:20 to 0:55. `necro scan` on the haunted repo**

_Screen:_ `pnpm necro:demo`. The verdict table appears: RESURRECTED 2, ARCHIVED 4, DRIFTED 1,
UNRESOLVED 2, ALIVE 1. Scroll to the two zombies.

_Voice:_ "This is a seeded repo with ten planted cases. Necromancer finds the hard 404s and the dead
host, but look at these two. Both return 200. One is a parked domain, one is a 'page not found'
page served as a success. Cause and verdict travel separately: this one was _parked_, and the fix is
its 2021 snapshot."

**0:55 to 1:35. The graveyard and the proof**

_Screen:_ the dashboard, "Try the haunted demo". Tombstones fill the grid. A ghost rises on the
API-reference card. Open "Show the evidence".

_Voice:_ "Same results in the graveyard. Resurrected links rise. Every fix opens on its proof: a
quote from the old page, from the Wayback snapshot dated September 2021, and a quote from the new
page. The model was told to look for a reason to reject, and its quotes are checked against both
pages. If it makes one up, the candidate is thrown out, whatever score it gave."

_Screen:_ the config card. "#legacy-options → #deprecated-options".

_Voice:_ "The section was renamed, so the anchor is repaired against the new page's real headings."

_Screen:_ the DRIFTED card, marked NEEDS A HUMAN.

_Voice:_ "And when it isn't sure, a human decides. A same-topic page scored 0.41, so it is a
suggestion, not a fix."

**1:35 to 1:55. The pull request**

_Screen:_ the PR on GitHub. The fix table, one collapsed evidence block opened, then the Files tab
showing only URLs changed.

_Voice:_ "`necro fix --pr` opens one pull request. Every fix has its evidence. The diff changes only
the URL bytes: line endings, encoding and link text stay byte-for-byte identical."

**1:55 to 2:35. Built with Kiro**

_Screen:_ `.kiro/specs/` (five specs), then the requirements with the verdict precedence, then a
property test file, then the usage log entry with the `a → ah` counterexample.

_Voice:_ "It started as five specs in Kiro, before any code. Steering holds the two rules: no fix
without grounded evidence, byte-exact edits. Hooks run the property tests before a turn can end.
Fast-check found a real bug: replacing 'a' with 'ah' twice gave 'ahh'. It shrank to that one
character, and it is now a regression test. And when the live deploy showed npm's bot wall about to
get a working link rewritten, the fix went into the spec first, as a new rule."

**2:35 to 2:50. Close**

_Screen:_ the dashboard URL and the repo URL, then the line "Links rot. Facts rot too."

_Voice:_ "Link Necromancer. Try it at the URL below with nothing to install. Links rot. Facts rot
too, and that's next."
