/**
 * Hand-authored provider responses for `fixtures/haunted-repo` (task 5.3).
 *
 * The planted URLs use reserved hosts (`example.com`, `example.org`, `.invalid`), so nothing here
 * could be recorded live. Each case below is the response set a real run would have seen, written
 * by hand so the case yields the verdict in `fixtures/haunted-repo/expected.json`.
 *
 * This module is data plus a recorder. It is pure and runtime-neutral: it writes through the real
 * `ProviderCache` into any `CacheStore`, so the on-disk format and the key derivation are the
 * ones replay mode reads back. It is not exported from the package entry point.
 *
 * Regenerate with `pnpm fixtures:record`. Output is deterministic (fixed clock, sorted keys).
 *
 * Assumed call shapes, which the stage tasks (7, 8, 11, 12, 9) must match or re-record:
 *  - `http.get(docUrl)`; `archive.nearest(docUrl, addedAt)`; `archive.fetchSnapshot(snapshot)`
 *  - `search.search(query, { includeDomains?, maxResults: 5 })`, tried for the host, then the
 *    registrable domain, then unrestricted; `search.extract([candidateUrl])`
 *  - query = archived title, else link text, else enclosing heading
 *  - `llm.classify({ archived, live })`, `llm.verify({ linkText, fragment?, original, candidate })`
 *    with a `PageDigest` of url, title, headings and the first 1500 chars of main text.
 */
import type {
  ArchiveSnapshot,
  NetworkErrorKind,
  PageContent,
  ProbeResult,
} from '../model/types.js';
import type { CacheStore } from './cache-store.js';
import { ProviderCache } from './cache.js';
import type {
  ClassifyInput,
  ClassifyOutput,
  PageDigest,
  SearchHit,
  VerifyInput,
  VerifyOutput,
} from './types.js';

/** The recorder's fixed clock. Part of every envelope, so it must never be `new Date()`. */
export const FIXTURE_RECORDED_AT = new Date('2026-01-15T12:00:00.000Z');

/** The match threshold used by the planted cases (`verify.confidenceThreshold` default). */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.85;

export interface FixtureRequest {
  /** The `expected.json` link id this request belongs to. */
  readonly caseId: string;
  readonly provider: 'http' | 'archive' | 'search' | 'llm';
  readonly method: string;
  readonly args: readonly unknown[];
  readonly value: unknown;
}

export interface HauntedCase {
  readonly id: string;
  readonly rawUrl: string;
  /** Normalized, fragment removed. */
  readonly docUrl: string;
  /** Blame date of the line that holds the link. */
  readonly addedAt: string;
  readonly linkText?: string;
  readonly fragment?: string;
}

// --- builders -------------------------------------------------------------------------------

function page(title: string | undefined, headings: string[], mainText: string): PageContent {
  const text = mainText.replace(/\s*\n\s*/g, ' ').trim();
  return {
    ...(title === undefined ? {} : { title }),
    headings,
    mainText: text,
    textLength: text.length,
  };
}

function digest(url: string, p: PageContent): PageDigest {
  return {
    url,
    ...(p.title === undefined ? {} : { title: p.title }),
    headings: p.headings,
    excerpt: p.mainText.slice(0, 1500),
  };
}

function registrable(host: string): string {
  return host.split('.').slice(-2).join('.');
}

function hostOf(url: string): string {
  return new URL(url).hostname;
}

function probeOk(docUrl: string, p: PageContent, extra: Partial<ProbeResult> = {}): ProbeResult {
  return {
    docUrl,
    ok: true,
    status: 200,
    redirectChain: [],
    finalUrl: docUrl,
    contentType: 'text/html; charset=utf-8',
    bodyTruncated: false,
    page: p,
    elapsedMs: 120,
    fromCache: false,
    ...extra,
  };
}

function probeHttpError(docUrl: string, status: number, p: PageContent): ProbeResult {
  return {
    docUrl,
    ok: false,
    status,
    redirectChain: [],
    finalUrl: docUrl,
    contentType: 'text/html; charset=utf-8',
    bodyTruncated: false,
    page: p,
    elapsedMs: 95,
    fromCache: false,
  };
}

