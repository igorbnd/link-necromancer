import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeFileSystem } from '@necro/core/node';
import type { Archive, HttpClient } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';
import { resolveReportTargets, validateTargets } from '../report-files.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'necro-out-'));
  await writeFile(join(dir, 'README.md'), '[x](https://dead.example.com/a)\n');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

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

const capture = () => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t) },
  };
};

describe('necro scan output', () => {
  it('prints the verdict summary to stdout and writes default report files into cwd', async () => {
    const c = capture();
    const code = await run(['scan', dir, '--json', '--markdown', '--no-color'], c.io, {
      env: {},
      cwd: dir,
      buildProviders: failing,
    });
    expect(code).toBe(ExitCode.Ok);
    expect(c.out.join('')).toContain('Verdict summary');
    const json = JSON.parse(await readFile(join(dir, 'necro-report.json'), 'utf8')) as {
      links: unknown[];
    };
    expect(json.links).toHaveLength(1);
    expect(await readFile(join(dir, 'GRAVEYARD.md'), 'utf8')).toContain('# Link graveyard');
  });

  it('writes to an explicit path, creating parent directories', async () => {
    const c = capture();
    await run(['scan', dir, '--json', 'out/r.json'], c.io, {
      env: {},
      cwd: dir,
      buildProviders: failing,
    });
    expect(JSON.parse(await readFile(join(dir, 'out', 'r.json'), 'utf8'))).toHaveProperty('links');
  });

  it('`--json -` puts only the report on stdout and human output on stderr', async () => {
    const c = capture();
    const code = await run(['scan', dir, '--json', '-'], c.io, {
      env: {},
      cwd: dir,
      buildProviders: failing,
    });
    expect(code).toBe(ExitCode.Ok);
    expect(JSON.parse(c.out.join(''))).toHaveProperty('schemaVersion');
    expect(c.err.join('')).toContain('Verdict summary');
  });

  it('refuses both reports on stdout', async () => {
    const c = capture();
    const code = await run(['scan', dir, '--json', '-', '--markdown', '-'], c.io, {
      env: {},
      cwd: dir,
      buildProviders: failing,
    });
    expect(code).toBe(ExitCode.ConfigError);
    expect(c.out).toEqual([]);
  });

  it('exits 2 when a report cannot be written', async () => {
    const c = capture();
    const code = await run(['scan', dir, '--json', 'README.md/x.json'], c.io, {
      env: {},
      cwd: dir,
      buildProviders: failing,
    });
    expect(code).toBe(ExitCode.ConfigError);
    expect(c.err.join('')).toContain('cannot write');
  });

  it('maps bare flags to defaults', () => {
    expect(resolveReportTargets({ json: true, markdown: '-' })).toEqual({
      json: 'necro-report.json',
      markdown: '-',
    });
    expect(validateTargets({ json: '-', markdown: '-' })).toBeDefined();
  });
});
