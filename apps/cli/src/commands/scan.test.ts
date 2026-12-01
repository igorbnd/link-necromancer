import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeFileSystem } from '@necro/core/node';
import type { Archive, HttpClient, RunReport } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';

const io = { stdout: () => undefined, stderr: () => undefined };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necro-scan-'));
  await writeFile(join(dir, 'README.md'), '[x](https://dead.example.com/a)\r\n');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

// Providers that fail every call: the link must become a result, not abort the run.
const failing = (o: BuildProvidersOptions) => ({
  deps: {
    fs: nodeFileSystem(o.root),
    http: { get: () => Promise.reject(new Error('offline')) } as unknown as HttpClient,
    archive: {
      nearest: () => Promise.reject(new Error('offline')),
      fetchSnapshot: () => Promise.reject(new Error('offline')),
    } as unknown as Archive,
  },
  cache: undefined as never,
});

describe('necro scan', () => {
  it('scans the given path, leaves the tree untouched, and exits 0', async () => {
    const before = await readFile(join(dir, 'README.md'));
    let report: RunReport | undefined;
    const code = await run(['scan', dir, '--cache', 'replay'], io, {
      env: {},
      buildProviders: failing,
      onReport: (r) => (report = r),
    });
    expect(code).toBe(ExitCode.Ok);
    expect(report?.results).toHaveLength(1);
    expect(report?.root).toBe(dir);
    expect(await readFile(join(dir, 'README.md'))).toEqual(before);
    expect(await readdir(dir)).toEqual(['README.md']);
  });

  it('defaults the path to the working directory (1.7)', async () => {
    let report: RunReport | undefined;
    await run(['scan'], io, {
      env: {},
      cwd: dir,
      buildProviders: failing,
      onReport: (r) => (report = r),
    });
    expect(report?.root).toBe(dir);
  });

  it('exits 1 when a --fail-on verdict is present via env, 4 when truncated', async () => {
    await writeFile(join(dir, 'b.md'), '[y](https://dead.example.com/b)\n');
    const common = { buildProviders: failing };
    expect(await run(['scan', dir], io, { ...common, env: { NECRO_FAIL_ON: 'UNRESOLVED' } })).toBe(
      ExitCode.FailOnMatched,
    );
    expect(await run(['scan', dir, '--max-links', '1'], io, { ...common, env: {} })).toBe(
      ExitCode.Truncated,
    );
  });

  it('exits 2 for a missing directory and for an out-of-range flag', async () => {
    expect(await run(['scan', join(dir, 'nope')], io, { env: {} })).toBe(ExitCode.ConfigError);
    expect(await run(['scan', dir, '--threshold', '2'], io, { env: {} })).toBe(
      ExitCode.ConfigError,
    );
  });
});

describe('scan structural safety', () => {
  it('does not import fix code or derive edits', async () => {
    const src = await readFile(new URL('./scan.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/collectEdits|from '\.\.\/fix\/|writeFile\(|applyEdits/);
  });
});