function probeNetworkError(docUrl: string, kind: NetworkErrorKind): ProbeResult {
  return {
    docUrl,
    ok: false,
    redirectChain: [],
    bodyTruncated: false,
    networkError: kind,
    elapsedMs: 31,
    fromCache: false,
  };
}

function snapshot(docUrl: string, timestamp: string): ArchiveSnapshot {
  return {
    url: `https://web.archive.org/web/${timestamp}/${docUrl}`,
    rawUrl: `https://web.archive.org/web/${timestamp}id_/${docUrl}`,
    timestamp,
    status: 200,
  };
}

// --- cases ----------------------------------------------------------------------------------

interface Built {
  readonly meta: HauntedCase;
  readonly requests: FixtureRequest[];
}

const MAX_RESULTS = 5;

/** The three search scopes the resurrect stage tries, in order. */
function searchScopes(docUrl: string): (readonly string[] | undefined)[] {
  const host = hostOf(docUrl);
  const reg = registrable(host);
  const scopes: (readonly string[] | undefined)[] = [[host]];
  if (reg !== host) scopes.push([reg]);
  scopes.push(undefined);
  return scopes;
}

function searchRequests(
  caseId: string,
  docUrl: string,
  query: string,
  hits: SearchHit[],
): FixtureRequest[] {
  return searchScopes(docUrl).map((includeDomains) => ({
    caseId,
    provider: 'search',
    method: 'search',
    args: [
      query,
      { ...(includeDomains === undefined ? {} : { includeDomains }), maxResults: MAX_RESULTS },
    ],
    value: hits,
  }));
}

function nearestRequest(meta: HauntedCase, snap: ArchiveSnapshot | null): FixtureRequest {
  return {
    caseId: meta.id,
    provider: 'archive',
    method: 'nearest',
    args: [meta.docUrl, new Date(meta.addedAt)],
    value: snap,
  };
}

function fetchSnapshotRequest(
  caseId: string,
  snap: ArchiveSnapshot,
  content: PageContent | null,
): FixtureRequest {
  return { caseId, provider: 'archive', method: 'fetchSnapshot', args: [snap], value: content };
}

function httpRequest(meta: HauntedCase, result: ProbeResult): FixtureRequest {
  return { caseId: meta.id, provider: 'http', method: 'get', args: [meta.docUrl], value: result };
}

function notFoundPage(site: string): PageContent {
  return page(
    `404 Not Found | ${site}`,
    ['Not Found'],
    'The requested resource could not be found on this server.',
  );
}

// Healthy ------------------------------------------------------------------------------------

const GETTING_STARTED = page(
  'Getting started | Gravel documentation',
  ['Getting started', 'Install Gravel', 'Create your first site', 'Build and preview'],
  `Gravel is a static site toolkit that turns a folder of Markdown files into a fast website.
   Install Gravel with your package manager, then run gravel init to scaffold a new project in the
   current directory. The generated gravel.toml holds the site title, the content directory and the
   output directory. Run gravel build to render every page into the output directory, and run
   gravel serve to preview the site locally with live reload. Pages are plain Markdown files with an
   optional front matter block, and layouts are small templates that wrap the rendered content.`,
);

function healthy(): Built {
  const docUrl = 'https://docs.example.com/guide/getting-started';
  const meta: HauntedCase = {
    id: 'healthy',
    rawUrl: docUrl,
    docUrl,
    addedAt: '2023-02-20T16:45:00+00:00',
    linkText: 'Getting started guide',
  };
  const snap = snapshot(docUrl, '20230305091200');
  // The archived copy is the same page, a little older: one extra sentence on the live side.
  const archived = page(
    GETTING_STARTED.title,
    GETTING_STARTED.headings.slice(),
    GETTING_STARTED.mainText.replace(
      ' and layouts are small templates that wrap the rendered content.',
      '.',
    ),
  );
  return {
    meta,
    requests: [
      httpRequest(meta, probeOk(docUrl, GETTING_STARTED)),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(meta.id, snap, archived),
    ],
  };
}

// Hard 404 with a successor ------------------------------------------------------------------

