/**
 * How to run the command-line tool, in one place, so every message on the page agrees.
 *
 * The CLI is not published to npm (necro-cli task 6.1 is deferred), so `npx necro` does not work.
 * It runs from a clone of this repository, against a local clone of the repository being checked,
 * which is why it works with any git host: GitHub, GitLab, Bitbucket, Gitea or a self-hosted server.
 */
import { REPO_URL } from './SiteHeader.js';

/** The README section with the install steps and commands. */
export const CLI_GUIDE_URL = `${REPO_URL}#readme`;

export const CLI_SCAN = 'pnpm necro scan path/to/your/repo';
export const CLI_FIX_PR = 'pnpm necro fix path/to/your/repo --pr';

/** Git hosts named on the page. The CLI is not limited to these. */
export const OTHER_HOSTS = 'GitLab, Bitbucket, a self-hosted server';
