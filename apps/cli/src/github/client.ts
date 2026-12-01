/** The one place the real Octokit is constructed. Tests inject a fake instead. */
import { Octokit } from '@octokit/rest';
import type { RepoClient } from './remote.js';
import type { TokenCheckClient } from './token.js';
import type { PrWriterClient } from './pr-writer.js';

export type GitHubClient = RepoClient & TokenCheckClient & PrWriterClient;

export function createGitHubClient(token: string): GitHubClient {
  return new Octokit({ auth: token });
}
