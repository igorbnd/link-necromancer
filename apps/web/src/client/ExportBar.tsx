import { toMarkdownReport, type JsonReport } from '@necro/core/report';
import { useState, type ReactNode } from 'react';
import { patchUrl, type JobReport } from './api.js';

/**
 * Downloads and copies (requirement 6). No generation logic lives here: the patch comes from the
 * server's core diff emitter, the Markdown from core's report renderer, the JSON is the report
 * itself. The recorded demo has no job behind it, so it offers only what needs no server.
 */
export function ExportBar({
  report,
  jobId,
}: {
  readonly report: JobReport;
  readonly jobId?: string;
}): ReactNode {
  const [copied, setCopied] = useState<string | null>(null);
  const hasFixes = report.summary.fixes > 0;

  const copyMarkdown = async (): Promise<void> => {
    // The renderer wants the config, which the API deliberately does not send; it does not read it.
    const md = toMarkdownReport(report as unknown as JsonReport);
    await navigator.clipboard.writeText(md);
    setCopied('Markdown report copied');
  };

  const downloadJson = (): void => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'necro-report.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <nav className="export" aria-label="Export">
      {jobId && hasFixes ? (
        <a className="button" href={patchUrl(jobId)} download="link-necromancer.patch">
          Download patch
        </a>
      ) : null}
      <button type="button" className="button" onClick={() => void copyMarkdown()}>
        Copy Markdown report
      </button>
      <button type="button" className="button" onClick={downloadJson}>
        Download JSON
      </button>
      {!jobId && hasFixes ? (
        <span className="hint">
          Run the CLI to apply these fixes: <code>npx necro fix --pr</code>
        </span>
      ) : null}
      <span role="status" className="visually-hidden">
        {copied ?? ''}
      </span>
    </nav>
  );
}
