/**
 * The verdict vocabulary. Single source of truth for the whole system — the CLI, the
 * dashboard, the Action and the MCP server all import these and none redefine them.
 *
 * Two orthogonal fields travel together everywhere. Keeping them separate is what lets the
 * dashboard say "this returned 200 OK and is a parked domain" while the fixer says "replace
 * it with the 2019 snapshot".
 *
 * See `.kiro/specs/core-pipeline/requirements.md` § Verdict vocabulary.
 */

/** Why a link is broken. */
export const CAUSES = [
  /** Reachable and the content still matches what it was when the link was added. */
  'OK',
  /** 4xx or 5xx response. */
  'HTTP_ERROR',
  /** DNS failure, TLS failure, timeout, connection reset, redirect loop. */
  'NETWORK_ERROR',
  /** The domain is parked or listed for sale. */
  'PARKED',
  /** Returns 200 but is an error page, a "not found" page, or a redirect to the site root. */
  'SOFT_404',
  /** Reachable, not an error page, but materially different content from when it was added. */
  'CONTENT_DRIFT',
] as const;

export type Cause = (typeof CAUSES)[number];

/** What to do about a link. */
export const VERDICTS = [
  /** Reachable, content matches. Never produces an edit. */
  'ALIVE',
  /** Dead or zombie, live successor found and verified. Replace the URL. */
  'RESURRECTED',
  /** Dead or zombie, no verified successor, good snapshot exists. Replace with the snapshot. */
  'ARCHIVED',
  /** Reachable but materially different content. Flag for a human; suggest only. */
  'DRIFTED',
  /** Parked domain with nothing to replace it with. Flag for a human. */
  'PARKED',
  /** Soft 404 with nothing to replace it with. Flag for a human. */
  'SOFT_404',
  /** Dead, no successor and no usable archive. Flag for a human. */
  'UNRESOLVED',
] as const;

export type Verdict = (typeof VERDICTS)[number];

export const ACTIONS = ['none', 'replace', 'flag'] as const;

export type Action = (typeof ACTIONS)[number];

/**
 * Exactly one action per verdict (requirement 8.8).
 *
 * `Record<Verdict, Action>` makes a missing verdict a compile error, and
 * `verdict.test.ts` asserts totality and that `ALIVE` maps to `'none'` at runtime too —
 * belt and braces, because this map decides whether a user's file gets rewritten.
 */
export const ACTION_FOR: Record<Verdict, Action> = {
  ALIVE: 'none',
  RESURRECTED: 'replace',
  ARCHIVED: 'replace',
  DRIFTED: 'flag',
  PARKED: 'flag',
  SOFT_404: 'flag',
  UNRESOLVED: 'flag',
};

/** True when the verdict rewrites the URL. The only verdicts that touch a file. */
export function isReplacement(verdict: Verdict): boolean {
  return ACTION_FOR[verdict] === 'replace';
}

/** True when a human needs to look at this link. */
export function needsAttention(verdict: Verdict): boolean {
  return ACTION_FOR[verdict] === 'flag';
}

/**
 * True when the link is dead or a zombie, i.e. anything other than healthy.
 *
 * This is the "dead or zombie" predicate the verdict precedence rules are written against,
 * named once here so the adjudicator and the resurrect stage cannot drift apart on it.
 */
export function isBroken(cause: Cause): boolean {
  return cause !== 'OK';
}

/**
 * True when an archive snapshot is an acceptable replacement for the link (precedence rule 2).
 *
 * `CONTENT_DRIFT` is excluded: the page still loads and says something else, so swapping in an
 * old snapshot would rewrite a link that works. Drift is flagged for a human instead, which is
 * what makes the `DRIFTED` verdict reachable at all, since a drift verdict always has a snapshot
 * behind it (the similarity comparison needs one).
 */
export function canFallBackToArchive(cause: Cause): boolean {
  return cause !== 'OK' && cause !== 'CONTENT_DRIFT';
}

/**
 * Network failure kinds that are not evidence a link is dead: the request failed for a reason of
 * our own (a guard refused it, the host ran out of connections or subrequests) or one we cannot
 * name. A link that failed this way is flagged for a human, never rewritten.
 */
export const INCONCLUSIVE_NETWORK_SIGNALS: readonly string[] = ['network-other', 'network-blocked'];

/**
 * HTTP statuses that say "not for you, not now", not "gone": authentication walls, bot
 * protection (npm answers a Worker with 403) and rate limits. The page usually still exists, so a
 * link answered this way is flagged for a human, never rewritten. A false fix here would rewrite
 * a working link, which costs more than leaving a dead one.
 */
export const INCONCLUSIVE_HTTP_SIGNALS: readonly string[] = ['http-401', 'http-403', 'http-429'];

/** Hosts that answer an automated checker with a challenge page instead of the content. */
const CHALLENGE_HOSTS: readonly RegExp[] = [
  /(^|\.)google\.[a-z.]+\/sorry\//,
  /\/cdn-cgi\/challenge/,
];

/**
 * Plain words for why an inconclusive link could not be checked, for every surface to show
 * instead of "dead". Undefined when the link is not inconclusive.
 */
export function inconclusiveReason(
  cause: Cause,
  signals: readonly string[],
  probe?: { readonly status?: number; readonly finalUrl?: string; readonly networkError?: string },
): string | undefined {
  if (!isInconclusive(cause, signals)) return undefined;
  const landed = probe?.finalUrl ?? '';
  const challenge = CHALLENGE_HOSTS.some((r) => r.test(landed.replace(/^https?:\/\//, '')));
  if (challenge) {
    return `Could not check: the site sent our checker to a bot check (${new URL(landed).hostname}) instead of the page. The link is probably fine; open it in a browser to confirm.`;
  }
  if (signals.includes('http-429')) {
    return 'Could not check: the site rate-limited our checker (HTTP 429). The link is probably fine; open it in a browser to confirm.';
  }
  if (signals.includes('http-401') || signals.includes('http-403')) {
    return `Could not check: the site refused our checker (HTTP ${probe?.status ?? 403}), which usually means bot protection or a login. Open it in a browser to confirm.`;
  }
  if (signals.includes('network-blocked')) {
    return 'Not checked: the URL points at a private or local address, which the checker does not fetch.';
  }
  return 'Could not check: the request failed for a reason on our side (a limit or an unknown error), not because the link is dead. Try again later.';
}

/** True when the autopsy's evidence cannot support rewriting the link. */
export function isInconclusive(cause: Cause, signals: readonly string[]): boolean {
  return (
    (cause === 'NETWORK_ERROR' && signals.some((s) => INCONCLUSIVE_NETWORK_SIGNALS.includes(s))) ||
    (cause === 'HTTP_ERROR' && signals.some((s) => INCONCLUSIVE_HTTP_SIGNALS.includes(s)))
  );
}

export function isCause(value: unknown): value is Cause {
  return typeof value === 'string' && (CAUSES as readonly string[]).includes(value);
}

export function isVerdict(value: unknown): value is Verdict {
  return typeof value === 'string' && (VERDICTS as readonly string[]).includes(value);
}
