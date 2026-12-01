/**
 * Acceptance for necro-cli task 6.4: `necro scan` on the haunted repo prints every planted
 * verdict (both 200-OK zombies included) and exits 0.
 *
 * This drives `run()` exactly as a human would: the CLI's own provider builder, no injected
 * providers, no API keys, and replay reached only through `--config
 * fixtures/haunted-repo/necro.demo.json` (cacheMode replay over fixtures/cache). Every provider
 * underneath the cache is real, so a missing fixture would fail as a network attempt rather
 * than pass silently; `fetch` is replaced with one that fails the test if it is ever called.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  expected,
} from '../../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import { buildProviders } from '../providers.js';
import type { BuildProvidersOptions } from '../providers.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DEMO_CONFIG = join(ROOT, 'fixtures/haunted-repo/necro.demo.json');

/** The two planted zombies: they answer 200 OK, so only the autopsy can catch them. */
const ZOMBIES = ['parked', 'soft-404'];

let built: { dir: string; cleanup: () => void };
beforeAll(() => {
  built = buildHauntedRepo();
});
afterAll(() => built.cleanup());

const offlineFetch = (): never => {
  throw new Error('necro scan reached the network in replay mode');
};
/** The real builder, with only `fetch` swapped so a network attempt cannot go unnoticed. */
const realBuilderOffline = (o: BuildProvidersOptions) =>
  buildProviders({ ...o, fetch: offlineFetch });

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t) },
  };
}

async function scanHaunted(extra: string[]) {
  const c = capture();
  const code = await run(
    ['scan', built.dir, '--config', DEMO_CONFIG, '--no-color', '--quiet', ...extra],
    c.io,
    { env: {}, cwd: ROOT, buildProviders: realBuilderOffline },
  );
  return { code, out: c.out.join(''), err: c.err.join('') };
}

/** 1-based line of the first occurrence of rawUrl in the file, read from the built repo. */
function lineOf(file: string, rawUrl: string): number {
  const lines = readFileSync(join(built.dir, file), 'utf8').split('\n');
  const i = lines.findIndex((l) => l.includes(rawUrl));
  expect(i, `${rawUrl} not found in ${file}`).toBeGreaterThanOrEqual(0);
  return i + 1;
}

/** Splits the summary's grouped section into verdict -> its item lines. */
function sections(out: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of out.split('\n')) {
    const head = /^([A-Z_0-9]+) \(\d+\)$/.exec(line);
    if (head) {
      current = [];
      map.set(head[1]!, current);
    } else if (/^Evidence \(\d+\)$/.test(line)) {
      current = undefined;
    } else if (current && line.startsWith('  ')) {
      current.push(line);
    }
  }
  return map;
}

interface JsonLink {
  file: string;
  line: number;
  url: string;
  verdict: string;
  cause: string;
  probe?: { status?: number };
}

describe('necro scan fixtures/haunted-repo (replay, no keys)', () => {
  it('prints every planted verdict and cause at its file:line, zombies included, and exits 0', async () => {
    const { code, out, err } = await scanHaunted([]);
    expect(code).toBe(ExitCode.Ok);
    // Replay builds every provider, so this is not a degraded run and must not say it is.
    expect(err + out).not.toContain('DEGRADED MODE');

    const groups = sections(out);
    const counts = new Map<string, number>();
    for (const row of expected.links) {
      counts.set(row.verdict, (counts.get(row.verdict) ?? 0) + 1);
      const where = `${row.file}:${String(lineOf(row.file, row.rawUrl))}`;
      if (row.verdict === 'ALIVE') {
        // ALIVE links are counted, not listed: assert it is listed under no verdict.
        for (const items of groups.values()) {
          expect(items.some((l) => l.includes(row.rawUrl))).toBe(false);
        }
        continue;
      }
      const items = groups.get(row.verdict) ?? [];
      const item = items.find((l) => l.startsWith(`  ${where}  ${row.rawUrl}  `));
      expect(item, `${row.id}: no ${row.verdict} line for ${where}`).toBeDefined();
      expect(item).toContain(`[${row.cause}, `);
    }
    // The verdict table agrees with expected.json row for row, so nothing extra is reported.
    for (const [verdict, n] of counts) {
      expect(out).toMatch(new RegExp(`^  ${verdict} +${String(n)}$`, 'm'));
    }
    const total = [...groups.values()].reduce((s, items) => s + items.length, 0);
    expect(total).toBe(expected.links.filter((r) => r.verdict !== 'ALIVE').length);
    // A URL in a fenced code block is never reported.
    for (const n of expected.notExtracted) expect(out).not.toContain(n.rawUrl);
  });

  it('`--json -` report parses and matches expected.json, both zombies answering 200 OK', async () => {
    const { code, out, err } = await scanHaunted(['--json', '-']);
    expect(code).toBe(ExitCode.Ok);
    expect(err).toContain('Verdict summary');
    const report = JSON.parse(out) as { links: JsonLink[] };
    expect(report.links).toHaveLength(expected.links.length);
    for (const row of expected.links) {
      const link = report.links.find((l) => l.file === row.file && l.url === row.rawUrl);
      expect(link, row.id).toBeDefined();
      expect({ id: row.id, verdict: link!.verdict, cause: link!.cause }).toEqual({
        id: row.id,
        verdict: row.verdict,
        cause: row.cause,
      });
      expect(link!.line).toBe(lineOf(row.file, row.rawUrl));
    }
    for (const id of ZOMBIES) {
      const row = expected.links.find((r) => r.id === id)!;
      const link = report.links.find((l) => l.file === row.file && l.url === row.rawUrl)!;
      expect(link.probe?.status, `${id} should be a 200-OK zombie`).toBe(200);
      expect(['PARKED', 'SOFT_404']).toContain(link.cause);
    }
  });
});
