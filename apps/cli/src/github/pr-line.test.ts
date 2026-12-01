import { describe, expect, it } from 'vitest';
import { renderPrLine, safePrUrl } from './pr-line.js';

const URL_OK = 'https://github.com/o/r/pull/9';

describe('renderPrLine (requirement 4.10)', () => {
  it.each([
    ['created', 'Opened pull request #9: https://github.com/o/r/pull/9\n'],
    ['updated', 'Updated pull request #9: https://github.com/o/r/pull/9\n'],
    ['unchanged', 'Pull request unchanged #9: https://github.com/o/r/pull/9\n'],
  ] as const)('%s prints one clean line', (action, expected) => {
    const line = renderPrLine({ action, number: 9, url: URL_OK });
    expect(line).toBe(expected);
    expect(line.trimEnd().split('\n')).toHaveLength(1);
  });

  it.each([
    ['http scheme', 'http://github.com/o/r/pull/9'],
    ['other host', 'https://evil.example/o/r/pull/9'],
    ['lookalike host', 'https://github.com.evil.example/o/r/pull/9'],
    ['credentials', 'https://user:pw@github.com/o/r/pull/9'],
    ['newline', 'https://github.com/o/r/pull/9\nInjected line'],
    ['space', 'https://github.com/o/r/pull/9 x'],
    ['port', 'https://github.com:444/o/r/pull/9'],
    ['not a URL', 'nonsense'],
    ['empty', ''],
    ['non-string', 42],
    ['undefined', undefined],
  ])('rejects %s: prints number and note, no URL', (_name, url) => {
    const line = renderPrLine({ action: 'created', number: 9, url });
    expect(line).toMatch(/^Opened pull request #9 \(.+\)\n$/);
    expect(line).not.toContain('https://');
    expect(line.trimEnd().split('\n')).toHaveLength(1);
  });

  it('rejects a URL containing the token', () => {
    expect(safePrUrl('https://github.com/o/r/pull/9?t=sekret', 'sekret')).toBeUndefined();
    expect(safePrUrl(URL_OK, 'sekret')).toBe(URL_OK);
  });
});
