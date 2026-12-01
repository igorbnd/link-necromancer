import type { DegradedMode } from '@necro/core/report';
import type { ReactNode } from 'react';

/** States degraded mode, naming what was missing (requirement 4.7). A silent degradation looks authoritative. */
export function DegradedNotice({ degraded }: { readonly degraded: DegradedMode }): ReactNode {
  if (!degraded.llm && !degraded.search) return null;
  return (
    <aside className="notice notice-degraded" role="note" aria-label="Degraded mode">
      <strong>Degraded mode.</strong>{' '}
      {degraded.llm
        ? 'No language model was available, so no live replacement could be proven with quoted evidence. Suggestions are listed for a human to check. '
        : ''}
      {degraded.search
        ? 'Web search was unavailable, so candidates come only from redirects and the archive. '
        : ''}
      {degraded.reasons.length > 0 ? (
        <span className="reasons">{degraded.reasons.join(' ')}</span>
      ) : null}
    </aside>
  );
}

/** Says why the scan covers less than the whole repository (requirement 7.3). Completed verdicts stay usable. */
export function PartialNotice({
  reasons,
  complete,
}: {
  readonly reasons: readonly string[];
  readonly complete: boolean;
}): ReactNode {
  if (reasons.length === 0 && complete) return null;
  return (
    <aside className="notice notice-partial" role="note" aria-label="Partial scan">
      <strong>{complete ? 'Partial scan.' : 'Scan in progress.'}</strong> {reasons.join(' ')}
      {reasons.length > 0 ? ' Every verdict shown is complete and usable.' : ''}
    </aside>
  );
}
