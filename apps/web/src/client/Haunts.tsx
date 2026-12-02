import type { CSSProperties, ReactNode } from 'react';

/**
 * Things that fly, dangle and flicker around the page: ghosts drifting across, a flock of bats,
 * spiders on their threads, jack-o'-lanterns on the hill, and a witch who crosses the moon now and
 * then. Pure decoration: hidden from assistive technology, never focusable, never under the
 * pointer, and behind every piece of content. Each item has a resting position on screen, so with
 * reduced motion the scene is complete and still; the movement exists only in CSS under
 * `prefers-reduced-motion: no-preference`.
 *
 * Only `transform` and `opacity` animate, so the browser composites them without layout work.
 */

type Vars = CSSProperties & Record<`--${string}`, string | number>;

const GHOSTS: readonly { top: string; size: string; dur: string; delay: string; rest: string }[] = [
  { top: '24vh', size: '3.2rem', dur: '38s', delay: '-4s', rest: '66vw' },
  { top: '46vh', size: '2.4rem', dur: '52s', delay: '-30s', rest: '78vw' },
  { top: '66vh', size: '2.8rem', dur: '44s', delay: '-18s', rest: '86vw' },
];

const BATS: readonly { top: string; size: string; dur: string; delay: string; rest: string }[] = [
  { top: '12vh', size: '2.2rem', dur: '17s', delay: '-2s', rest: '30vw' },
  { top: '16vh', size: '1.6rem', dur: '17s', delay: '-2.6s', rest: '34vw' },
  { top: '9vh', size: '1.3rem', dur: '17s', delay: '-3.1s', rest: '37vw' },
  { top: '34vh', size: '1.8rem', dur: '23s', delay: '-11s', rest: '62vw' },
  { top: '38vh', size: '1.2rem', dur: '23s', delay: '-11.7s', rest: '65vw' },
  { top: '58vh', size: '1.5rem', dur: '29s', delay: '-20s', rest: '20vw' },
];

const SPIDERS: readonly { left: string; drop: string; dur: string; delay: string }[] = [
  { left: '4vw', drop: '22vh', dur: '7s', delay: '0s' },
  { left: '91vw', drop: '34vh', dur: '9s', delay: '-3s' },
  { left: '57vw', drop: '12vh', dur: '11s', delay: '-6s' },
];

const PUMPKINS: readonly { left: string; size: string; delay: string }[] = [
  { left: '7vw', size: '2.6rem', delay: '0s' },
  { left: '47vw', size: '2rem', delay: '-1.3s' },
  { left: '86vw', size: '2.8rem', delay: '-0.6s' },
];

export function Haunts(): ReactNode {
  return (
    <div className="haunts" aria-hidden="true">
      {GHOSTS.map((g, i) => (
        <span
          key={`g${i}`}
          className="haunt-ghost"
          style={
            {
              '--top': g.top,
              '--size': g.size,
              '--dur': g.dur,
              '--delay': g.delay,
              '--rest': g.rest,
            } as Vars
          }
        >
          <svg viewBox="0 0 40 48" focusable="false">
            <path d="M20 2 C9 2 4 10 4 20 L4 44 L10 39 L15 45 L20 39 L25 45 L30 39 L36 44 L36 20 C36 10 31 2 20 2 Z" />
            <circle cx="14" cy="20" r="3" className="haunt-eye" />
            <circle cx="26" cy="20" r="3" className="haunt-eye" />
            <ellipse cx="20" cy="30" rx="2.5" ry="3.5" className="haunt-eye" />
          </svg>
        </span>
      ))}

      {BATS.map((b, i) => (
        <span
          key={`b${i}`}
          className="haunt-bat"
          style={
            {
              '--top': b.top,
              '--size': b.size,
              '--dur': b.dur,
              '--delay': b.delay,
              '--rest': b.rest,
            } as Vars
          }
        >
          <svg viewBox="0 0 24 12" focusable="false">
            <path
              className="haunt-wings"
              d="M0 6 C4 0 8 0 10 5 C11 2 13 2 14 5 C16 0 20 0 24 6 C20 4 18 7 16 9 C14 7 13 8 12 10 C11 8 10 7 8 9 C6 7 4 4 0 6 Z"
            />
          </svg>
        </span>
      ))}

      {SPIDERS.map((s, i) => (
        <span
          key={`s${i}`}
          className="haunt-spider"
          style={{ '--left': s.left, '--drop': s.drop, '--dur': s.dur, '--delay': s.delay } as Vars}
        >
          <span className="thread" />
          <svg viewBox="0 0 32 28" focusable="false">
            <g className="legs">
              <path d="M10 12 L2 4 M10 14 L0 13 M10 16 L2 24 M12 18 L6 27" />
              <path d="M22 12 L30 4 M22 14 L32 13 M22 16 L30 24 M20 18 L26 27" />
            </g>
            <ellipse cx="16" cy="15" rx="7" ry="8" />
            <circle cx="16" cy="6" r="4" />
            <circle cx="14.5" cy="5.5" r="0.9" className="spider-eye" />
            <circle cx="17.5" cy="5.5" r="0.9" className="spider-eye" />
          </svg>
        </span>
      ))}

      {PUMPKINS.map((p, i) => (
        <span
          key={`p${i}`}
          className="haunt-pumpkin"
          style={{ '--left': p.left, '--size': p.size, '--delay': p.delay } as Vars}
        >
          <svg viewBox="0 0 40 36" focusable="false">
            <path className="stem" d="M19 6 C19 2 21 0 24 1 C22 2 21 4 21 6 Z" />
            <ellipse cx="12" cy="21" rx="10" ry="13" className="rind" />
            <ellipse cx="28" cy="21" rx="10" ry="13" className="rind" />
            <ellipse cx="20" cy="21" rx="10" ry="14" className="rind rind-mid" />
            <path
              className="face"
              d="M11 16 L15 12 L17 18 Z M29 16 L25 12 L23 18 Z M10 24 L13 27 L16 24 L20 28 L24 24 L27 27 L30 24 L28 30 L12 30 Z"
            />
          </svg>
        </span>
      ))}

      <span className="haunt-witch">
        <svg viewBox="0 0 120 60" focusable="false">
          {/* Broom. */}
          <path d="M8 40 L92 30" className="broom" />
          <path d="M92 30 L114 22 L118 34 L94 36 Z" className="bristles" />
          {/* Cloak and body. */}
          <path d="M40 38 C42 24 52 18 60 20 C66 22 68 30 66 37 Z" />
          <path d="M44 36 C36 42 30 50 34 54 C40 50 46 44 52 38 Z" />
          {/* Head and hat. */}
          <circle cx="58" cy="16" r="5" />
          <path d="M48 12 L74 10 L60 7 L62 -6 L54 6 Z" />
        </svg>
      </span>
    </div>
  );
}
