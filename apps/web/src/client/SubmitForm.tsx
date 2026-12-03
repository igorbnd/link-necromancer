import { useState, type FormEvent, type ReactNode } from 'react';
import { ScanApiError, type StartScanInput } from './api.js';
import { CLI_GUIDE_URL, CLI_SCAN, OTHER_HOSTS } from './cli.js';

/** The caps shown before submission (requirement 1.5). Mirrors `CAPS` in the worker. */
export const LIMITS_TEXT = {
  free: 'Scans up to 10 unique links in up to 40 Markdown files per repository.',
  paid: 'Scans up to 50 unique links in up to 200 Markdown files per repository.',
} as const;

export const RETENTION_TEXT =
  'Nothing is stored permanently. Scan results and file snapshots are kept for 24 hours so you can reload the page, then deleted. Only public repositories are read, with a read-only token that never leaves the server.';

export const EXAMPLES: readonly { label: string; repo: string }[] = [
  { label: 'github/docs', repo: 'github/docs' },
  { label: 'mdn/content', repo: 'mdn/content' },
];

/** What a failed submission says, specifically (requirements 1.2 and 7.1). */
export function describeSubmitError(err: unknown): {
  title: string;
  detail: string;
  cli?: boolean;
} {
  if (err instanceof ScanApiError) {
    switch (err.code) {
      case 'not_github':
        return {
          title: 'This page scans public GitHub repositories.',
          detail: err.message,
          cli: true,
        };
      case 'repo_not_found':
        return { title: 'Repository not found.', detail: err.message, cli: true };
      case 'rate_limited':
        return {
          title: 'Slow down a moment.',
          detail: `You can start another scan in ${err.retryAfterSeconds ?? 60} seconds.`,
        };
      default:
        return { title: 'The scan could not start.', detail: err.message };
    }
  }
  return { title: 'The scan could not start.', detail: 'Check your connection and try again.' };
}

export interface SubmitFormProps {
  readonly plan?: 'free' | 'paid';
  readonly busy: boolean;
  readonly error?: unknown;
  readonly onSubmit: (input: StartScanInput) => void;
  readonly onDemo: () => void;
}

export function SubmitForm({
  plan = 'free',
  busy,
  error,
  onSubmit,
  onDemo,
}: SubmitFormProps): ReactNode {
  const [repo, setRepo] = useState('');
  const [ref, setRef] = useState('');
  const [subdirectory, setSubdirectory] = useState('');
  const failure = error === undefined ? undefined : describeSubmitError(error);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!repo.trim()) return;
    onSubmit({
      repo: repo.trim(),
      ...(ref.trim() ? { ref: ref.trim() } : {}),
      ...(subdirectory.trim() ? { subdirectory: subdirectory.trim() } : {}),
    });
  };

  return (
    <section aria-labelledby="submit-title" className="submit">
      <h2 id="submit-title">Summon the dead links of a repository</h2>
      <p className="where-it-runs">
        <strong>On this page:</strong> paste a public GitHub repository and it is scanned here,
        nothing to install. <strong>Any other git host</strong> ({OTHER_HOSTS}) or a private
        repository: run the command-line tool on a local clone, <code>{CLI_SCAN}</code>.{' '}
        <a href={CLI_GUIDE_URL} rel="noreferrer noopener">
          How to set it up
        </a>
        . New here? <a href="/about">Read how it works</a>.
      </p>

      <div className="demo-callout">
        <p>See it work first, with nothing to type and no waiting.</p>
        <button type="button" className="button primary" onClick={onDemo}>
          Try the haunted demo
        </button>
      </div>

      <form onSubmit={submit} aria-describedby="limits retention">
        <label htmlFor="repo">Public GitHub repository</label>
        <input
          id="repo"
          name="repo"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="owner/repo or https://github.com/owner/repo"
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          aria-invalid={failure ? true : undefined}
          aria-describedby={failure ? 'submit-error' : undefined}
          required
        />
        <details>
          <summary>Branch or subdirectory</summary>
          <label htmlFor="ref">Branch, tag or commit</label>
          <input
            id="ref"
            type="text"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder="default branch"
          />
          <label htmlFor="subdir">Subdirectory</label>
          <input
            id="subdir"
            type="text"
            value={subdirectory}
            onChange={(e) => setSubdirectory(e.target.value)}
            placeholder="docs"
          />
        </details>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? 'Starting…' : 'Raise the dead'}
        </button>
      </form>

      {failure ? (
        <div id="submit-error" className="error" role="alert">
          <strong>{failure.title}</strong> {failure.detail}
          {failure.cli ? (
            <p>
              GitLab, Bitbucket, another git host, or a private or very large repository? Run the
              command-line tool on a local clone: <code>{CLI_SCAN}</code>.{' '}
              <a href={CLI_GUIDE_URL} rel="noreferrer noopener">
                How to set it up
              </a>
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="examples">
        Examples:{' '}
        {EXAMPLES.map((ex) => (
          <button
            key={ex.repo}
            type="button"
            className="link-button"
            onClick={() => setRepo(ex.repo)}
          >
            {ex.label}
          </button>
        ))}
      </p>

      <p id="limits" className="fine">
        {LIMITS_TEXT[plan]} Larger repositories: use the CLI.
      </p>
      <p id="retention" className="fine">
        {RETENTION_TEXT}
      </p>
    </section>
  );
}
