/**
 * MCP server — workspace slot. Stretch scope.
 *
 * Four tools: `check_links`, `resurrect_link`, `verify_replacement`, `propose_edits`.
 * The governing rule is that the server returns edits and never applies them: it
 * constructs the core `FileSystem` provider with no `write` method, so there is no
 * code path that writes a file. See `.kiro/specs/mcp-server/design.md`.
 *
 * Build this only once core, CLI and dashboard are demo-ready.
 */
export const MCP_PACKAGE = 'necro-mcp' as const;
