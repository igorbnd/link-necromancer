/**
 * Writes the recorded haunted-repo report to `fixtures/reports/haunted/`. The dashboard's
 * "Try the haunted demo" button and the evidence-reviewer agent read these files, so a visitor
 * sees a real run with no API calls.
 *
 * Regenerate with `NECRO_RECORD_REPORT=1 pnpm test record-report`. Output is deterministic:
 * the clock is fixed and the root is a stable name rather than a temp directory.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import { serializeReport, toJsonReport } from '../deliver/report-json.js';
import { toMarkdownReport } from '../deliver/report-md.js';
import { buildHauntedRepo, runHaunted } from './harness.test-util.js';

const OUT = fileURLToPath(new URL('../../../../fixtures/reports/haunted', import.meta.url));

async function build(): Promise<{ json: string; md: string }> {
  const repo = buildHauntedRepo();
  try {
    const report = await runHaunted(repo.dir, {}, {}, 'fixtures/haunted-repo/repo');
    const json = toJsonReport(report, { config: NecroConfig.parse({}), version: '0.1.0' });
    return { json: serializeReport(json), md: toMarkdownReport(json) };
  } finally {
    repo.cleanup();
  }
}

if (process.env['NECRO_RECORD_REPORT'] === '1') {
  it('records the haunted report', async () => {
    const { json, md } = await build();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'necro-report.json'), json);
    writeFileSync(join(OUT, 'GRAVEYARD.md'), md);
  }, 120_000);
}

it('the committed haunted report is current', async () => {
  const { json, md } = await build();
  expect(readFileSync(join(OUT, 'necro-report.json'), 'utf8')).toBe(json);
  expect(readFileSync(join(OUT, 'GRAVEYARD.md'), 'utf8')).toBe(md);
}, 120_000);
