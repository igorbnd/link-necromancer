/**
 * Regression from a user report (2 Dec): "Copy Markdown report does not work, does not generate an
 * md file". The button only wrote to the clipboard, showed its result to screen readers only, and
 * swallowed clipboard errors. Now there is a real download, and copying reports what happened.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAUNTED_DEMO } from './demo.js';
import {
  downloadText,
  ExportBar,
  JSON_FILENAME,
  MARKDOWN_FILENAME,
  markdownOf,
} from './ExportBar.js';

/** The minimum of a DOM that `downloadText` touches, recording what happens in order. */
function fakeDocument() {
  const events: string[] = [];
  const link = {
    href: '',
    download: '',
    rel: '',
    style: { display: '' },
    click: () => events.push('click'),
    remove: () => events.push('remove'),
  };
  const doc = {
    createElement: (tag: string) => (events.push(`create:${tag}`), link),
    body: { append: () => events.push('append') },
  } as unknown as Document;
  return { doc, link, events };
}

afterEach(() => vi.useRealTimers());

describe('the Markdown report', () => {
  it('is the full graveyard report for the demo', () => {
    const md = markdownOf(HAUNTED_DEMO);
    expect(md.startsWith('# Link graveyard')).toBe(true);
    expect(md).toContain('## Summary');
    expect(md).toContain('## Fixes (6)');
    expect(md).toContain('## Needs a human (3)');
    expect(md).toContain('Every function in this reference is stable across minor versions');
  });
});

describe('downloadText', () => {
  it('saves a named file: the link is attached before the click and removed after', async () => {
    const { doc, link, events } = fakeDocument();
    downloadText('# hi', MARKDOWN_FILENAME, 'text/markdown', doc);
    expect(link.download).toBe('GRAVEYARD.md');
    expect(link.href).toMatch(/^blob:/);
    expect(events).toEqual(['create:a', 'append', 'click', 'remove']);
    const blob = await (await fetch(link.href)).text();
    expect(blob).toBe('# hi');
  });

  it('does not free the file before the browser has started saving it', () => {
    vi.useFakeTimers();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    downloadText('x', JSON_FILENAME, 'application/json', fakeDocument().doc);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});

describe('ExportBar', () => {
  const html = renderToStaticMarkup(<ExportBar report={HAUNTED_DEMO} />);

  it('offers a Markdown download, a copy, and a JSON download', () => {
    expect(html).toContain('>Download Markdown</button>');
    expect(html).toContain('>Copy Markdown</button>');
    expect(html).toContain('>Download JSON</button>');
  });

  it('has a visible, polite status line for the result', () => {
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toMatch(/role="status"[^>]*visually-hidden/);
  });
});