const API_OLD = page(
  'API reference | Gravel documentation',
  ['API reference', 'Site', 'Page', 'Plugins'],
  `The Gravel API reference lists every function exported by the gravel package. The build function
   takes a site configuration and returns a promise that resolves once every page has been written
   to the output directory. The Page object exposes the parsed front matter, the rendered HTML and
   the source path of the Markdown file. Every function in this reference is stable across minor
   versions, and breaking changes are only made in a major release with a migration note.`,
);

const API_NEW = page(
  'API reference | Gravel documentation',
  ['API reference', 'Site', 'Page', 'Plugins', 'Stability'],
  `The Gravel API reference lists every function exported by the gravel package. The build function
   takes a site configuration and returns a promise that resolves once every page has been written
   to the output directory. The Page object exposes the parsed front matter, the rendered HTML and
   the source path of the Markdown file. Every function in this reference is stable across minor
   versions, and breaking changes are only made in a major release with a migration note. The
   Plugins section describes the hooks a plugin can register for each stage of a build.`,
);

function hard404(): Built {
  const docUrl = 'https://docs.example.com/old/api-reference';
  const candidateUrl = 'https://docs.example.com/api/reference';
  const meta: HauntedCase = {
    id: 'hard-404-successor',
    rawUrl: docUrl,
    docUrl,
    addedAt: '2021-09-15T09:15:00+00:00',
    linkText: 'API reference',
  };
  const snap = snapshot(docUrl, '20210922140500');
  const hits: SearchHit[] = [
    {
      url: candidateUrl,
      title: API_NEW.title ?? '',
      snippet: 'The Gravel API reference lists every function exported by the gravel package.',
      score: 0.97,
    },
  ];
  const verify: VerifyInput = {
    linkText: meta.linkText,
    original: digest(snap.rawUrl, API_OLD),
    candidate: digest(candidateUrl, API_NEW),
  };
  const out: VerifyOutput = {
    matchScore: 0.96,
    reason:
      'Same title, same headings plus one added section, and the passage on stability appears in both texts.',
    oldQuote: 'Every function in this reference is stable across minor versions',
    newQuote: 'Every function in this reference is stable across minor versions',
    sameTopicDifferentContent: false,
  };
  return {
    meta,
    requests: [
      httpRequest(meta, probeHttpError(docUrl, 404, notFoundPage('Gravel documentation'))),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(meta.id, snap, API_OLD),
      ...searchRequests(meta.id, docUrl, API_OLD.title as string, hits),
      {
        caseId: meta.id,
        provider: 'search',
        method: 'extract',
        args: [[candidateUrl]],
        value: { [candidateUrl]: API_NEW },
      },
      { caseId: meta.id, provider: 'llm', method: 'verify', args: [verify], value: out },
    ],
  };
}

// Dead host, 2019 snapshot -------------------------------------------------------------------

const WIKI_INSTALL = page(
  'Install notes - Gravel wiki',
  ['Install notes', 'Requirements', 'Installing from source', 'Troubleshooting'],
  `These notes describe how to install Gravel from source on Linux and macOS. You need a recent
   Node runtime and a C compiler for the image plugin. Download the release tarball, unpack it, and
   run the install script from the unpacked directory. If the install script stops at the image
   plugin, install the system image libraries first and run the script again. The wiki is community
   maintained, so please correct anything that is out of date.`,
);

const WIKI_START = page(
  'Gravel wiki - Start',
  ['Gravel wiki', 'Start here', 'Install notes', 'Plugin list'],
  `Welcome to the Gravel wiki. This is the community-maintained companion to the official
   documentation. Start with the install notes if you are setting up Gravel for the first time, then
   browse the plugin list for extensions written by other users. Anyone with an account can edit a
   page, and the recent changes page shows what was updated this week. Questions that are not
   answered here are best asked on the forum.`,
);

function deadHost(
  id: string,
  rawUrl: string,
  linkText: string,
  p: PageContent,
  timestamp: string,
): Built {
  const meta: HauntedCase = {
    id,
    rawUrl,
    docUrl: rawUrl,
    addedAt: '2019-03-12T10:00:00+00:00',
    linkText,
  };
  const snap = snapshot(rawUrl, timestamp);
  return {
    meta,
    requests: [
      httpRequest(meta, probeNetworkError(rawUrl, 'dns')),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(id, snap, p),
      // Dead host: every scope is searched and comes back empty.
      ...searchRequests(id, rawUrl, p.title as string, []),
    ],
  };
}

