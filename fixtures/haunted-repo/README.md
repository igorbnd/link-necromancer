# Haunted repo fixture

A fake Markdown docs tree ("Gravel") with planted dead, parked, drifted and healthy links. The
pipeline's acceptance test runs against it. All hostnames are reserved (`example.com`,
`example.org`, `.invalid`), so nothing here points at a real site.

## Building the git history

Blame dates need real history, but a `.git` directory cannot be committed inside the outer repo.
So the outer repo stores the history as plain files and a script replays it:

```sh
fixtures/haunted-repo/build.sh            # creates fixtures/haunted-repo/repo/
fixtures/haunted-repo/build.sh /tmp/x     # or any other directory
```

- `history/steps.txt` lists commits in order: overlay directory, author, backdated author and
  committer date, message.
- `history/NN-name/` holds the files that commit adds or overwrites (full file contents).
- `repo/` is generated, git-ignored and safe to delete. The script recreates it from scratch, with
  global git config and hooks disabled, so the result is deterministic (same dates and authors; commit
  hashes are stable as long as the inputs are).

Tests and tools should call `build.sh` (once per run) and scan `repo/`.

## Planted cases

Each case has a `PLANTED:` HTML comment in the source file next to the link.

| Case | URL | File | Added | Expected |
|---|---|---|---|---|
| Healthy | `https://docs.example.com/guide/getting-started` | `docs/guides/getting-started.md` | 2023-02-20 | `ALIVE` / `OK` |
| 404 with successor | `https://docs.example.com/old/api-reference` | `docs/api/overview.md` | 2021-09-15 | `RESURRECTED` / `HTTP_ERROR` |
| DNS failure, 2019 snapshot | `http://wiki.gravel-legacy.invalid/install-notes` | `docs/migration/legacy-wiki.md` | 2019-03-12 | `ARCHIVED` / `NETWORK_ERROR` |
| Parked domain | `https://parked.example.com/gravel/custom-domains` | `docs/guides/domains.md` | 2021-09-15 | `ARCHIVED` / `PARKED` (also `PARKED` with `archiveFallback: false`) |
| Soft 404 | `https://certs.example.com/guides/tls-renewal` | `docs/guides/domains.md` | 2021-09-15 | `ARCHIVED` / `SOFT_404` |
| Content drift | `https://blog.example.com/posts/ci-pipelines-explained` | `docs/guides/ci.md` | 2020-06-04 | `DRIFTED` / `CONTENT_DRIFT` |
| Unresolved | `https://forum.example.org/gravel-users/welcome-thread` (reference-style) and `https://community.example.org/gravel/call-notes-2020` (autolink) | `docs/guides/community.md` | 2020-06-04 | `UNRESOLVED` / `HTTP_ERROR` |
| Renamed anchor | `https://docs.example.com/config/reference#legacy-options` | `docs/config.md` | 2021-09-15 | `RESURRECTED`, anchor repaired |
| Fenced code block | `https://codeblock.example.com/health-check` | `docs/guides/getting-started.md` | 2023-02-20 | not extracted |

Additional extractable link: `http://wiki.gravel-legacy.invalid/start` in `README.md` (added
2019-03-12, edited nearby 2024-05-10). It shares the dead host with the DNS case and is for
`expected.json` (task 5.2) to classify.

Deferred per the spec Deviations: HTML-attribute and code-comment cases are not present.

`expected.json` (task 5.2) and recorded provider responses (task 5.3) live outside this directory
contents above and are not part of this task.
