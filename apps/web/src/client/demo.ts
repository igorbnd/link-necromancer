/**
 * The recorded haunted-repo report, bundled into the page. "Try the haunted demo" loads it with
 * no API call, so the demo works when live providers fail or a cap is hit.
 */
import recorded from '../../../../fixtures/reports/haunted/necro-report.json' with { type: 'json' };
import type { JobReport } from './api.js';

const { config: _config, ...rest } = recorded as unknown as Record<string, unknown> & {
  config?: unknown;
};
void _config;

export const HAUNTED_DEMO: JobReport = {
  ...(rest as unknown as Omit<JobReport, 'complete' | 'repo'>),
  complete: true,
  repo: { owner: 'gravel-demo', name: 'haunted-repo', ref: 'main', sha: 'recorded' },
};
