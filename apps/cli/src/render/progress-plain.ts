/**
 * Plain line-oriented progress for non-TTY output (necro-cli requirement 2.2).
 * One line per stage change and per progress step. Never emits ANSI or carriage returns.
 */
import type { ProgressEvent, ProgressRenderer, Writer } from './progress.js';

export function createPlainProgress(write: Writer): ProgressRenderer {
  return {
    onEvent(event: ProgressEvent): void {
      switch (event.kind) {
        case 'stage':
          write(`${event.stage}\n`);
          break;
        case 'progress':
          write(`${event.stage}: ${event.done}/${event.total}\n`);
          break;
        case 'finish':
          write('done\n');
          break;
      }
    },
    close: () => undefined,
  };
}