// Parked ------------------------------------------------------------------------------------

function parked(): Built {
  const docUrl = 'https://parked.example.com/gravel/custom-domains';
  const meta: HauntedCase = {
    id: 'parked',
    rawUrl: docUrl,
    docUrl,
    addedAt: '2021-09-15T09:15:00+00:00',
    linkText: 'custom domain setup',
  };
  const lander = 'https://parked.example.com/lander?domain=parked.example.com&provider=sedoparking';
  const parkedPage = page(
    'parked.example.com - This domain is for sale',
    ['This domain is for sale'],
    `parked.example.com. This domain is for sale. Buy this domain today through our partner
     sedoparking. Related searches: web hosting, domain names, cheap hosting, website builder.`,
  );
  const old = page(
    'Setting up a custom domain for Gravel - Partner walkthrough',
    ['Setting up a custom domain', 'Point DNS at your site', 'Verify the certificate'],
    `This walkthrough shows how to serve a Gravel site from your own domain. Create a CNAME record
     that points your domain at the host that serves your build output, then add the domain to the
     deploy settings. Wait for DNS to propagate, which usually takes less than an hour, and confirm
     that the site loads over HTTPS before you announce the new address to your readers.`,
  );
  const snap = snapshot(docUrl, '20211002081000');
  return {
    meta,
    requests: [
      httpRequest(
        meta,
        probeOk(docUrl, parkedPage, {
          redirectChain: [docUrl, lander],
          finalUrl: lander,
        }),
      ),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(meta.id, snap, old),
      ...searchRequests(meta.id, docUrl, old.title as string, []),
    ],
  };
}

// Soft 404 ----------------------------------------------------------------------------------

function soft404(): Built {
  const docUrl = 'https://certs.example.com/guides/tls-renewal';
  const meta: HauntedCase = {
    id: 'soft-404',
    rawUrl: docUrl,
    docUrl,
    addedAt: '2021-09-15T09:15:00+00:00',
    linkText: 'TLS renewal guide',
  };
  const live = page(
    'Page Not Found - Certs',
    ['Page Not Found'],
    `Sorry, the page you are looking for does not exist. It may have been moved or deleted.`,
  );
  const old = page(
    'Renewing TLS certificates - Certs',
    ['Renewing TLS certificates', 'Check the expiry date', 'Automate renewal'],
    `Certificates issued for your site expire after ninety days, so renewal has to be automatic. Check
     the expiry date of the installed certificate with your hosting dashboard, then enable the
     renewal job so that a new certificate is requested thirty days before the old one expires. After
     each renewal, reload the web server so that it serves the new certificate instead of the old one.`,
  );
  const snap = snapshot(docUrl, '20211004170300');
  return {
    meta,
    requests: [
      httpRequest(meta, probeOk(docUrl, live)),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(meta.id, snap, old),
      ...searchRequests(meta.id, docUrl, old.title as string, []),
    ],
  };
}

// Content drift -----------------------------------------------------------------------------

const CI_OLD = page(
  'CI pipelines explained | Acme Engineering Blog',
  ['CI pipelines explained', 'Caching dependencies', 'Matrix builds', 'Handling artifacts'],
  `A continuous integration pipeline is a sequence of steps that runs on every push. This post walks
   through three techniques that keep a pipeline fast. First, cache your dependencies between runs so
   that an install only downloads what changed. Second, use a matrix build to test several runtime
   versions in parallel instead of one after another. Third, upload build artifacts once and share
   them between jobs rather than rebuilding them. A pipeline that finishes in under ten minutes gets
   read by developers, and a slow one gets ignored.`,
);

const CI_LIVE = page(
  'Acme Cloud - The platform for modern teams',
  ['Ship faster with Acme Cloud', 'Plans and pricing', 'Talk to sales'],
  `Acme Cloud is the all-in-one platform for modern engineering teams. Start your free trial today and
   see why thousands of companies trust Acme to deploy their applications. Choose the Team plan for
   unlimited projects or the Enterprise plan for single sign-on and a dedicated success manager. Book a
   demo with our sales team to find the right plan for your organization. No credit card required.`,
);

