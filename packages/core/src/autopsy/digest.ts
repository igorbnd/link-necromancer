import type { PageContent } from '../model/types.js';
import type { PageDigest } from '../providers/types.js';

/** Characters of main text a model sees per page for classification. */
export const CLASSIFY_EXCERPT_CHARS = 1500;

/** A page reduced to what a model needs. Optional fields are omitted, never `undefined`. */
export function digestOf(
  url: string,
  page: PageContent,
  excerptChars = CLASSIFY_EXCERPT_CHARS,
): PageDigest {
  return {
    url,
    ...(page.title === undefined ? {} : { title: page.title }),
    headings: page.headings,
    excerpt: page.mainText.slice(0, excerptChars),
  };
}
