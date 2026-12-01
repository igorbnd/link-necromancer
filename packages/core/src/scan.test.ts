/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { LOREM, pageOf, probeOf } from './autopsy/fixtures.test-util.js';
import { NecroConfig, type NecroConfigInput } from './config/schema.js';
import { memFs } from './exhume/fake-fs.test-util.js';
import type { ProbeResult } from './model/types.js';
import type { Archive, HttpClient, Llm } from './providers/types.js';
import { scan, type ScanDeps } from './scan.js';

const PAGE = pageOf('Docs | Gravel', ['Intro'], LOREM);
const okProbe = (url: string): ProbeResult => probeOf({ docUrl: url, finalUrl: url, page: PAGE });
const archive: Archive = {
  nearest: async () => null,
  fetchSnapshot: async () => null,
};
const degraded = { llm: false, search: false, reasons: [] };
const md = (n: number) =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `d${String(i).padStart(2, '0')}.md`,
      `[x](https://a${i}.example/p)\n`,
    ]),
  );

function deps(
  over: Partial<ScanDeps> & { files?: Record<string, string>; http?: HttpClient } = {},
): ScanDeps {
  const { files, ...rest } = over;
  return {
    fs: memFs(files ?? { 'a.md': '[x](https://a.example/p) [y](https://b.example/q)\n' }),
    http: { get: async (u) => okProbe(u) },
    archive,
    ...rest,
  };
}
const run = (d: ScanDeps, config: NecroConfigInput = {}) =>
  scan(d, { config: NecroConfig.parse(config), degraded });

