/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { LOREM, pageOf, probeOf } from './autopsy/fixtures.test-util.js';
import { NecroConfig } from './config/schema.js';
import { memFs } from './exhume/fake-fs.test-util.js';
import { scan, type ScanProgressEvent } from './scan.js';

const PAGE = pageOf('Docs | Gravel', ['Intro'], LOREM);
const deps = {
  fs: memFs({ 'a.md': '[x](https://a.example/p) [y](https://b.example/q)\n' }),
  http: { get: async (u: string) => probeOf({ docUrl: u, finalUrl: u, page: PAGE }) },
  archive: { nearest: async () => null, fetchSnapshot: async () => null },
};
const degraded = { llm: false, search: false, reasons: [] };

describe('scan onProgress', () => {
  it('reports stages and per-link completion, and a throwing listener does not abort', async () => {
    const events: ScanProgressEvent[] = [];
    const config = NecroConfig.parse({});
    const r = await scan(deps, { config, degraded, onProgress: (e) => events.push(e) });
    expect(events[0]).toEqual({ kind: 'stage', stage: 'exhume' });
    expect(
      events.filter((e) => e.kind === 'progress').map((e) => e.kind === 'progress' && e.done),
    ).toEqual([1, 2]);
    const quiet = await scan(deps, {
      config,
      degraded,
      onProgress: () => {
        throw new Error('boom');
      },
    });
    expect(quiet.results).toHaveLength(r.results.length);
  });
});
