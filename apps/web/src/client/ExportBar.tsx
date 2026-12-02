import { toMarkdownReport, type JsonReport } from '@necro/core/report';
import { useState, type ReactNode } from 'react';
import { patchUrl, type JobReport } from './api.js';
import { CLI_FIX_PR, CLI_GUIDE_URL } from './cli.js';

/**
 * Downloads and copies (requirement 6). No generation logic lives here: the patch comes from the
 * server's core diff emitter, the Markdown from core's report renderer, the JSON is the report
 * itself. The recorded demo has no job behind it, so it offers only what needs no server.
 */

export const MARKDOWN_FILENAME = 'GRAVEYARD.md';
export const JSON_FILENAME = 'necro-report.json';

/** The renderer wants the config, which the API deliberately does not send; it does not read it. */
export function markdownOf(report: JobReport): string {
  return toMarkdownReport(report as unknown as JsonReport);
}

/**
 * Save `text` as a file. The link is attached to the document before the click (Firefox ignores a
 * click on a detached link) and the object URL is released only after the browser has had time to
 * start the download (revoking it at once can cancel the download in Safari and Firefox).
 */
export function downloadText(
  text: string,
  filename: string,
  type: string,
  doc: Document = document,
): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

type Status = { readonly kind: 'ok' | 'error'; readonly text: string } | null;

export function ExportBar({
  report,
  jobId,
}: {
  readonly report: JobReport;
  readonly jobId?: string;
}): ReactNode {
  const [status, setStatus] = useState<Status>(null);
  const hasFixes = report.summary.fixes > 0;

  const downloadMarkdown = (): void => {
    downloadText(markdownOf(report), MARKDOWN_FILENAME, 'text/markdown;charset=utf-8');
    setStatus({ kind: 'ok', text: `Saved ${MARKDOWN_FILENAME}.` });
  };

  const copyMarkdown = async (): Promise<void> => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(markdownOf(report));
      setStatus({ kind: 'ok', text: 'Markdown report copied to the clipboard.' });
    } catch {
      // Clipboard access can be refused (permissions, an insecure page, an old browser).
      setStatus({
        kind: 'error',
        text: 'The browser did not allow copying. Use “Download Markdown” instead.',
      });
    }
  };

  const downloadJson = (): void => {
    downloadText(JSON.stringify(report, null, 2), JSON_FILENAME, 'application/json');
    setStatus({ kind: 'ok', text: `Saved ${JSON_FILENAME}.` });
  };

  return (
    <nav className="export" aria-label="Export">
      {jobId && hasFixes ? (
        <a className="button" href={patchUrl(jobId)} download="link-necromancer.patch">
          Download patch
        </a>
      ) : null}
      <button type="button" className="button" onClick={downloadMarkdown}>
        Download Markdown
      </button>
      <button type="button" className="button" onClick={() => void copyMarkdown()}>
        Copy Markdown
      </button>
      <button type="button" className="button" onClick={downloadJson}>
        Download JSON
      </button>
      {!jobId && hasFixes ? (
        <span className="hint">
          To apply these fixes and open a pull request, run the command-line tool:{' '}
          <code>{CLI_FIX_PR}</code>.{' '}
          <a href={CLI_GUIDE_URL} rel="noreferrer noopener">
            How to set it up
          </a>
        </span>
      ) : null}
      <span
        role="status"
        aria-live="polite"
        className={status ? `export-status export-status-${status.kind}` : 'export-status'}
      >
        {status?.text ?? ''}
      </span>
    </nav>
  );
}
