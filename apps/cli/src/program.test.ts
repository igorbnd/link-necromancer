import { describe, expect, it } from 'vitest';
import { ExitCode } from './exit.js';
import { run } from './program.js';

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) },
  };
}

describe('run', () => {
  it('returns Ok for --help and prints usage', async () => {
    const c = capture();
    expect(await run(['--help'], c.io)).toBe(ExitCode.Ok);
    expect(c.out.join('')).toContain('Usage: necro');
  });

  it('returns ConfigError for an unknown command', async () => {
    const c = capture();
    expect(await run(['nope'], c.io)).toBe(ExitCode.ConfigError);
  });
});

describe('process.exit confinement', () => {
  it('is only called from bin.ts', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    const dir = new URL('.', import.meta.url);
    const files = (await readdir(dir, { recursive: true })).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'bin.ts',
    );
    for (const f of files) {
      expect(await readFile(new URL(f, dir), 'utf8'), f).not.toMatch(/process\.exit\(/);
    }
  });
});
