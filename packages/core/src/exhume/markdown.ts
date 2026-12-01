/**
 * Markdown and MDX link extraction (requirements 1.3 to 1.5).
 *
 * The parse is an mdast tree, and the walk visits only node types that carry links. `code` and
 * `inlineCode` are never visited, so a URL inside a code block is not reported by construction.
 *
 * mdast gives a decoded destination string and the node's source range, not the destination's
 * span. For each link the extractor scans the node's source to find the destination bytes
 * exactly as written (requirement 1.3), so a fix rewrites only those bytes.
 */
import type { Definition, Link, Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { LinkContext } from '../model/types.js';
import { buildOffsetIndex } from './offsets.js';

/** A link before it is filtered, normalized and given an id. Offsets are bytes in the file. */
export interface RawLink {
  readonly line: number;
  readonly column: number;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly rawUrl: string;
  readonly linkText?: string;
  /** Text of the nearest heading above the link, for search queries when nothing else is known. */
  readonly enclosingHeading?: string;
  readonly context: LinkContext;
}

const WS = /\s/;

/**
 * Locate a link destination starting at `from` in `src`: skips whitespace, then reads either
 * `<...>` or a bare destination with balanced parentheses and backslash escapes.
 * Returns the span of the URL itself, excluding any angle brackets.
 */
export function scanDestination(
  src: string,
  from: number,
): { start: number; end: number } | undefined {
  let i = from;
  while (i < src.length && WS.test(src[i] as string)) i++;
  if (src[i] === '<') {
    const start = i + 1;
    for (let j = start; j < src.length; j++) {
      const c = src[j];
      if (c === '\\') j++;
      else if (c === '>') return { start, end: j };
      else if (c === '\n') return undefined;
    }
    return undefined;
  }
  const start = i;
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i] as string;
    if (c === '\\') i++;
    else if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) break;
      depth--;
    } else if (WS.test(c)) break;
  }
  return i > start ? { start, end: i } : undefined;
}

function textOf(node: Nodes): string {
  if ('value' in node && typeof node.value === 'string' && node.type !== 'html') return node.value;
  if ('children' in node) return (node.children as Nodes[]).map(textOf).join('');
  if (node.type === 'image') return node.alt ?? '';
  return '';
}

function locate(
  node: Link | Definition,
  src: string,
): { start: number; end: number; context: LinkContext } | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return undefined;
  const raw = src.slice(start, end);
  if (node.type === 'definition') {
    // `[label]: <dest> "title"`. The label may contain escaped brackets.
    let i = 1;
    while (i < raw.length && raw[i] !== ']') i += raw[i] === '\\' ? 2 : 1;
    if (raw[i + 1] !== ':') return undefined;
    const d = scanDestination(raw, i + 2);
    return d && { start: start + d.start, end: start + d.end, context: 'md-reference' };
  }
  if (raw.startsWith('<')) {
    // Autolink `<https://example.com>`. The URL sits between the brackets.
    return raw.endsWith('>') && raw.length > 2
      ? { start: start + 1, end: end - 1, context: 'md-autolink' }
      : undefined;
  }
  if (raw.startsWith('[')) {
    // Inline link. The text's closing bracket follows its last child, or sits at +1 when empty.
    const last = node.children[node.children.length - 1];
    let i = last?.position?.end.offset ?? start + 1;
    while (i < end && src[i] !== ']') i += src[i] === '\\' ? 2 : 1;
    if (src[i] !== ']' || src[i + 1] !== '(') return undefined;
    const d = scanDestination(src, i + 2);
    return d && d.end <= end ? { start: d.start, end: d.end, context: 'md-inline' } : undefined;
  }
  // GFM literal autolink: the node's source is the URL. `www.` forms carry no scheme and are skipped.
  return /^https?:\/\//i.test(raw) ? { start, end, context: 'md-bare' } : undefined;
}

/** Extract links from `text` (BOM already removed). `byteBase` is the BOM's byte length. */
export function extractMarkdownLinks(
  text: string,
  options: { mdx: boolean; byteBase: number },
): RawLink[] {
  const processor = unified().use(remarkParse).use(remarkGfm);
  if (options.mdx) processor.use(remarkMdx);
  const tree = processor.parse(text);
  const index = buildOffsetIndex(text, options.byteBase);
  const out: RawLink[] = [];

  // `[text][id]` carries the text; the definition `[id]: url` carries the URL. Link text for a
  // definition is the text of the first reference that uses it.
  const referenceText = new Map<string, string>();
  const collect = (node: Nodes): void => {
    if (node.type === 'code' || node.type === 'inlineCode') return;
    if (node.type === 'linkReference' && !referenceText.has(node.identifier)) {
      const t = textOf(node).trim();
      if (t) referenceText.set(node.identifier, t);
    }
    if ('children' in node) for (const child of node.children) collect(child);
  };
  collect(tree);

  let heading: string | undefined;
  const visit = (node: Nodes): void => {
    // Never descend into code. This is what requirement 1.5 rests on.
    if (node.type === 'code' || node.type === 'inlineCode') return;
    if (node.type === 'heading') {
      const t = textOf(node).trim();
      if (t) heading = t;
    }
    if (node.type === 'link' || node.type === 'definition') {
      const span = locate(node, text);
      if (span) {
        // Only an inline link has text of its own. For an autolink or bare URL the "text" is
        // the URL, which says nothing a search could use.
        const linkText =
          span.context === 'md-inline'
            ? textOf(node).trim()
            : span.context === 'md-reference'
              ? referenceText.get((node as Definition).identifier)
              : undefined;
        const pos = index.position(span.start);
        out.push({
          line: pos.line,
          column: pos.column,
          byteStart: index.toByte(span.start),
          byteEnd: index.toByte(span.end),
          rawUrl: text.slice(span.start, span.end),
          ...(linkText ? { linkText } : {}),
          ...(heading ? { enclosingHeading: heading } : {}),
          context: span.context,
        });
      }
    }
    if ('children' in node) for (const child of node.children) visit(child);
  };
  visit(tree);
  return out;
}
