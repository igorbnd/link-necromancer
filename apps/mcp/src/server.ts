/**
 * The MCP server: one tool, `check_links`, over stdio (mcp-server requirements 1 and 2; the
 * other tools are on the roadmap). The tool never writes files, and its description says so, so
 * an agent does not plan around a write that will not happen (requirement 6.5).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { credentialsFromEnv, credentialValues, Redactor, type Env } from '@necro/core';
import { checkLinks, CheckLinksInput, ToolError, type CheckLinksDeps } from './check-links.js';

export const SERVER_NAME = 'link-necromancer';

export const CHECK_LINKS_DESCRIPTION =
  'Check the external links in a Markdown file, a directory, or inline Markdown. Finds dead links and ' +
  'zombie links that return 200 OK but are parked domains, soft 404s or different content, and where ' +
  'possible names the page that replaced each one, with quotes from the old and new page as evidence. ' +
  'Returns a summary first, then one entry per link that is not alive. ' +
  'This tool NEVER writes or modifies any file: apply any change yourself with your own editor. ' +
  'Only links marked kind "fix" were proven; a "suggestion" needs a human to judge.';

export function createServer(deps: CheckLinksDeps): McpServer {
  // Error text can carry provider messages; scrub the key values before they reach the agent.
  const redactor = new Redactor();
  redactor.addAll(credentialValues(credentialsFromEnv(deps.env)));
  const server = new McpServer({ name: SERVER_NAME, version: '0.1.0' });
  server.registerTool(
    'check_links',
    {
      title: 'Check links',
      description: CHECK_LINKS_DESCRIPTION,
      inputSchema: CheckLinksInput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await checkLinks(args, deps);
        return {
          content: [{ type: 'text', text: redactor.text(JSON.stringify(result, null, 2)) }],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (err) {
        const e =
          err instanceof ToolError
            ? { stage: err.stage, message: err.message, retryable: err.retryable }
            : { stage: 'internal', message: 'The scan failed unexpectedly.', retryable: true };
        return {
          isError: true,
          content: [{ type: 'text', text: redactor.text(JSON.stringify({ error: e })) }],
        };
      }
    },
  );
  return server;
}

export function serverDeps(root: string, env: Env): CheckLinksDeps {
  return { root, env };
}
