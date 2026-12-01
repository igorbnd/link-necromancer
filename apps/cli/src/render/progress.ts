/**
 * Progress events and renderer selection (necro-cli requirements 2.1, 2.2, 2.5).
 *
 * Both renderers consume the same event stream, so nothing branches inside the pipeline. Every
 * renderer writes through an injected `write`, which is how the caller sends progress to stderr
 * when a report goes to stdout (`--json -`).
 */
import { createPlainProgress } from './progress-plain.js';
import { createTtyProgress } from './progress-tty.js';

/** What a renderer needs to know about a run. Core's emitter maps onto this shape. */
export type ProgressEvent =
  | { readonly kind: 'stage'; readonly stage: string }
  | {
      readonly kind: 'progress';
      readonly stage: string;
      readonly done: number;
      readonly total: number;
    }
  | { readonly kind: 'finish' };

export interface ProgressRenderer {
  readonly onEvent: (event: ProgressEvent) => void;
  /** Leaves the terminal clean. Safe to call more than once. */
  readonly close: () => void;
}

export type Writer = (text: string) => void;

export const noopProgress: ProgressRenderer = { onEvent: () => undefined, close: () => undefined };

export interface SelectProgressOptions {
  /** `process.stdout.isTTY` of the process. */
  readonly isTTY: boolean;
  readonly quiet: boolean;
  readonly write: Writer;
}

/** TTY and not quiet: live. Not a TTY: plain lines. Quiet: nothing. */
export function selectProgress(options: SelectProgressOptions): ProgressRenderer {
  if (options.quiet) return noopProgress;
  return options.isTTY ? createTtyProgress(options.write) : createPlainProgress(options.write);
}

export interface ProgressWriterOptions {
  /** The `--json` / `--markdown` destination, if given. `-` means stdout. */
  readonly reportTargets: readonly (string | undefined)[];
  readonly stdout: Writer;
  readonly stderr: Writer;
}

/** Progress goes to stderr whenever any report is written to stdout, so the report stays parseable. */
export function progressWriter(options: ProgressWriterOptions): Writer {
  return options.reportTargets.includes('-') ? options.stderr : options.stdout;
}