const CI_CANDIDATE = page(
  'Faster builds with remote caching | Acme Engineering Blog',
  ['Faster builds with remote caching', 'Why builds are slow', 'Remote cache setup'],
  `Builds are slow because the same work is repeated on every machine. A remote cache stores the
   output of each build step so that other machines can download the result instead of computing it.
   Setting one up takes a configuration file and a storage bucket. This post covers cache keys, how to
   invalidate them safely, and how to measure the hit rate on your own repository.`,
);

function drift(): Built {
  const docUrl = 'https://blog.example.com/posts/ci-pipelines-explained';
  const candidateUrl = 'https://blog.example.com/posts/faster-builds-remote-caching';
  const meta: HauntedCase = {
    id: 'content-drift',
    rawUrl: docUrl,
    docUrl,
    addedAt: '2020-06-04T14:30:00+00:00',
    linkText: 'CI pipelines explained',
  };
  const snap = snapshot(docUrl, '20200611123000');
  const classify: ClassifyInput = {
    archived: digest(snap.rawUrl, CI_OLD),
    live: digest(docUrl, CI_LIVE),
  };
  const classifyOut: ClassifyOutput = {
    label: 'drifted',
    reason:
      'The archived page is a technical article on pipeline caching. The live page is a product marketing page with pricing and a sales call to action.',
  };
  const hits: SearchHit[] = [
    {
      url: candidateUrl,
      title: CI_CANDIDATE.title ?? '',
      snippet: 'A remote cache stores the output of each build step.',
      score: 0.58,
    },
  ];
  // A same-topic but different-content page: the verifier must not clear the threshold.
  const verify: VerifyInput = {
    linkText: meta.linkText,
    original: digest(snap.rawUrl, CI_OLD),
    candidate: digest(candidateUrl, CI_CANDIDATE),
  };
  const verifyOut: VerifyOutput = {
    matchScore: 0.41,
    reason:
      'Both posts are about build speed, but the candidate covers remote caching only and omits matrix builds and artifacts.',
    oldQuote: 'cache your dependencies between runs',
    newQuote: 'A remote cache stores the output of each build step',
    sameTopicDifferentContent: true,
  };
  return {
    meta,
    requests: [
      httpRequest(meta, probeOk(docUrl, CI_LIVE)),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(meta.id, snap, CI_OLD),
      {
        caseId: meta.id,
        provider: 'llm',
        method: 'classify',
        args: [classify],
        value: classifyOut,
      },
      ...searchRequests(meta.id, docUrl, CI_OLD.title as string, hits),
      {
        caseId: meta.id,
        provider: 'search',
        method: 'extract',
        args: [[candidateUrl]],
        value: { [candidateUrl]: CI_CANDIDATE },
      },
      { caseId: meta.id, provider: 'llm', method: 'verify', args: [verify], value: verifyOut },
    ],
  };
}

// Unresolved --------------------------------------------------------------------------------

function unresolved(id: string, docUrl: string, query: string, linkText?: string): Built {
  const meta: HauntedCase = {
    id,
    rawUrl: docUrl,
    docUrl,
    addedAt: '2020-06-04T14:30:00+00:00',
    ...(linkText === undefined ? {} : { linkText }),
  };
  return {
    meta,
    requests: [
      httpRequest(meta, probeHttpError(docUrl, 404, notFoundPage(hostOf(docUrl)))),
      nearestRequest(meta, null),
      ...searchRequests(id, docUrl, query, []),
    ],
  };
}

// Renamed anchor ----------------------------------------------------------------------------

const CONFIG_OLD = page(
  'Configuration reference | Gravel documentation',
  ['Configuration reference', 'Site options', 'Build options', 'Legacy options'],
  `Gravel reads its settings from gravel.toml in the project root. Site options set the title and
   the base URL. Build options choose the content directory and the output directory. Legacy options
   are keys from older releases that still work but will be removed in the next major version, and
   each one is listed here with the key that replaces it. Unknown keys are ignored with a warning.`,
);

