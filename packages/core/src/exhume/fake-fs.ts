/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import type { FileSystem } from '../providers/types.js';

/** In-memory FileSystem for tests. Paths are repo-relative. */
export function memFs(files: Record<string, string | Uint8Array>): FileSystem {
  return {
    list: async () => Object.keys(files),
    read: async (p) => {
      const f = files[p];
      if (f === undefined) throw new Error(`ENOENT ${p}`);
      return typeof f === 'string' ? new TextEncoder().encode(f) : f;
    },
  };
}
