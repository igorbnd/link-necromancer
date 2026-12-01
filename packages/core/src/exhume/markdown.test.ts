import { describe, expect, it } from 'vitest';
import { extractMarkdownLinks, scanDestination } from './markdown.js';

const extract = (text: string, mdx = false) => extractMarkdownLinks(text, { mdx, byteBase: 0 });
const urls = (text: string, mdx = false) => extract(text, mdx).map((l) => l.rawUrl);

describe('scanDestination', () => {
  it.each([
    ['(a)', 1, 'a'],
    ['( <a b> "t")', 1, 'a b'],
    ['(a(b)c "t")', 1, 'a(b)c'],
    ['(a\\)b)', 1, 'a\\)b'],
    ['(\n  a\n  "t")', 1, 'a'],
  ])('%j', (src, from, expected) => {
    const d = scanDestination(src, from);
    expect(d && src.slice(d.start, d.end)).toBe(expected);
  });
  it('returns undefined for an empty destination', () => {
    expect(scanDestination('()', 1)).toBeUndefined();
  });
});

describe('extractMarkdownLinks', () => {
  it('spans only the URL of an inline link, not brackets or title', () => {
    const text = 'See [the **docs**](https://a.example/x#y "A title") now';
    const [l] = extract(text);
    expect(l).toMatchObject({
      rawUrl: 'https://a.example/x#y',
      context: 'md-inline',
      linkText: 'the docs',
      line: 1,
    });
    expect(text.slice(l!.byteStart, l!.byteEnd)).toBe('https://a.example/x#y');
  });

  it('handles empty link text and nested brackets in text', () => {
    expect(urls('[](https://a.example/1) [a [b] c](https://a.example/2)')).toEqual([
      'https://a.example/1',
      'https://a.example/2',
    ]);
  });

  it('finds angle-bracket destinations without the brackets', () => {
    expect(urls('[x](<https://a.example/a b>)')).toEqual(['https://a.example/a b']);
  });

  it('finds reference definitions', () => {
    const [l] = extract('[x][ref]\n\n[ref]: https://a.example/r "t"\n');
    expect(l).toMatchObject({
      rawUrl: 'https://a.example/r',
      context: 'md-reference',
      line: 3,
      linkText: 'x',
    });
  });

  it('finds autolinks and bare URLs', () => {
    const got = extract(
      '<https://a.example/auto> and https://a.example/bare. And www.skip.example',
    );
    expect(got.map((l) => [l.rawUrl, l.context])).toEqual([
      ['https://a.example/auto', 'md-autolink'],
      ['https://a.example/bare', 'md-bare'],
    ]);
  });

  it('keeps the raw URL exactly as written, escapes and entities included', () => {
    expect(urls('[x](https://a.example/a\\_b?x=1&amp;y=2)')).toEqual([
      'https://a.example/a\\_b?x=1&amp;y=2',
    ]);
  });

  it('never reports a URL in fenced, indented or inline code', () => {
    const text = [
      '```',
      'https://fenced.example/a',
      '```',
      '',
      '    https://indented.example/a',
      '',
      '`https://inline.example/a` and ``[x](https://inline2.example/a)``',
      '',
      '~~~md',
      '[x](https://tilde.example/a)',
      '~~~',
    ].join('\n');
    expect(urls(text)).toEqual([]);
  });

  it('ignores URLs in HTML comments', () => {
    expect(urls('<!-- [x](https://c.example/a) -->')).toEqual([]);
  });

  it('computes byte offsets after multibyte text, on CRLF files', () => {
    const text = 'é日😀 intro\r\nsecond [x](https://a.example/z)\r\n';
    const [l] = extract(text);
    const bytes = new TextEncoder().encode(text);
    expect(new TextDecoder().decode(bytes.subarray(l!.byteStart, l!.byteEnd))).toBe(
      'https://a.example/z',
    );
    expect(l).toMatchObject({ line: 2, column: 12 });
  });

  it('extracts from MDX and rejects invalid MDX', () => {
    expect(urls('# Hi\n\n[x](https://a.example/m)', true)).toEqual(['https://a.example/m']);
    expect(() => extract('<Unclosed', true)).toThrow();
  });
  it('gives autolinks and bare URLs no link text, and records the enclosing heading', () => {
    const got = extract(
      '# Intro\n\n<https://a.example/a> https://a.example/b\n\n## Deep *one*\n\n[t](https://a.example/c)',
    );
    expect(got.map((l) => [l.linkText, l.enclosingHeading])).toEqual([
      [undefined, 'Intro'],
      [undefined, 'Intro'],
      ['t', 'Deep one'],
    ]);
  });

  it("takes a definition's link text from the reference that uses it", () => {
    const [l] = extract('# H\n\nSee [Gravel Forum][forum].\n\n[forum]: https://a.example/f\n');
    expect(l).toMatchObject({ linkText: 'Gravel Forum', context: 'md-reference' });
    expect(extract('[unused]: https://a.example/f')[0]).not.toHaveProperty('linkText');
  });
});
