import { describe, expect, it } from 'vitest';
import { extractMain } from './extract-main.js';

const page = (body: string, head = '<title>Page</title>') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe('extractMain', () => {
  it('takes the title, h1 to h3 in order, and the text', () => {
    const p = extractMain(
      page('<h1>One</h1><p>Hello <b>world</b></p><h2>Two</h2><h3>Three</h3><h4>No</h4>'),
    );
    expect(p.title).toBe('Page');
    expect(p.headings).toEqual(['One', 'Two', 'Three']);
    expect(p.mainText).toBe('One Hello world Two Three No');
    expect(p.textLength).toBe(p.mainText.length);
  });

  it('drops scripts, styles, nav, header, footer, aside, forms and svg', () => {
    const p = extractMain(
      page(
        '<header>HEAD</header><nav>NAV</nav><script>var x="SCRIPT"</script><style>.a{}</style>' +
          '<p>Body text</p><form><label>FORM</label></form><svg><title>SVG</title><text>SVGTEXT</text></svg>' +
          '<aside>ASIDE</aside><footer>FOOT</footer><noscript>NOSCRIPT</noscript>',
      ),
    );
    expect(p.mainText).toBe('Body text');
    expect(p.title).toBe('Page');
  });

  it('prefers <main> or <article> when it holds real content', () => {
    const long = 'Real content sentence. '.repeat(10);
    const p = extractMain(
      page(`<div>Sidebar noise</div><main><p>${long}</p></main><div>More noise</div>`),
    );
    expect(p.mainText).toBe(long.trim());
  });

  it('falls back to the whole body when <main> is tiny', () => {
    const p = extractMain(page('<div>Outside text</div><main>tiny</main>'));
    expect(p.mainText).toContain('Outside text');
  });

  it('decodes entities and collapses whitespace', () => {
    const p = extractMain(
      page('<p>Caf&eacute; &amp;\n\n   cr&egrave;me&nbsp;br&ucirc;l&eacute;e</p>'),
    );
    expect(p.mainText).toBe('Café & crème brûlée');
  });

  it('separates block elements with a space', () => {
    expect(extractMain(page('<p>a</p><p>b</p><div>c</div>li<br>d')).mainText).toBe('a b c li d');
  });

  it('caps main text at the limit', () => {
    const p = extractMain(page(`<p>${'x'.repeat(50_000)}</p>`));
    expect(p.mainText).toHaveLength(20_000);
    expect(extractMain(page(`<p>${'x'.repeat(500)}</p>`), { maxChars: 100 }).textLength).toBe(100);
  });

  it('handles malformed markup, empty input and a missing title', () => {
    const p = extractMain('<p>one<p>two<div><span>three</div></span>');
    expect(p.mainText).toBe('one two three');
    expect(p.title).toBeUndefined();
    expect(extractMain('')).toEqual({ headings: [], mainText: '', textLength: 0 });
  });

  it('keeps a heading and title with inline markup and ignores empty headings', () => {
    const p = extractMain(
      page('<h1> <em>Bold</em> title </h1><h2></h2>', '<title>  A\n B </title>'),
    );
    expect(p.headings).toEqual(['Bold title']);
    expect(p.title).toBe('A B');
  });
});

describe('extractMain link text', () => {
  it('counts characters inside links', () => {
    const p = extractMain(
      page('<p>Read <a href="/a">the guide</a> and <a href="/b">more</a>.</p>'),
    );
    expect(p.linkTextChars).toBe('the guide'.length + 'more'.length);
  });
  it('omits the field when there are no links', () => {
    expect(extractMain(page('<p>none</p>'))).not.toHaveProperty('linkTextChars');
  });
});
