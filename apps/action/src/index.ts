/**
 * GitHub Action — workspace slot.
 *
 * The Action imports the CLI command functions in-process rather than shelling
 * out to the `necro` binary, because it needs the structured report object to
 * build annotations and the sticky comment. See
 * `.kiro/specs/github-action/design.md`.
 *
 * Built by `github-action` tasks 1 through 5. Depends on `necro-cli` tasks 1–4.
 */
export const ACTION_PACKAGE = '@necro/action' as const;
