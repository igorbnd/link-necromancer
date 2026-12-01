/**
 * Degraded-mode notice (necro-cli requirement 2.7).
 *
 * Pure: takes the `DegradedMode` that core derived from the resolved config and credentials and
 * returns text, or an empty string when nothing is degraded. The reasons already name the missing
 * credential variable and the capability lost; this module only makes them prominent. It receives
 * variable names and prose, never credential values.
 */
import type { DegradedMode } from '@necro/core';

export interface DegradedNoticeOptions {
  readonly color: boolean;
}

const YELLOW = '\u001b[33m';
const BOLD = '\u001b[1m';
const RESET = '\u001b[0m';

export function renderDegradedNotice(
  degraded: DegradedMode,
  options: DegradedNoticeOptions = { color: false },
): string {
  if (degraded.reasons.length === 0) return '';
  const style = (s: string): string => (options.color ? `${BOLD}${YELLOW}${s}${RESET}` : s);
  const lines = [
    style('!! DEGRADED MODE: this run has reduced capability !!'),
    ...degraded.reasons.map((reason) => `   - ${reason}`),
  ];
  return lines.join('\n');
}
