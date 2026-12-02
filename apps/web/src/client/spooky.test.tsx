import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { JsonLink } from '@necro/core/report';
import { HAUNTED_DEMO } from './demo.js';
import { Graveyard } from './Graveyard.js';
import { Headstone } from './Headstone.js';
import { GhostMark, Scenery } from './Scenery.js';

const css = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8');

/** CSS with every `@media (prefers-reduced-motion: no-preference) { ... }` block removed. */
function outsideMotionBlocks(source: string): string {
  let out = '';
  let i = 0;
  const marker = '@media (prefers-reduced-motion: no-preference)';
  for (;;) {
    const at = source.indexOf(marker, i);
    if (at === -1) return out + source.slice(i);
    out += source.slice(i, at);
    let depth = 0;
    let j = source.indexOf('{', at);
    for (; j < source.length; j++) {
      if (source[j] === '{') depth++;
      else if (source[j] === '}' && --depth === 0) break;
    }
    i = j + 1;
  }
}

describe('scenery', () => {
  const html = renderToStaticMarkup(<Scenery />);

  it('is hidden from assistive technology and holds nothing focusable', () => {
    expect(html.startsWith('<div class="scenery" aria-hidden="true">')).toBe(true);
    expect(html).not.toMatch(/<(a|button|input|select|textarea)\b|tabindex/);
    expect(html).toContain('focusable="false"');
  });

  it('draws the moon, stars, fog, hills and bats without any image file', () => {
    for (const c of ['moon', 'stars', 'fog-back', 'fog-front', 'hills', 'bats'])
      expect(html).toContain(c);
    expect(html).not.toMatch(/<img|https?:\/\//);
  });

  it('the ghost mark is decorative', () => {
    expect(renderToStaticMarkup(<GhostMark />)).toContain('aria-hidden="true"');
  });
});

describe('motion respects prefers-reduced-motion', () => {
  it.each(['spooky.css', 'styles.css', 'haunts.css'])(
    '%s declares no animation outside the no-preference block',
    (file) => {
      const rest = outsideMotionBlocks(css(file));
      // The one allowed mention is the reduce block switching everything off.
      const declarations = (rest.match(/animation(?:-name)?\s*:[^;]+;/g) ?? []).filter(
        (d) => !/:\s*none\b/.test(d),
      );
      expect(declarations).toEqual([]);
      expect(rest).not.toMatch(/@keyframes/);
    },
  );

  it('the reduce block switches every animation off', () => {
    expect(css('styles.css')).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*\s*\{\s*animation: none !important;/,
    );
  });

  it('the scenery steps aside in forced-colors mode', () => {
    expect(css('spooky.css')).toMatch(
      /@media \(forced-colors: active\)\s*\{\s*\.scenery\s*\{\s*display: none;/,
    );
  });
});

describe('graves settle one after another', () => {
  it('gives each headstone its position, capped so long lists do not lag', () => {
    const l = HAUNTED_DEMO.links[0] as JsonLink;
    expect(renderToStaticMarkup(<Headstone link={l} reducedMotion index={3} />)).toContain('--i:3');
    expect(renderToStaticMarkup(<Headstone link={l} reducedMotion index={40} />)).toContain(
      '--i:12',
    );
  });

  it('numbers the graves in the grid in order', () => {
    const html = renderToStaticMarkup(<Graveyard report={HAUNTED_DEMO} reducedMotion />);
    expect(html.match(/--i:\d+/g)?.slice(0, 3)).toEqual(['--i:0', '--i:1', '--i:2']);
  });

  it('the empty graveyard shows a lonely ghost', () => {
    const empty = { ...HAUNTED_DEMO, links: [] };
    const html = renderToStaticMarkup(<Graveyard report={empty} reducedMotion />);
    expect(html).toContain('ghost-lonely');
    expect(html).toContain('An empty graveyard');
  });
});
