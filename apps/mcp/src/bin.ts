#!/usr/bin/env node
/**
 * `necro-mcp [--root <dir>]`: the Link Necromancer MCP server over stdio.
 *
 * Credentials come from the environment only (NEBIUS_API_KEY, TAVILY_API_KEY). Without them the
 * tool still runs, in degraded mode, and says so in its summary. stdout belongs to the MCP
 * protocol, so this process never prints to it.
 */
import { resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, serverDeps } from './server.js';

function rootArg(argv: readonly string[]): string {
  const i = argv.indexOf('--root');
  const value = i >= 0 ? argv[i + 1] : undefined;
  return resolve(value ?? process.cwd());
}

const server = createServer(serverDeps(rootArg(process.argv.slice(2)), process.env));
await server.connect(new StdioServerTransport());
