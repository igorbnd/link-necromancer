import { Command } from 'commander';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addFixFlags,
  addSharedFlags,
  collectVerdicts,
  FlagError,
  flagsToConfigOptions,
  parseFixFlags,
  parseSharedFlags,
  parseUnitInterval,
} from './flags.js';

function parse(args: readonly string[], fix = false): Record<string, unknown> {
  const cmd = new Command('x')
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} });
  addSharedFlags(cmd);
  if (fix) addFixFlags(cmd);
  cmd.argument('[path]').action(() => {});
  cmd.parse([...args], { from: 'user' });
  return cmd.opts();
}

describe('shared flags', () => {
  it('parses every shared flag', () => {
    const raw = parse([
      '--config',
      'c.json',
      '--threshold',
      '0.9',
      '--changed-only',
      'main',
      '--max-links',
      '50',
      '--budget',
      '30',
      '--include',
      'a/**',
      'b/**',
      '--exclude',
      'c/**',
      '--code-comments',
      '--cache',
      'replay',
      '--concurrency',
      '4',
      '--json',
      '--markdown',
      'out.md',
      '--quiet',
      '--verbose',
      '--no-color',
    ]);
    expect(parseSharedFlags(raw)).toEqual({
      config: 'c.json',
      threshold: 0.9,
      changedOnly: 'main',
      maxLinks: 50,
      budget: 30,
      include: ['a/**', 'b/**'],
      exclude: ['c/**'],
      codeComments: true,
      cache: 'replay',
      concurrency: 4,
      json: true,
      markdown: 'out.md',
      quiet: true,
      verbose: true,
      color: false,
    });
  });

  it('defaults booleans and leaves unpassed flags absent', () => {
    expect(parseSharedFlags(parse([]))).toEqual({ quiet: false, verbose: false, color: true });
  });

  it('treats bare --changed-only as true and --json - as the stdout marker', () => {
    const flags = parseSharedFlags(parse(['--changed-only', '--json', '-']));
    expect(flags.changedOnly).toBe(true);
    expect(flags.json).toBe('-');
  });

  it.each([
    [['--threshold', '1.5']],
    [['--threshold', 'abc']],
    [['--max-links', '0']],
    [['--max-links', '2.5']],
    [['--budget', '-3']],
    [['--concurrency', 'x']],
    [['--cache', 'sometimes']],
  ])('rejects %j with a commander error', (args) => {
    expect(() => parse(args)).toThrow();
  });

  it('maps passed flags onto config options and omits the rest', () => {
    expect(flagsToConfigOptions(parseSharedFlags(parse([])))).toEqual({});
    const opts = flagsToConfigOptions(
      parseSharedFlags(
        parse([
          '--threshold',
          '0.9',
          '--budget',
          '30',
          '--max-links',
          '5',
          '--cache',
          'off',
          '--concurrency',
          '3',
          '--include',
          'x',
          '--code-comments',
        ]),
      ),
    );
    expect(opts).toEqual({
      verify: { confidenceThreshold: 0.9 },
      probe: { globalConcurrency: 3 },
      cacheMode: 'off',
      limits: { maxLinks: 5, budgetMs: 30_000 },
      extraction: { include: ['x'], codeComments: true },
    });
  });

  it('throws FlagError for an invalid option bag', () => {
    expect(() => parseSharedFlags({ threshold: 2 })).toThrow(FlagError);
  });
});

describe('collectVerdicts', () => {
  it('accepts spaces and commas, and rejects anything outside the vocabulary', () => {
    expect(collectVerdicts('ARCHIVED,PARKED', ['DRIFTED'])).toEqual([
      'DRIFTED',
      'ARCHIVED',
      'PARKED',
    ]);
    expect(() => collectVerdicts('archived', undefined)).toThrow(/unknown verdict/);
    expect(() => collectVerdicts('ALIVE,NOPE', undefined)).toThrow(/NOPE/);
  });
  it('maps to config failOn only when passed', () => {
    expect(flagsToConfigOptions(parseSharedFlags({})).failOn).toBeUndefined();
    expect(flagsToConfigOptions(parseSharedFlags({ failOn: ['PARKED', 'PARKED'] })).failOn).toEqual(
      ['PARKED'],
    );
  });
});
describe('fix-only flags', () => {
  it('parses dry-run, pr, branch, base, pr-title, patch and allow-dirty', () => {
    const raw = parse(
      [
        '--dry-run',
        '--pr',
        '--branch',
        'b',
        '--base',
        'main',
        '--pr-title',
        'T',
        '--patch',
        'p.diff',
        '--allow-dirty',
      ],
      true,
    );
    expect(parseFixFlags(raw)).toMatchObject({
      dryRun: true,
      pr: true,
      branch: 'b',
      base: 'main',
      prTitle: 'T',
      patch: 'p.diff',
      allowDirty: true,
    });
  });

  it('defaults fix booleans to false', () => {
    expect(parseFixFlags(parse([], true))).toMatchObject({
      dryRun: false,
      pr: false,
      allowDirty: false,
    });
  });

  it('is not registered on scan', () => {
    expect(() => parse(['--dry-run'])).toThrow();
  });
});

describe('parseUnitInterval (property)', () => {
  // **Validates: Requirements 1.3**
  it('accepts exactly the numbers in [0, 1]', () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true, min: -3, max: 3 }), (n) => {
        const inRange = n >= 0 && n <= 1;
        if (inRange) expect(parseUnitInterval(String(n))).toEqual(Number(String(n)));
        else expect(() => parseUnitInterval(String(n))).toThrow();
      }),
    );
  });
});
