import type { ReactNode } from 'react';
import type { JobView } from './api.js';

const STAGES: readonly { id: string; label: string }[] = [
  { id: 'plan', label: 'Listing files and finding links' },
  { id: 'scan', label: 'Probing, autopsy, resurrection and verification' },
  { id: 'finalize', label: 'Writing the report' },
];

/** Stage-by-stage progress from polling (task 6.8). A reload loses nothing: the server holds the job. */
export function ProgressView({ view }: { readonly view: JobView }): ReactNode {
  const { job } = view;
  const current = STAGES.findIndex((s) => s.id === job.stage);
  return (
    <section aria-labelledby="progress-title" className="progress">
      <h2 id="progress-title">
        Raising the dead in {job.owner}/{job.repo}
      </h2>
      <ol aria-label="Scan stages">
        {STAGES.map((s, i) => {
          const state =
            job.status === 'done' || i < current ? 'done' : i === current ? 'active' : 'waiting';
          return (
            <li
              key={s.id}
              data-state={state}
              aria-current={state === 'active' ? 'step' : undefined}
            >
              <span aria-hidden="true">
                {state === 'done' ? '✔' : state === 'active' ? '…' : '·'}
              </span>{' '}
              {s.label}
              {s.id === 'scan' && state === 'active' && job.batches > 0
                ? ` (${job.batchesDone} of ${job.batches} batches)`
                : ''}
              <span className="visually-hidden"> — {state}</span>
            </li>
          );
        })}
      </ol>
      <p role="status" className="fine">
        You can reload this page. The scan keeps running and picks up where it was.
      </p>
    </section>
  );
}

/** A failed job names the stage that failed and offers a retry (task 6.9). */
export function FailureView({
  stage,
  message,
  onRetry,
}: {
  readonly stage: string;
  readonly message: string;
  readonly onRetry: () => void;
}): ReactNode {
  return (
    <section className="error" role="alert" aria-labelledby="failure-title">
      <h2 id="failure-title">The scan failed during “{stage}”</h2>
      <p>{message}</p>
      <p>Results from earlier stages, if any, were kept.</p>
      <button type="button" className="button primary" onClick={onRetry}>
        Try again
      </button>
    </section>
  );
}
