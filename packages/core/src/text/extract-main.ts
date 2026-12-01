/**
 * HTML to `PageContent` (task 7.6): title, h1 to h3 headings, and boilerplate-stripped main text.
 *
 * Raw HTML never travels past this function. The text is what the autopsy compares, so
 * navigation, footers, scripts and forms are dropped, and `<main>` or `<article>` wins when the
 * page has one. Runtime-neutral: htmlparser2 has no Node dependency.
 */
import { Parser } from 'htmlparser2';
import type { PageContent } from '../model/types.js';

export const DEFAULT_MAX_MAIN_TEXT_CHARS = 20_000;

/** Elements whose whole subtree is not content. */
const SKIP = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'head',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  'iframe',
  'select',
  'button',
  'dialog',
]);
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const MAIN = new Set(['main', 'article']);
const HEADING = new Set(['h1', 'h2', 'h3']);
const BLOCK = new Set([
  'p',
  'div',
  'section',
  'li',
  'ul',
  'ol',
  'br',
  'tr',
  'table',
  'blockquote',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'dd',
  'dt',
  'dl',
  'figure',
  'figcaption',
]);

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function extractMain(html: string, options: { maxChars?: number } = {}): PageContent {
  const maxChars = options.maxChars ?? DEFAULT_MAX_MAIN_TEXT_CHARS;
  let title: string | undefined;
  let titleBuf: string | undefined;
  const headings: string[] = [];
  let headingBuf: string | undefined;
  const all: string[] = [];
  const inMain: string[] = [];
  let skipDepth = 0;
  let anchorDepth = 0;
  let linkChars = 0;
  let mainDepth = 0;
  const stack: string[] = [];

  const parser = new Parser(
    {
      onopentag(name) {
        if (VOID.has(name)) {
          if (name === 'br' && skipDepth === 0) {
            all.push(' ');
            if (mainDepth > 0) inMain.push(' ');
          }
          return;
        }
        stack.push(name);
        if (name === 'title' && title === undefined && !stack.includes('svg')) titleBuf = '';
        if (skipDepth > 0 || SKIP.has(name)) {
          // `<head>` holds the title, which is read below even though head is skipped.
          skipDepth++;
          return;
        }
        if (name === 'a') anchorDepth++;
        if (MAIN.has(name)) mainDepth++;
        if (HEADING.has(name)) headingBuf = '';
        if (BLOCK.has(name)) {
          all.push(' ');
          if (mainDepth > 0) inMain.push(' ');
        }
      },
      ontext(text) {
        if (titleBuf !== undefined) {
          titleBuf += text;
          return;
        }
        if (skipDepth > 0) return;
        all.push(text);
        if (mainDepth > 0) inMain.push(text);
        if (headingBuf !== undefined) headingBuf += text;
        if (anchorDepth > 0) linkChars += collapse(text).length;
      },
      onclosetag(name) {
        if (VOID.has(name)) return;
        // Tolerate unbalanced markup: only act when the closing tag matches the open element.
        const top = stack[stack.length - 1];
        if (top !== name) {
          const at = stack.lastIndexOf(name);
          if (at === -1) return;
          while (stack.length > at + 1) closeOne(stack.pop() as string);
        }
        closeOne(stack.pop() as string);
      },
    },
    { decodeEntities: true },
  );

  function closeOne(name: string): void {
    if (name === 'title' && titleBuf !== undefined) {
      const t = collapse(titleBuf);
      if (t) title = t;
      titleBuf = undefined;
    }
    if (skipDepth > 0) {
      skipDepth--;
      return;
    }
    if (name === 'a' && anchorDepth > 0) anchorDepth--;
    if (MAIN.has(name) && mainDepth > 0) mainDepth--;
    if (HEADING.has(name) && headingBuf !== undefined) {
      const h = collapse(headingBuf);
      if (h) headings.push(h);
      headingBuf = undefined;
    }
    if (BLOCK.has(name)) {
      all.push(' ');
      if (mainDepth > 0) inMain.push(' ');
    }
  }

  parser.write(html);
  parser.end();

  const mainText = collapse(inMain.join(''));
  const text = mainText.length >= 80 ? mainText : collapse(all.join(''));
  const capped = text.length > maxChars ? text.slice(0, maxChars) : text;
  return {
    ...(title !== undefined ? { title } : {}),
    headings,
    mainText: capped,
    textLength: capped.length,
    ...(linkChars > 0 ? { linkTextChars: Math.min(linkChars, capped.length) } : {}),
  };
}
