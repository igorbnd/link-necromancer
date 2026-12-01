import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ExitCode, resolveExitCode, type RunOutcome } from './exit.js';

const base: RunOutcome = {
  configError: false,
  internalError: false,
  truncated: false,
  verdicts: ['DRIFTED'],
  failOn: [],
};

describe('resolveExitCode', () => {
  const rows: ReadonlyArray<readonly [string, Partial<RunOutcome>, ExitCode]> = [
    ['clean run, empty failOn (3.1, 3.2 default)', {}, ExitCode.Ok],
    ['failOn set but no match (3.1)', { failOn: ['UNRESOLVED'] }, ExitCode.Ok],
    ['failOn matched (3.2, 3.6)', { failOn: ['DRIFTED'] }, ExitCode.FailOnMatched],
    ['config error (3.3)', { configError: true }, ExitCode.ConfigError],
    ['internal error (3.4)', { internalError: true }, ExitCode.InternalError],
    ['truncated (3.5)', { truncated: true }, ExitCode.Truncated],
    ['truncated beats failOn', { truncated: true, failOn: ['DRIFTED'] }, ExitCode.Truncated],
    [
      'internal beats truncated',
      { internalError: true, truncated: true, failOn: ['DRIFTED'] },
      ExitCode.InternalError,
    ],
    [
      'config beats everything',
      { configError: true, internalError: true, truncated: true, failOn: ['DRIFTED'] },
      ExitCode.ConfigError,
    ],
  ];

  it.each(rows)('%s', (_name, patch, expected) => {
    expect(resolveExitCode({ ...base, ...patch })).toBe(expected);
  });

  it('uses the documented numeric values', () => {
    expect(ExitCode).toEqual({
      Ok: 0,
      FailOnMatched: 1,
      ConfigError: 2,
      InternalError: 3,
      Truncated: 4,
    });
  });

  it('property: result follows the strict precedence for any flag combination', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), (c, i, t, f) => {
        const code = resolveExitCode({
          configError: c,
          internalError: i,
          truncated: t,
          verdicts: ['DRIFTED'],
          failOn: f ? ['DRIFTED'] : [],
        });
        const expected = c
          ? ExitCode.ConfigError
          : i
            ? ExitCode.InternalError
            : t
              ? ExitCode.Truncated
              : f
                ? ExitCode.FailOnMatched
                : ExitCode.Ok;
        expect(code).toBe(expected);
      }),
    );
  });
});
