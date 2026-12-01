import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { progressWriter, selectProgress } from './progress.js';
import type { ProgressEvent } from './progress.js';

const events: ProgressEvent[] = [
  { kind: 'stage', stage: 'probe' },
  { kind: 'progress', stage: 'probe', done: 1, total: 4 },
  { kind: 'finish' },
];

function run(isTTY: boolean, quiet: boolean, evs: readonly ProgressEvent[] = events): string {
  let out = '';
  const r = selectProgress({ isTTY, quiet, write: (t) => (out += t) });
  for (const e of evs) r.onEvent(e);
  r.close();
  return out;
}

describe('selectProgress', () => {
  it('plain: one line per event, counts shown, no ANSI or CR', () => {
    const out = run(false, false);
    expect(out).toBe('probe\nprobe: 1/4\ndone\n');
  });

  it('tty: rewrites one line with stage and done/total, and clears at the end', () => {
    const out = run(true, false);
    expect(out).toContain('probe 1/4');
    expect(out).toContain('\u001b[2K');
    expect(out.endsWith('\r\u001b[2K')).toBe(true);
  });

  it('quiet writes nothing in either mode', () => {
    expect(run(true, true)).toBe('');
    expect(run(false, true)).toBe('');
  });

  it('tty close is idempotent and ignores later events', () => {
    let out = '';
    const r = selectProgress({ isTTY: true, quiet: false, write: (t) => (out += t) });
    r.onEvent({ kind: 'stage', stage: 'x' });
    r.close();
    const len = out.length;
    r.close();
    r.onEvent({ kind: 'stage', stage: 'y' });
    expect(out.length).toBe(len);
  });

  it('property: plain output never contains ESC or CR', () => {
    const ev = fc.oneof(
      fc.record({ kind: fc.constant('stage' as const), stage: fc.string() }),
      fc.record({
        kind: fc.constant('progress' as const),
        stage: fc.constantFrom('probe', 'autopsy', 'verify'),
        done: fc.nat(),
        total: fc.nat(),
      }),
      fc.constant({ kind: 'finish' as const }),
    );
    fc.assert(
      fc.property(fc.array(ev), (evs) => {
        const out = run(false, false, evs);
        expect(out).not.toContain('\u001b');
        expect(out).not.toContain('\r');
      }),
    );
  });
});

describe('progressWriter', () => {
  const stdout = (): void => undefined;
  const stderr = (): void => undefined;

  it('uses stderr when any report goes to stdout', () => {
    expect(progressWriter({ reportTargets: ['-', undefined], stdout, stderr })).toBe(stderr);
    expect(progressWriter({ reportTargets: [undefined, '-'], stdout, stderr })).toBe(stderr);
  });

  it('uses stdout otherwise', () => {
    expect(progressWriter({ reportTargets: ['r.json', undefined], stdout, stderr })).toBe(stdout);
  });
});
