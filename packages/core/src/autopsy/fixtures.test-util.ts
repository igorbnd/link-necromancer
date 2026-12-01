import type { LinkRef, PageContent, ProbeResult } from '../model/types.js';

export function pageOf(
  title: string | undefined,
  headings: string[],
  text: string,
  extra: Partial<PageContent> = {},
): PageContent {
  const t = text.replace(/\s+/g, ' ').trim();
  return {
    ...(title === undefined ? {} : { title }),
    headings,
    mainText: t,
    textLength: t.length,
    ...extra,
  };
}

export const linkOf = (over: Partial<LinkRef> = {}): LinkRef => ({
  id: 'l1',
  file: 'a.md',
  line: 1,
  column: 1,
  byteStart: 0,
  byteEnd: 10,
  rawUrl: 'https://a.example/docs/x',
  docUrl: 'https://a.example/docs/x',
  context: 'md-inline',
  ...over,
});

export const probeOf = (over: Partial<ProbeResult> = {}): ProbeResult => ({
  docUrl: 'https://a.example/docs/x',
  ok: true,
  status: 200,
  redirectChain: [],
  finalUrl: 'https://a.example/docs/x',
  bodyTruncated: false,
  elapsedMs: 1,
  fromCache: false,
  ...over,
});

export const LOREM =
  'Gravel is a static site toolkit that turns a folder of Markdown files into a fast website. ' +
  'Install it with your package manager, then run the init command to scaffold a project. ' +
  'The generated configuration file holds the site title, the content directory and the output directory. ' +
  'Run the build command to render every page, and run the serve command to preview the site locally.';
