import type { ReactNode } from 'react';
import { GhostMark } from './Scenery.js';

export const REPO_URL = 'https://github.com/igorbnd/link-necromancer';

/**
 * The header on every screen. The title is a link to the home page, and the nav repeats it in
 * words, so a visitor deep in a scan or the demo is always one click from the start. A plain link
 * to `/` reloads the app at its start screen; the SPA keeps all state in the URL, so nothing else
 * needs resetting.
 */
export function SiteHeader(): ReactNode {
  return (
    <header className="site-header">
      <div className="brand-row">
        <h1>
          <a href="/" className="home-link" aria-label="Link Necromancer, home">
            <GhostMark /> Link Necromancer
          </a>
        </h1>
        <nav aria-label="Site" className="site-nav">
          <a href="/">Home</a>
          <a href="/about">How it works</a>
          <a href="/?demo">Haunted demo</a>
          <a href={REPO_URL} rel="noreferrer noopener">
            GitHub
          </a>
        </nav>
      </div>
      <p className="tagline">
        Checks the links in the docs of a code repository, on GitHub, GitLab, Bitbucket or any other
        git host. It finds dead links and zombie links that still load but went bad, finds where
        each page moved, and proves the replacement with quotes from both pages.
      </p>
    </header>
  );
}
