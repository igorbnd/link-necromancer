/**
 * The palette, in one place, so the stylesheet and the contrast test read the same numbers
 * (task 7.3, WCAG AA: 4.5:1 for text, 3:1 for large text and UI borders).
 */
export const PALETTE = {
  bg: '#12141a',
  surface: '#1b1e27',
  surfaceRaised: '#242836',
  border: '#8a93a8',
  text: '#ecebf3',
  muted: '#b4b9c9',
  accent: '#9be7b4',
  accentInk: '#0c2415',
  alive: '#9be7b4',
  resurrected: '#c3b5ff',
  archived: '#8fd3ff',
  drifted: '#ffd27a',
  parked: '#ffb48a',
  soft404: '#d0d4e0',
  unresolved: '#ff9fb1',
  danger: '#ff9fb1',
} as const;

export type PaletteKey = keyof typeof PALETTE;

/** Pairs that carry text, with the minimum ratio each must reach. */
export const TEXT_PAIRS: readonly { fg: PaletteKey; bg: PaletteKey; min: number }[] = [
  { fg: 'text', bg: 'bg', min: 7 },
  { fg: 'text', bg: 'surface', min: 7 },
  { fg: 'text', bg: 'surfaceRaised', min: 4.5 },
  { fg: 'muted', bg: 'bg', min: 4.5 },
  { fg: 'muted', bg: 'surface', min: 4.5 },
  { fg: 'muted', bg: 'surfaceRaised', min: 4.5 },
  { fg: 'accentInk', bg: 'accent', min: 4.5 },
  { fg: 'alive', bg: 'surface', min: 4.5 },
  { fg: 'resurrected', bg: 'surface', min: 4.5 },
  { fg: 'archived', bg: 'surface', min: 4.5 },
  { fg: 'drifted', bg: 'surface', min: 4.5 },
  { fg: 'parked', bg: 'surface', min: 4.5 },
  { fg: 'soft404', bg: 'surface', min: 4.5 },
  { fg: 'unresolved', bg: 'surface', min: 4.5 },
  { fg: 'danger', bg: 'bg', min: 4.5 },
  // Borders and focus rings are UI components: 3:1 against what they sit on.
  { fg: 'border', bg: 'bg', min: 3 },
  { fg: 'border', bg: 'surface', min: 3 },
];

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function cssVariables(): string {
  return `:root{${Object.entries(PALETTE)
    .map(([k, v]) => `--${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${v}`)
    .join(';')}}`;
}
