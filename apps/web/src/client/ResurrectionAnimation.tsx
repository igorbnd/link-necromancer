import { useState, type ReactNode } from 'react';

/**
 * The one memorable moment: a ghost rises from its grave when a resurrected card is first
 * revealed (requirement 5.1). It plays once, with a visible replay control.
 *
 * Under reduced motion the ghost is simply shown in its final state and the replay control is
 * not rendered (requirement 5.2). The animation is decoration: nothing is conveyed by movement.
 */
export function ResurrectionAnimation({
  reducedMotion,
  children,
}: {
  readonly reducedMotion: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const [run, setRun] = useState(0);
  return (
    <span className="resurrection">
      <span
        key={run}
        className={reducedMotion ? 'ghost ghost-still' : 'ghost ghost-rise'}
        aria-hidden="true"
      >
        {children}
      </span>
      {!reducedMotion && (
        <button
          type="button"
          className="replay"
          onClick={() => setRun((n) => n + 1)}
          aria-label="Replay the resurrection animation"
        >
          ↻ Replay
        </button>
      )}
    </span>
  );
}
