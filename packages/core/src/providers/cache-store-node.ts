/**
 * Filesystem cache store. **Node only.**
 *
 * The `-node` suffix exempts this file from `scripts/check-runtime-neutrality.sh`, and the
 * package entry point must never re-export it — importing it from `index.ts` would pull
 * `node:fs` into the Workers bundle and break the dashboard at deploy time.
 *
 * Backs two things: `.necro-cache/` for a developer's working cache, and `fixtures/cache/` for
 * the committed fixtures that drive the test suite in replay mode.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

import type { CacheStore } from './cache-store.js';

export interface FileCacheStoreOptions {
  /** Cache root, e.g. `.necro-cache` or `fixtures/cache`. */
  readonly dir: string;
  /** Pretty-print stored JSON. On for fixtures, so a diff is reviewable. */
  readonly pretty?: boolean;
}

export class FileCacheStore implements CacheStore {
  private readonly root: string;
  private readonly pretty: boolean;
  private readonly ensured = new Set<string>();

  constructor(options: FileCacheStoreOptions) {
    this.root = resolve(options.dir);
    this.pretty = options.pretty ?? false;
  }

  /**
   * Maps a cache key to a path under the root.
   *
   * Keys arrive as `provider/method/<sha256>`, which is already safe, but this is handed a
   * value derived partly from a URL — so every segment is scrubbed and the result is checked
   * to be inside the root before any write. A key must not be able to escape the cache
   * directory.
   */
  private pathFor(key: string): string {
    const segments = key
      .split('/')
      .map((segment) => segment.replace(/[^A-Za-z0-9._-]/g, '_'))
      .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..');

    if (segments.length === 0) throw new Error(`Unusable cache key: ${JSON.stringify(key)}`);

    const hash = segments.pop() as string;
    // Shard on the first two hex characters so a directory never holds tens of thousands
    // of files, which some filesystems and most diff tools handle badly.
    const shard = hash.slice(0, 2);
    const full = join(this.root, ...segments, shard, `${hash}.json`);

    if (full !== this.root && !full.startsWith(this.root + sep)) {
      throw new Error(`Cache key escaped the cache directory: ${JSON.stringify(key)}`);
    }
    return full;
  }

  async get(key: string): Promise<string | undefined> {
    try {
      return await readFile(this.pathFor(key), 'utf8');
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  async set(key: string, value: string): Promise<void> {
    const path = this.pathFor(key);
    const dir = dirname(path);

    if (!this.ensured.has(dir)) {
      await mkdir(dir, { recursive: true });
      this.ensured.add(dir);
    }

    const payload = this.pretty ? `${JSON.stringify(JSON.parse(value), null, 2)}\n` : value;

    // Write to a temporary neighbour and rename, so a crash mid-write cannot leave a
    // truncated entry that later reads as corrupt.
    const temp = `${path}.${String(process.pid)}.tmp`;
    await writeFile(temp, payload, 'utf8');
    const { rename } = await import('node:fs/promises');
    await rename(temp, path);
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}