const CONFIG_NEW = page(
  'Configuration reference | Gravel documentation',
  ['Configuration reference', 'Site options', 'Build options', 'Deprecated options'],
  `Gravel reads its settings from gravel.toml in the project root. Site options set the title and
   the base URL. Build options choose the content directory and the output directory. Deprecated
   options are keys from older releases that still work but will be removed in the next major version,
   and each one is listed here with the key that replaces it. Unknown keys are ignored with a warning.`,
);

function renamedAnchor(): Built {
  const docUrl = 'https://docs.example.com/config/reference';
  const candidateUrl = 'https://docs.example.com/configuration/reference';
  const meta: HauntedCase = {
    id: 'renamed-anchor',
    rawUrl: `${docUrl}#legacy-options`,
    docUrl,
    fragment: 'legacy-options',
    addedAt: '2021-09-15T09:15:00+00:00',
    linkText: 'legacy options',
  };
  const snap = snapshot(docUrl, '20210929101500');
  const hits: SearchHit[] = [
    {
      url: candidateUrl,
      title: CONFIG_NEW.title ?? '',
      snippet: 'Gravel reads its settings from gravel.toml in the project root.',
      score: 0.96,
    },
  ];
  const verify: VerifyInput = {
    linkText: meta.linkText,
    fragment: 'legacy-options',
    original: digest(snap.rawUrl, CONFIG_OLD),
    candidate: digest(candidateUrl, CONFIG_NEW),
  };
  const out: VerifyOutput = {
    matchScore: 0.94,
    reason:
      'Same page under a new path. The section called Legacy options was renamed Deprecated options and its text is unchanged.',
    oldQuote:
      'are keys from older releases that still work but will be removed in the next major version',
    newQuote:
      'are keys from older releases that still work but will be removed in the next major version',
    sameTopicDifferentContent: false,
    anchorSuggestion: 'deprecated-options',
  };
  return {
    meta,
    requests: [
      httpRequest(meta, probeHttpError(docUrl, 404, notFoundPage('Gravel documentation'))),
      nearestRequest(meta, snap),
      fetchSnapshotRequest(meta.id, snap, CONFIG_OLD),
      ...searchRequests(meta.id, docUrl, CONFIG_OLD.title as string, hits),
      {
        caseId: meta.id,
        provider: 'search',
        method: 'extract',
        args: [[candidateUrl]],
        value: { [candidateUrl]: CONFIG_NEW },
      },
      { caseId: meta.id, provider: 'llm', method: 'verify', args: [verify], value: out },
    ],
  };
}

// --- assembly -------------------------------------------------------------------------------

function allCases(): Built[] {
  return [
    healthy(),
    hard404(),
    deadHost(
      'dns-failure-2019-snapshot',
      'http://wiki.gravel-legacy.invalid/install-notes',
      'install notes',
      WIKI_INSTALL,
      '20190402101500',
    ),
    deadHost(
      'dns-failure-readme',
      'http://wiki.gravel-legacy.invalid/start',
      'Gravel wiki',
      WIKI_START,
      '20190320083000',
    ),
    parked(),
    soft404(),
    drift(),
    unresolved(
      'unresolved-reference-style',
      'https://forum.example.org/gravel-users/welcome-thread',
      'Gravel Forum',
      'Gravel Forum',
    ),
    unresolved(
      'unresolved-autolink',
      'https://community.example.org/gravel/call-notes-2020',
      'Community',
    ),
    renamedAnchor(),
  ];
}

export function hauntedCases(): HauntedCase[] {
  return allCases().map((c) => c.meta);
}

export function hauntedRequests(): FixtureRequest[] {
  return allCases().flatMap((c) => c.requests);
}

/**
 * Writes every request through a live-mode `ProviderCache` into `store`. The envelope's
 * `storedAt` comes from the fixed clock, so the output is reproducible byte for byte.
 */
export async function recordHauntedFixtures(store: CacheStore): Promise<number> {
  const cache = new ProviderCache({ store, mode: 'live', now: () => FIXTURE_RECORDED_AT });
  const requests = hauntedRequests();
  for (const r of requests) {
    await cache.call(r.provider, r.method, r.args, () => Promise.resolve(r.value));
  }
  return requests.length;
}
