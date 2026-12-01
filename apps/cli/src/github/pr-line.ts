/**
 * The one-line PR result printed by `necro fix --pr` (necro-cli requirement 4.10).
 *
 * The URL comes from the API response, so it is untrusted: it is printed only when it is a plain
 * `https://github.com/` URL with no credentials, no whitespace or control characters, and no
 * occurrence of the token. Anything else prints the PR number and a note instead.
 */

export type PrAction = 'created' | 'updated' | 'unchanged';

const PR_VERB: Record<PrAction, string> = {
  created: 'Opened pull request',
  updated: 'Updated pull request',
  unchanged: 'Pull request unchanged',
};

/** Returns the URL when it is safe to print, otherwise undefined. */
export function safePrUrl(url: unknown, token?: string): string | undefined {
  if (typeof url !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return undefined;
  if (token !== undefined && token !== '' && url.includes(token)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') return undefined;
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return undefined;
  if (!url.startsWith('https://github.com/')) return undefined;
  return url;
}

/** One newline-terminated line. */
export function renderPrLine(
  pr: { readonly action: PrAction; readonly number: number; readonly url: unknown },
  token?: string,
): string {
  const verb = PR_VERB[pr.action];
  const url = safePrUrl(pr.url, token);
  if (url !== undefined) return `${verb} #${pr.number}: ${url}\n`;
  return `${verb} #${pr.number} (the URL returned by GitHub was not a plain github.com HTTPS URL, so it is not shown)\n`;
}
