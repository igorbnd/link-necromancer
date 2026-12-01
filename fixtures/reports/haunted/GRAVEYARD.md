# Link graveyard

Scanned `fixtures/haunted-repo/repo` at 2026-01-15T12:00:00.000Z. 10 links found, 10 probed.

## Summary

| Verdict | Links | Meaning |
|---|---:|---|
| `ALIVE` | 1 | Reachable and the content still matches. |
| `RESURRECTED` | 2 | Dead or replaced, and a live successor was found and proven. Replaced. |
| `ARCHIVED` | 4 | Dead or an error page, with no proven successor. Replaced with an archived copy. |
| `DRIFTED` | 1 | Reachable, but the content is materially different. Needs a human. |
| `PARKED` | 0 | A parked or for-sale domain. Needs a human. |
| `SOFT_404` | 0 | An error page served with 200 OK. Needs a human. |
| `UNRESOLVED` | 2 | Dead with nothing to replace it, or could not be checked (bot wall, rate limit). Needs a human. |

## Fixes (6)

### `README.md:7`  `http://wiki.gravel-legacy.invalid/start` → `https://web.archive.org/web/20190320083000/http://wiki.gravel-legacy.invalid/start`

`ARCHIVED` · cause `NETWORK_ERROR` · link text “Gravel wiki”

Archived copy from 2019-03-20 08:30 UTC: <https://web.archive.org/web/20190320083000/http://wiki.gravel-legacy.invalid/start>

> “Welcome to the Gravel wiki. This is the community-maintained companion to the official documentation. Start with the install notes if you are setting up Gravel for the first time, then browse the plugin list for extensions written by other…”

No live successor was proven, so the link points at the archived copy of the page as it was.

### `docs/api/overview.md:6`  `https://docs.example.com/old/api-reference` → `https://docs.example.com/api/reference`

`RESURRECTED` · cause `HTTP_ERROR` · link text “API reference”

Confidence 0.96. Same title, same headings plus one added section, and the passage on stability appears in both texts.

> **Old page (archived 2021-09-22 14:05 UTC):** “Every function in this reference is stable across minor versions”
> **New page:** “Every function in this reference is stable across minor versions”

Old copy: <https://web.archive.org/web/20210922140500/https://docs.example.com/old/api-reference>  
New page: <https://docs.example.com/api/reference>

### `docs/config.md:6`  `https://docs.example.com/config/reference#legacy-options` → `https://docs.example.com/configuration/reference#deprecated-options`

`RESURRECTED` · cause `HTTP_ERROR` · link text “legacy options”

Confidence 0.94. Same page under a new path. The section called Legacy options was renamed Deprecated options and its text is unchanged.

> **Old page (archived 2021-09-29 10:15 UTC):** “are keys from older releases that still work but will be removed in the next major version”
> **New page:** “are keys from older releases that still work but will be removed in the next major version”

Old copy: <https://web.archive.org/web/20210929101500/https://docs.example.com/config/reference>  
New page: <https://docs.example.com/configuration/reference>

Anchor repaired: `#legacy-options` → `#deprecated-options`.

### `docs/guides/domains.md:7`  `https://parked.example.com/gravel/custom-domains` → `https://web.archive.org/web/20211002081000/https://parked.example.com/gravel/custom-domains`

`ARCHIVED` · cause `PARKED` · link text “custom domain setup”

Archived copy from 2021-10-02 08:10 UTC: <https://web.archive.org/web/20211002081000/https://parked.example.com/gravel/custom-domains>

> “This walkthrough shows how to serve a Gravel site from your own domain. Create a CNAME record that points your domain at the host that serves your build output, then add the domain to the deploy settings. Wait for DNS to propagate, which…”

No live successor was proven, so the link points at the archived copy of the page as it was.

### `docs/guides/domains.md:11`  `https://certs.example.com/guides/tls-renewal` → `https://web.archive.org/web/20211004170300/https://certs.example.com/guides/tls-renewal`

`ARCHIVED` · cause `SOFT_404` · link text “TLS renewal guide”

Archived copy from 2021-10-04 17:03 UTC: <https://web.archive.org/web/20211004170300/https://certs.example.com/guides/tls-renewal>

> “Certificates issued for your site expire after ninety days, so renewal has to be automatic. Check the expiry date of the installed certificate with your hosting dashboard, then enable the renewal job so that a new certificate is requested…”

No live successor was proven, so the link points at the archived copy of the page as it was.

### `docs/migration/legacy-wiki.md:6`  `http://wiki.gravel-legacy.invalid/install-notes` → `https://web.archive.org/web/20190402101500/http://wiki.gravel-legacy.invalid/install-notes`

`ARCHIVED` · cause `NETWORK_ERROR` · link text “install notes”

Archived copy from 2019-04-02 10:15 UTC: <https://web.archive.org/web/20190402101500/http://wiki.gravel-legacy.invalid/install-notes>

> “These notes describe how to install Gravel from source on Linux and macOS. You need a recent Node runtime and a C compiler for the image plugin. Download the release tarball, unpack it, and run the install script from the unpacked…”

No live successor was proven, so the link points at the archived copy of the page as it was.

## Needs a human (3)

- `docs/guides/ci.md:6` `https://blog.example.com/posts/ci-pipelines-explained`
  - `DRIFTED` · cause `CONTENT_DRIFT` · decided by similarity
  - similarity to the archived page: 0.02
  - Possible successor: <https://blog.example.com/posts/faster-builds-remote-caching> (score 0.41, below threshold). Both posts are about build speed, but the candidate covers remote caching only and omits matrix builds and artifacts.
  - archived copy 2020-06-11 12:30 UTC: <https://web.archive.org/web/20200611123000/https://blog.example.com/posts/ci-pipelines-explained>
- `docs/guides/community.md:6` `https://community.example.org/gravel/call-notes-2020`
  - `UNRESOLVED` · cause `HTTP_ERROR` · decided by status
  - signals: `http-404`
- `docs/guides/community.md:8` `https://forum.example.org/gravel-users/welcome-thread`
  - `UNRESOLVED` · cause `HTTP_ERROR` · decided by status
  - signals: `http-404`
