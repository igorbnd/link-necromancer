import type { ReactNode } from 'react';

/**
 * The night behind the graveyard: a moon, stars, drifting fog, a hill line with bare trees and
 * crooked crosses, and a few bats. Pure decoration in inline SVG and CSS, so it costs no request
 * and no image file. It is hidden from assistive technology, takes no pointer events and holds no
 * focusable element. Its motion lives in CSS under `prefers-reduced-motion: no-preference`.
 */
export function Scenery(): ReactNode {
  return (
    <div className="scenery" aria-hidden="true">
      <div className="stars" />
      <div className="moon" />
      <svg
        className="bats"
        viewBox="0 0 300 80"
        preserveAspectRatio="xMidYMid meet"
        focusable="false"
      >
        {[
          { x: 40, y: 30, s: 1, d: 'a' },
          { x: 120, y: 12, s: 0.7, d: 'b' },
          { x: 210, y: 40, s: 0.85, d: 'c' },
        ].map((b) => (
          <g
            key={b.d}
            className={`bat bat-${b.d}`}
            transform={`translate(${b.x} ${b.y}) scale(${b.s})`}
          >
            <path d="M0 6 C4 0 8 0 10 5 C11 2 13 2 14 5 C16 0 20 0 24 6 C20 4 18 7 16 9 C14 7 13 8 12 10 C11 8 10 7 8 9 C6 7 4 4 0 6 Z" />
          </g>
        ))}
      </svg>
      <div className="fog fog-back" />
      <svg className="hills" viewBox="0 0 1200 160" preserveAspectRatio="none" focusable="false">
        <path
          className="hill-far"
          d="M0 110 C150 70 300 95 450 80 C600 65 750 100 900 75 C1020 58 1120 80 1200 70 L1200 160 L0 160 Z"
        />
        <path
          className="hill-near"
          d="M0 130 C200 105 380 125 560 112 C760 98 940 128 1200 108 L1200 160 L0 160 Z"
        />
        {/* A bare tree on the far hill. */}
        <path
          className="tree"
          d="M1015 74 L1018 30 M1018 48 L1004 34 M1018 40 L1034 26 M1017 58 L1030 50 M1004 34 L998 30 M1034 26 L1040 20"
        />
        {/* Crooked crosses and stones on the near hill. */}
        <path className="cross" d="M140 116 L140 96 M132 103 L148 102" />
        <path className="cross" d="M330 118 L333 100 M326 106 L340 107" />
        <path className="stone" d="M610 110 L610 96 Q618 88 626 96 L626 110 Z" />
        <path className="stone" d="M820 116 L820 104 Q827 97 834 104 L834 116 Z" />
        <path className="cross" d="M1100 108 L1098 88 M1090 95 L1106 94" />
      </svg>
      <div className="fog fog-front" />
    </div>
  );
}

/** A small ghost for the header and the empty graveyard. */
export function GhostMark({ className }: { readonly className?: string }): ReactNode {
  return (
    <svg
      className={className ?? 'ghost-mark'}
      viewBox="0 0 40 48"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M20 2 C9 2 4 10 4 20 L4 44 L10 39 L15 45 L20 39 L25 45 L30 39 L36 44 L36 20 C36 10 31 2 20 2 Z" />
      <circle cx="14" cy="20" r="3" className="ghost-eye" />
      <circle cx="26" cy="20" r="3" className="ghost-eye" />
      <ellipse cx="20" cy="30" rx="3" ry="4" className="ghost-eye" />
    </svg>
  );
}
