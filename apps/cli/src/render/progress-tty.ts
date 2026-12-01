/**
 * Live progress for a TTY (necro-cli requirement 2.1): one line rewritten in place, showing the
 * current stage and completed-over-total link counts. No dependencies; erases the line with
 * `CR` + `ESC[2K`.
 */
import type { ProgressEvent, ProgressRenderer, Writer } from './progress.js';

const ERASE_LINE = '\r\u001b[2K';

export function createTtyProgress(write: Writer): ProgressRenderer {
  let dirty = false;
  let closed = false;

  const draw = (text: string): void => {
    write(`${ERASE_LINE}${text}`);
    dirty = true;
  };
  const clear = (): void => {
    if (!dirty) return;
    write(`${ERASE_LINE}`);
    dirty = false;
  };

  return {
    onEvent(event: ProgressEvent): void {
      if (closed) return;
      switch (event.kind) {
        case 'stage':
          draw(`${event.stage}…`);
          break;
        case 'progress':
          draw(`${event.stage} ${event.done}/${event.total}`);
          break;
        case 'finish':
          clear();
          break;
      }
    },
    close(): void {
      if (closed) return;
      clear();
      closed = true;
    },
  };
}
