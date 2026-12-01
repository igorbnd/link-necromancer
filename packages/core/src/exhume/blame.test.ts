/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { blameFile, parseBlamePorcelain } from './blame.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

const sample = [
  `${A} 1 1 2`,
  'author Ann',
  'author-time 1552348800',
  'author-tz +0000',
  'summary first',
  'filename README.md',
  '\t# Title',
  `${A} 2 2`,
  '\tsecond line',
  `${B} 3 3 1`,
  'author Bob',
  'author-time 1700000000',
  'previous ' + A + ' README.md',
  'filename README.md',
  '\t' + A + ' 9 9 looks like a header',
  `${ZERO} 4 4 1`,
  'author Not Committed Yet',
  'author-time 1800000000',
  'filename README.md',
  '\tuncommitted',
  '',
].join('\n');

describe('parseBlamePorcelain', () => {
  const lines = parseBlamePorcelain(sample);
  it('dates the first line of a group', () => {
    expect(lines.get(1)).toEqual({ addedAt: '2019-03-12T00:00:00.000Z', commit: A });
  });
  it('reuses the commit data on later lines of the same commit', () => {
    expect(lines.get(2)).toEqual({ addedAt: '2019-03-12T00:00:00.000Z', commit: A });
  });
  it('is not fooled by file content that looks like a header', () => {
    expect(lines.get(3)).toEqual({ addedAt: '2023-11-14T22:13:20.000Z', commit: B });
    expect(lines.has(9)).toBe(false);
  });
  it('leaves uncommitted lines undated', () => {
    expect(lines.has(4)).toBe(false);
  });
});

describe('blameFile', () => {
  const base = { isShallow: async () => false, changedFiles: async () => undefined };
  it('returns undefined when blame is unavailable', async () => {
    expect(
      await blameFile({ ...base, blamePorcelain: async () => undefined }, 'x.md'),
    ).toBeUndefined();
  });
  it('returns undefined when blame throws', async () => {
    const git = {
      ...base,
      blamePorcelain: async () => {
        throw new Error('boom');
      },
    };
    expect(await blameFile(git, 'x.md')).toBeUndefined();
  });
});