describe('scan', () => {
  it('reports every link with its verdict and counts', async () => {
    const r = await run(deps());
    expect(r.results.map((x) => [x.link.rawUrl, x.verdict])).toEqual([
      ['https://a.example/p', 'ALIVE'],
      ['https://b.example/q', 'ALIVE'],
    ]);
    expect(r.counts.ALIVE).toBe(2);
    expect(r.stats).toMatchObject({ linksFound: 2, linksProbed: 2 });
    expect(r.schemaVersion).toBe(1);
  });

  it('probes a document URL once, however many links share it', async () => {
    const gets: string[] = [];
    const http: HttpClient = { get: async (u) => (gets.push(u), okProbe(u)) };
    const r = await run(
      deps({
        http,
        files: {
          'a.md':
            '[a](https://a.example/p#one) [b](https://a.example/p#two)\n[c](https://a.example/p)\n',
        },
      }),
    );
    expect(gets).toEqual(['https://a.example/p']);
    expect(r.results).toHaveLength(3);
  });

  it('isolates a failing link: it is flagged, the run continues', async () => {
    const http: HttpClient = {
      get: async (u) => {
        if (u.includes('b.example')) throw new Error('boom');
        return okProbe(u);
      },
    };
    const r = await run(deps({ http }));
    const bad = r.results.find((x) => x.link.rawUrl.includes('b.example'))!;
    expect(bad).toMatchObject({
      verdict: 'UNRESOLVED',
      action: 'flag',
      needsHuman: true,
      error: { stage: 'probe', message: 'boom' },
    });
    expect(r.results.find((x) => x.link.rawUrl.includes('a.example'))!.verdict).toBe('ALIVE');
  });

  it('isolates a file that cannot be parsed', async () => {
    const r = await run(
      deps({ files: { 'ok.md': '[x](https://a.example/p)', 'bad.mdx': '<Unclosed' } }),
    );
    expect(r.results).toHaveLength(1);
    expect(r.fileErrors.map((e) => e.file)).toEqual(['bad.mdx']);
  });

  it('records an archive outage as a note on the link, not a failure', async () => {
    const dead: HttpClient = { get: async (u) => probeOf({ docUrl: u, ok: false, status: 404 }) };
    const down: Archive = {
      nearest: async () => {
        throw new Error('archive down');
      },
      fetchSnapshot: async () => null,
    };
    const r = await run(deps({ http: dead, archive: down }));
    expect(r.results[0]).toMatchObject({ verdict: 'UNRESOLVED', error: { stage: 'partial' } });
    expect(r.results[0]!.error!.message).toContain('archive down');
  });

  it('fails the run up front when the model IDs are wrong', async () => {
    const llm: Llm = {
      classify: async () => {
        throw new Error('unused');
      },
      verify: async () => {
        throw new Error('unused');
      },
      listModels: async () => [],
      ensureReady: async () => {
        throw new Error('Model ID not found: x');
      },
    };
    await expect(run(deps({ llm }))).rejects.toThrow('Model ID not found');
  });

  it('runs links concurrently, up to the limit', async () => {
    let active = 0;
    let peak = 0;
    const http: HttpClient = {
      get: async (u) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return okProbe(u);
      },
    };
    await scan(deps({ http, files: md(20) }), {
      config: NecroConfig.parse({}),
      degraded,
      concurrency: 4,
    });
    expect(peak).toBe(4);
  });

  it('keeps results in document order whatever the completion order', async () => {
    const http: HttpClient = {
      get: async (u) => {
        await new Promise((r) => setTimeout(r, u.includes('a0.') ? 20 : 1));
        return okProbe(u);
      },
    };
    const r = await run(deps({ http, files: md(5) }));
    expect(r.results.map((x) => x.link.file)).toEqual([
      'd00.md',
      'd01.md',
      'd02.md',
      'd03.md',
      'd04.md',
    ]);
  });

  it('skips extraction when links are passed in, reading no file', async () => {
    const first = await run(deps({ files: md(3) }));
    let reads = 0;
    const fs = {
      list: async () => ['d00.md'],
      read: async () => {
        reads++;
        return new Uint8Array();
      },
    };
    const r = await scan(
      { ...deps(), fs },
      { config: NecroConfig.parse({}), degraded, links: first.results.map((x) => x.link) },
    );
    expect(reads).toBe(0);
    expect(r.results.map((x) => x.link.rawUrl)).toEqual(first.results.map((x) => x.link.rawUrl));
  });

  it('spends nothing on resurrection for a link the probe could not judge', async () => {
    let archived = 0;
    const http: HttpClient = { get: async (u) => probeOf({ docUrl: u, ok: false, status: 403 }) };
    const counting: Archive = {
      nearest: async () => (archived++, null),
      fetchSnapshot: async () => null,
    };
    const r = await run(deps({ http, archive: counting }));
    expect(r.results.every((x) => x.verdict === 'UNRESOLVED' && x.needsHuman)).toBe(true);
    expect(archived).toBe(0);
  });

  describe('onlyUrls', () => {
    it('scans only the chosen URLs, whichever file they sit in', async () => {
      const gets: string[] = [];
      const http: HttpClient = { get: async (u) => (gets.push(u), okProbe(u)) };
      const r = await scan(deps({ http, files: md(5) }), {
        config: NecroConfig.parse({}),
        degraded,
        onlyUrls: new Set(['https://a1.example/p', 'https://a3.example/p']),
      });
      expect(gets.sort()).toEqual(['https://a1.example/p', 'https://a3.example/p']);
      expect(r.results.map((x) => x.link.file)).toEqual(['d01.md', 'd03.md']);
    });
    it('applies the link cap to the chosen URLs, not the whole repository', async () => {
      const r = await scan(deps({ files: md(6) }), {
        config: NecroConfig.parse({ limits: { maxLinks: 2 } }),
        degraded,
        onlyUrls: new Set(['https://a4.example/p', 'https://a5.example/p']),
      });
      expect(r.truncated).toBeUndefined();
      expect(r.results).toHaveLength(2);
    });
  });

  describe('limits (task 15.3)', () => {
    it('caps unique links, says so, and keeps the first in order', async () => {
      const r = await run(deps({ files: md(10) }), { limits: { maxLinks: 3 } });
      expect(r.truncated).toBe('max-links');
      expect(r.results.map((x) => x.link.file)).toEqual(['d00.md', 'd01.md', 'd02.md']);
      expect(r.stats.linksFound).toBe(10);
      expect(r.stats.linksProbed).toBe(3);
    });
    it('counts unique URLs, not links, against the cap', async () => {
      const r = await run(
        deps({
          files: {
            'a.md':
              '[a](https://x.example/p#1) [b](https://x.example/p#2) [c](https://y.example/q)',
          },
        }),
        { limits: { maxLinks: 2 } },
      );
      expect(r.truncated).toBeUndefined();
      expect(r.results).toHaveLength(3);
    });
    it('does not report truncation when the cap is not reached', async () => {
      expect(
        (await run(deps({ files: md(2) }), { limits: { maxLinks: 5 } })).truncated,
      ).toBeUndefined();
    });
    it('caps files', async () => {
      const r = await run(deps({ files: md(6) }), { limits: { maxFiles: 2 } });
      expect(r.truncated).toBe('max-files');
      expect(r.results).toHaveLength(2);
    });
    it('caps total bytes', async () => {
      const r = await run(deps({ files: md(6) }), { limits: { maxTotalBytes: 70 } });
      expect(r.truncated).toBe('max-bytes');
      expect(r.results.length).toBeLessThan(6);
    });
    it('stops starting links when the wall-clock budget runs out, finishing cleanly', async () => {
      let t = 0;
      const http: HttpClient = {
        get: async (u) => {
          t += 600;
          return okProbe(u);
        },
      };
      const r = await scan(
        { ...deps({ http, files: md(10) }), now: () => t },
        { config: NecroConfig.parse({ limits: { budgetMs: 2000 } }), degraded, concurrency: 1 },
      );
      expect(r.truncated).toBe('budget');
      expect(r.results.length).toBeGreaterThan(0);
      expect(r.results.length).toBeLessThan(10);
      expect(r.counts.ALIVE).toBe(r.results.length);
    });
  });

  it('passes the degraded description through to the report', async () => {
    const d = { llm: true, search: true, reasons: ['no keys'] };
    expect((await scan(deps(), { config: NecroConfig.parse({}), degraded: d })).degraded).toEqual(
      d,
    );
  });
});
