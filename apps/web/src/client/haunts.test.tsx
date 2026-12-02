import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Haunts } from './Haunts.js';
import { REPO_URL, SiteHeader } from './SiteHeader.js';

const haunts = readFileSync(fileURLToPath(new URL('./haunts.css', import.meta.url)), 'utf8');
const MOTION = '@media (prefers-reduced-motion: no-preference)';
const [atRest = '', inMotion = ''] = haunts.split(MOTION);

describe('things flying around', () => {
  const html = renderToStaticMarkup(<Haunts />);

  it('has ghosts, a flock of bats, spiders, jack-o-lanterns and a witch', () => {
    expect(html.match(/class="haunt-ghost"/g)).toHaveLength(3);
    expect(html.match(/class="haunt-bat"/g)).toHaveLength(6);
    expect(html.match(/class="haunt-spider"/g)).toHaveLength(3);
    expect(html.match(/class="haunt-pumpkin"/g)).toHaveLength(3);
    expect(html).toContain('class="haunt-witch"');
  });

  it('is decoration only: hidden from assistive technology, nothing focusable, no images or requests', () => {
    expect(html.startsWith('<div class="haunts" aria-hidden="true">')).toBe(true);
    expect(html).not.toMatch(/<(a|button|input|select|textarea)\b|tabindex|<img|https?:\/\//);
  });

  it.each(['.haunt-ghost', '.haunt-bat', '.haunt-spider', '.haunt-pumpkin', '.haunt-witch'])(
    '%s has a resting place on screen, so reduced motion shows a still scene',
    (sel) => {
      const escaped = sel.replace('.', '\\.');
      expect(atRest).toMatch(new RegExp(`${escaped}\\s*\\{[^}]*\\b(left|right)\\s*:`));
    },
  );

  it('animates only transform, translate, scale and opacity, so nothing triggers layout', () => {
    const frames = [...inMotion.matchAll(/@keyframes [a-z-]+\s*\{([\s\S]*?)\n {2}\}/g)].map(
      (m) => m[1] ?? '',
    );
    expect(frames.length).toBeGreaterThanOrEqual(8);
    for (const body of frames) {
      const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
      for (const p of props) expect(['transform', 'translate', 'scale', 'opacity']).toContain(p);
    }
  });

  it('keeps all three pumpkins on small screens, sized to fit (regression: the right one was hidden)', () => {
    const small =
      haunts.split('@media (max-width: 40rem)')[1]?.split('@media (forced-colors')[0] ?? '';
    const hiddenRule = small.split('display: none')[0] ?? '';
    expect(hiddenRule).not.toContain('haunt-pumpkin');
    expect(small).toMatch(/\.haunt-pumpkin\s*\{[^}]*max-width: 8vw/);
  });

  it('steps aside in forced-colors mode', () => {
    expect(haunts).toMatch(
      /@media \(forced-colors: active\)\s*\{\s*\.haunts\s*\{\s*display: none;/,
    );
  });
});

describe('the way home', () => {
  const html = renderToStaticMarkup(<SiteHeader />);

  it('makes the title a link to the home page', () => {
    expect(html).toContain(
      '<h1><a href="/" class="home-link" aria-label="Link Necromancer, home">',
    );
  });

  it('has a labelled site nav with Home, the haunted demo and the GitHub repository', () => {
    expect(html).toContain('<nav aria-label="Site" class="site-nav">');
    expect(html).toContain('<a href="/">Home</a>');
    expect(html).toContain('<a href="/?demo">Haunted demo</a>');
    expect(html).toContain(`href="${REPO_URL}"`);
    expect(REPO_URL).toBe('https://github.com/igorbnd/link-necromancer');
  });
});
