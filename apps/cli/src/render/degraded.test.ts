import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nodeFileSystem } from '@necro/core/node';
import type { Archive, HttpClient } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import type { BuildProvidersOptions } from '../providers.js';
import { renderDegradedNotice } from './degraded.js';

describe('renderDegradedNotice', () => {
  it('is empty when nothing is degraded', () => {
    expect(renderDegradedNotice({ llm: false, search: false, reasons: [] })).toBe('');
  });

  it('names each reason under a prominent heading, with no ANSI when color is off', () => {
    const text = renderDegradedNotice({
      llm: true,
      search: true,
      reasons: ['NEBIUS_API_KEY is not set: heuristics only.', 'TAVILY_API_KEY is not set.'],
    });
    expect(text).toContain('DEGRADED MODE');
    expect(text).toContain('NEBIUS_API_KEY');
    expect(text).toContain('TAVILY_API_KEY');
    expect(text).not.toContain('\u001b[');
  });

  it('adds ANSI only when color is on', () => {
    const d = { llm: true, search: false, reasons: ['x'] };
    expect(renderDegradedNotice(d, { color: true })).toContain('\u001b[');
  });
});

describe('necro scan degraded notice', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'necro-deg-'));
    await writeFile(join(dir, 'README.md'), '[x](https://dead.example.com/a)\n');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const offline = (o: BuildProvidersOptions) => ({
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

  const go = async (args: string[], env: Record<string, string>) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(
      args,
      { stdout: (t) => void out.push(t), stderr: (t) => void err.push(t) },
      { env, cwd: dir, buildProviders: offline },
    );
    return { code, out: out.join(''), err: err.join('') };
  };

  it('completes with no keys and names both missing credentials on stdout', async () => {
    const r = await go(['scan', dir, '--no-color'], {});
    expect(r.code).toBe(ExitCode.Ok);
    expect(r.out).toContain('DEGRADED MODE');
    expect(r.out).toContain('NEBIUS_API_KEY');
    expect(r.out).toContain('TAVILY_API_KEY');
  });

  it('moves the notice to stderr when a report goes to stdout', async () => {
    const r = await go(['scan', dir, '--json', '-'], {});
    expect(r.code).toBe(ExitCode.Ok);
    expect(r.err).toContain('DEGRADED MODE');
    expect(r.out).not.toContain('DEGRADED');
    expect(JSON.parse(r.out) as unknown).toHaveProperty('schemaVersion');
  });

  it('prints the notice under --quiet and never prints a key value', async () => {
    const secret = 'sk-secret-value-123';
    const r = await go(['scan', dir, '--quiet', '--no-color'], { TAVILY_API_KEY: secret });
    expect(r.out).toContain('NEBIUS_API_KEY');
    expect(r.out).not.toContain('TAVILY_API_KEY is not set');
    expect(r.out + r.err).not.toContain(secret);
  });
});
