/**
 * `--verbose` diagnostics (necro-cli requirements 3.4, 6.3): stage timings, cache hit and miss
 * counts, and stack traces for internal errors. Pure renderers; the caller sends the text to
 * stderr. Nothing here reads the environment, so there is no credential to print.
 */
import type { ProgressEvent } from './progress.js';

export interface StageTiming {
  readonly stage: string;
  readonly ms: number;
}

export interface StageTimer {
  readonly onEvent: (event: ProgressEvent) => void;
  readonly timings: () => readonly StageTiming[];
}

/** Times each stage from the progress stream: a stage lasts until the next stage or `finish`. */
export function createStageTimer(clock: () => number = () => performance.now()): StageTimer {
  const done: StageTiming[] = [];
  let current: { stage: string; start: number } | undefined;
  const close = (): void => {
    if (current) done.push({ stage: current.stage, ms: Math.round(clock() - current.start) });
    current = undefined;
  };
  return {
    onEvent(event) {
      if (event.kind === 'stage') {
        close();
        current = { stage: event.stage, start: clock() };
      } else if (event.kind === 'finish') close();
    },
    timings: () => {
      close();
      return done;
    },
  };
}

export function renderVerbose(input: {
  readonly timings: readonly StageTiming[];
  readonly cacheHits: number;
  readonly cacheMisses: number;
}): string {
  const lines = input.timings.map((t) => `necro: verbose: stage ${t.stage} ${t.ms}ms`);
  lines.push(`necro: verbose: cache hits=${input.cacheHits} misses=${input.cacheMisses}`);
  return `${lines.join('\n')}\n`;
}

/**
 * The text for an unexpected internal error (exit 3). The message always; the stack and the
 * `Error.cause` chain only under `--verbose` (3.4).
 */
export function describeInternalError(error: unknown, verbose: boolean): string {
  const message = error instanceof Error ? error.message : 'unknown';
  const lines = [`necro: internal error: ${message}`];
  if (verbose) {
    let current: unknown = error;
    const seen = new Set<unknown>();
    let depth = 0;
    while (current !== undefined && !seen.has(current) && depth < 8) {
      seen.add(current);
      const label = depth === 0 ? 'stack' : 'caused by';
      if (current instanceof Error) {
        lines.push(`necro: ${label}: ${current.stack ?? `${current.name}: ${current.message}`}`);
        current = current.cause;
      } else {
        lines.push(`necro: ${label}: ${typeof current === 'string' ? current : 'non-error value'}`);
        current = undefined;
      }
      depth++;
    }
  }
  return `${lines.join('\n')}\n`;
}
