/**
 * Node-only adapters, exposed as the `@necro/core/node` subpath.
 *
 * Kept off the main entry on purpose: importing `node:fs` and `node:child_process` through
 * `index.ts` would break the Workers bundle for the dashboard.
 */
export { FileCacheStore } from './providers/cache-store-node.js';
export type { FileCacheStoreOptions } from './providers/cache-store-node.js';
export { nodeFileSystem } from './providers/fs-node.js';
export { nodeGit, parsePorcelainZ } from './providers/git-node.js';
export { buildProviders } from './providers/stack-node.js';
export type { BuildProvidersOptions, Providers } from './providers/stack-node.js';
