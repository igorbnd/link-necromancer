/**
 * What the page tells a visitor first: the tool checks repositories on any git host, this page
 * scans public GitHub repositories, and everything else goes through the CLI on a local clone.
 * The page must never promise more than it does, and must never give a command that does not work.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLI_FIX_PR, CLI_GUIDE_URL, CLI_SCAN } from './cli.js';
import { ExportBar } from './ExportBar.js';
import { HAUNTED_DEMO } from './demo.js';
import { SiteHeader } from './SiteHeader.js';
import { SubmitForm } from './SubmitForm.js';
import { ScanApiError } from './api.js';

const text = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const form = (error?: unknown) =>
  renderToStaticMarkup(
    <SubmitForm
      busy={false}
      onSubmit={() => undefined}
      onDemo={() => undefined}
      {...(error ? { error } : {})}
    />,
  );

describe('the first sentence', () => {
  const tagline =
    /<p class="tagline">([\s\S]*?)<\/p>/.exec(renderToStaticMarkup(<SiteHeader />))?.[1] ?? '';
  const first = text(tagline).trim().split('. ')[0] ?? '';

  it('says it checks code repositories on GitHub, GitLab and other git hosts', () => {
    expect(first).toMatch(/^Checks the links in the docs of a code repository/);
    expect(first).toContain('GitHub');
    expect(first).toContain('GitLab');
    expect(first).toMatch(/any other git host/);
  });

  it('then says what it finds', () => {
    expect(text(tagline)).toMatch(/dead links and zombie links/);
  });
});

describe('the submit form is honest about where each host is scanned', () => {
  const t = text(form());

  it('says this page scans public GitHub repositories', () => {
    expect(t).toContain('On this page: paste a public GitHub repository');
  });

  it('sends every other git host and private repositories to the CLI, with a working command and a guide', () => {
    expect(t).toMatch(
      /Any other git host \(GitLab, Bitbucket, a self-hosted server\) or a private repository/,
    );
    expect(t).toContain(CLI_SCAN);
    expect(form()).toContain(`href="${CLI_GUIDE_URL}"`);
  });

  it('explains a rejected GitLab URL instead of only refusing it', () => {
    const err = new ScanApiError(400, {
      error: 'not_github',
      message: 'Enter a public GitHub repository.',
    });
    const t2 = text(form(err));
    expect(t2).toContain('This page scans public GitHub repositories.');
    expect(t2).toMatch(/GitLab, Bitbucket, another git host/);
    expect(t2).toContain(CLI_SCAN);
  });
});

describe('commands shown to visitors', () => {
  const pages = [
    renderToStaticMarkup(<SiteHeader />),
    form(),
    form(new ScanApiError(404, { error: 'repo_not_found', message: 'x' })),
    renderToStaticMarkup(<ExportBar report={HAUNTED_DEMO} />),
  ];

  it('never suggest npx, because the CLI is not published to npm', () => {
    for (const html of pages) expect(html).not.toContain('npx necro');
  });

  it('use the commands that work from a clone', () => {
    expect(CLI_SCAN).toBe('pnpm necro scan path/to/your/repo');
    expect(CLI_FIX_PR).toBe('pnpm necro fix path/to/your/repo --pr');
    expect(pages[3]).toContain(CLI_FIX_PR);
  });
});
