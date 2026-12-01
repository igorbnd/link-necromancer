/**
 * Acceptance for necro-cli task 6.5: `necro fix --pr` against a scratch repo opens one PR with an
 * evidence quote pair for every applied fix.
 *
 * Offline: the demo config (`fixtures/haunted-repo/necro.demo.json`, replay) with the CLI's real
 * provider builder (only `fetch` swapped for one that throws), a scratch copy of the haunted repo
 * with a real GitHub `origin` remote (read by the real `readGitInfo`), and the stateful fake
 * GitHub shared with the 4.11 test. No credential is real; the token is a marker string.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { editFor, isGrounded } from '@necro/core';
import type { Edit, RunReport } from '@necro/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildHauntedRepo,
  expected,
} from '../../../../packages/core/src/acceptance/harness.test-util.js';
import { ExitCode } from '../exit.js';
import { run } from '../program.js';
import { buildProviders } from '../providers.js';
import type { BuildProvidersOptions } from '../providers.js';
import { formatArchiveTimestamp } from '../render/evidence.js';
import { baseState, blobSha, createFakeGitHub, git } from './fake-github.test-util.js';
import { escapeText } from './pr-body.js';
import { TOKEN_ENV_VAR } from './token.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DEMO_CONFIG = join(ROOT, 'fixtures/haunted-repo/necro.demo.json');
const CACHE_DIR = join(ROOT, 'fixtures/cache');
const FAKE_TOKEN = 'fake-marker-not-a-real-value';

const offlineFetch = (): never => {
  throw new Error('necro fix --pr reached the network in replay mode');
};
const realBuilderOffline = (o: BuildProvidersOptions) =>
  buildProviders({ ...o, fetch: offlineFetch });

/** Every `mainText` in the recorded cache, split into archive snapshots and everything else. */
function replaySourceTexts(): { archive: string[]; live: string[] } {
  const archive: string[] = [];
  const live: string[] = [];
  const visit = (node: unknown, bucket: string[]): void => {
    if (Array.isArray(node)) node.forEach((n) => visit(n, bucket));
    else if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'mainText' && typeof v === 'string') bucket.push(v);
        else visit(v, bucket);
      }
    }
  };
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json')) {
        const bucket = relative(CACHE_DIR, p).startsWith('archive') ? archive : live;
        visit(JSON.parse(readFileSync(p, 'utf8')), bucket);
      }
    }
  };
  walk(CACHE_DIR);
  return { archive, live };
}

/** Apply byte-span edits to `bytes`, checking each `expected` guard. Spans do not overlap. */
function applySpans(bytes: Buffer, edits: readonly Edit[]): Buffer {
  const parts: Buffer[] = [];
  let at = 0;
  for (const e of [...edits].sort((a, b) => a.byteStart - b.byteStart)) {
    expect(bytes.subarray(e.byteStart, e.byteEnd).toString('utf8')).toBe(e.expected);
    parts.push(bytes.subarray(at, e.byteStart), Buffer.from(e.replacement, 'utf8'));
    at = e.byteEnd;
  }
  parts.push(bytes.subarray(at));
  return Buffer.concat(parts);
}

let built: { dir: string; cleanup: () => void };
let tmp: string;
let work: string;
beforeEach(async () => {
  built = buildHauntedRepo();
  tmp = await mkdtemp(join(tmpdir(), 'necro-pr-acc-'));
  work = join(tmp, 'scratch');
  await cp(built.dir, work, { recursive: true });
  git(work, 'remote', 'add', 'origin', 'git@github.com:scratch-owner/scratch-repo.git');
});
afterEach(async () => {
  built.cleanup();
  await rm(tmp, { recursive: true, force: true });
});

describe('necro fix --pr acceptance on the haunted repo (demo config, replay, fake GitHub)', () => {
  it('opens exactly one PR whose body proves every applied fix, edits only URL bytes, and is a no-op on rerun', async () => {
    const base = await baseState(work);
    const baseBytes = new Map(base.map((f) => [f.path, Buffer.from(f.bytes)]));
    const fake = createFakeGitHub(base);
    const out: string[] = [];
    const err: string[] = [];
    const io = { stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t) };
    let report: RunReport | undefined;
    const deps = {
      env: { [TOKEN_ENV_VAR]: FAKE_TOKEN },
      cwd: ROOT,
      buildProviders: realBuilderOffline,
      githubClient: () => fake.client,
      now: () => new Date('2026-12-01T00:00:00Z'),
      onReport: (r: RunReport) => void (report = r),
    };
    const args = ['fix', work, '--config', DEMO_CONFIG, '--no-color', '--quiet', '--pr'];

    // ---- Run 1 ----
    const code = await run(args, io, deps);
    expect(code, err.join('')).toBe(ExitCode.Ok);
    expect(report).toBeDefined();
    expect(`${out.join('')}${err.join('')}`).not.toContain(FAKE_TOKEN);

    // Exactly one PR, one commit, one branch.
    expect(fake.pulls).toHaveLength(1);
    expect(fake.newCommits()).toBe(1);
    expect(fake.calls.filter((c) => c === 'pulls.create')).toHaveLength(1);
    const body = fake.pulls[0]!.body;

    // Which results were applied: the edit set the commit carries. A result is applied when
    // core derives an edit for it and the commit contains that edit's replacement.
    const branch = [...fake.refs.keys()].find((r) => r !== 'heads/main')!;
    const head = fake.commits.get(fake.refs.get(branch)!)!;
    const pushed = new Map(fake.trees.get(head.tree)!.map((e) => [e.path, e.sha]));
    const applied = report!.results.filter((r) => {
      const e = editFor(r);
      if (e === undefined) return false;
      const sha = pushed.get(e.file);
      const bytes = sha === undefined ? undefined : fake.blobs.get(sha);
      return bytes !== undefined && Buffer.from(bytes).includes(Buffer.from(e.replacement));
    });
    const appliedEdits = applied.map((r) => editFor(r)!);
    expect(applied.length).toBeGreaterThan(0);
    // The planted RESURRECTED cases are among them.
    for (const row of expected.links.filter((l) => l.verdict === 'RESURRECTED')) {
      expect(applied.some((r) => r.link.file === row.file && r.link.rawUrl === row.rawUrl)).toBe(
        true,
      );
    }

    // ---- PR body: table, evidence blocks, grounding ----
    const [, afterApplied = '', needsHumanText = ''] =
      /### Applied fixes([\s\S]*?)### Needs a human([\s\S]*)/.exec(body) ?? [body, '', ''];
    const sources = replaySourceTexts();
    for (const r of applied) {
      const edit = editFor(r)!;
      const row = `| ${escapeText(r.link.file)} | ${r.link.line} | ${escapeText(r.link.rawUrl)} | ${escapeText(edit.replacement)} | ${r.verdict} |`;
      expect(afterApplied, `table row for ${r.link.file}:${r.link.line}`).toContain(row);

      const summary = `<details><summary>Evidence: ${r.link.file}:${r.link.line}</summary>`;
      const start = afterApplied.indexOf(summary);
      expect(start, `evidence block for ${r.link.file}:${r.link.line}`).toBeGreaterThanOrEqual(0);
      const block = afterApplied.slice(start, afterApplied.indexOf('</details>', start));

      const ev = r.best?.evidence;
      const stamp = ev?.oldSource.timestamp ?? r.condition.snapshot?.timestamp;
      expect(stamp).toBeDefined();
      expect(block).toContain(`archive snapshot, ${formatArchiveTimestamp(stamp!)}`);

      if (r.verdict === 'RESURRECTED') {
        // Both quotes present in the body and grounded in the recorded source texts.
        expect(ev, `evidence for ${r.link.rawUrl}`).toBeDefined();
        expect(ev!.grounded).toBe(true);
        expect(block).toContain(escapeText(ev!.oldQuote.replace(/\s+/g, ' ').trim()));
        expect(block).toContain(escapeText(ev!.newQuote.replace(/\s+/g, ' ').trim()));
        expect(sources.archive.some((t) => isGrounded(ev!.oldQuote, t))).toBe(true);
        expect(sources.live.some((t) => isGrounded(ev!.newQuote, t))).toBe(true);
      } else {
        // ARCHIVED: the snapshot is the evidence, so there is no quote pair and the block says so.
        expect(r.verdict).toBe('ARCHIVED');
        expect(block).toContain('(none: no quote pair for this fix)');
      }
    }
    expect(afterApplied.match(/<details><summary>Evidence:/g) ?? []).toHaveLength(applied.length);

    // ---- Needs a human: every DRIFTED and UNRESOLVED item, none of them applied ----
    const humanRows = report!.results.filter(
      (r) => r.verdict === 'DRIFTED' || r.verdict === 'UNRESOLVED',
    );
    expect(humanRows.length).toBe(
      expected.links.filter((l) => l.verdict === 'DRIFTED' || l.verdict === 'UNRESOLVED').length,
    );
    for (const r of humanRows) {
      expect(needsHumanText).toContain(
        `| ${escapeText(r.link.file)} | ${r.link.line} | ${escapeText(r.link.rawUrl)} | ${r.verdict} | ${r.condition.cause} |`,
      );
      expect(afterApplied).not.toContain(`Evidence: ${r.link.file}:${r.link.line}</summary>`);
      expect(editFor(r)).toBeUndefined();
    }

    // ---- The commit changes only URL bytes ----
    const byFile = new Map<string, Edit[]>();
    for (const e of appliedEdits) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
    const changedInCommit = [...pushed].filter(([p, sha]) => {
      const old = baseBytes.get(p);
      return old !== undefined && sha !== blobSha(old);
    });
    expect(new Set(changedInCommit.map(([p]) => p))).toEqual(new Set(byFile.keys()));
    for (const [file, edits] of byFile) {
      const old = baseBytes.get(file)!;
      const now = Buffer.from(fake.blobs.get(pushed.get(file)!)!);
      expect(now.equals(applySpans(old, edits)), `only URL spans differ in ${file}`).toBe(true);
    }
    // No DRIFTED item is in the commit: its file is byte-identical to the base blob.
    const drifted = humanRows.filter((r) => r.verdict === 'DRIFTED');
    expect(drifted.length).toBeGreaterThan(0);
    for (const r of drifted) {
      expect(byFile.has(r.link.file)).toBe(false);
      expect(pushed.get(r.link.file)).toBe(blobSha(baseBytes.get(r.link.file)!));
    }

    // ---- Rerun: same edit set, tree back at base, no mutating call, still one PR ----
    git(work, 'checkout', '--', '.');
    expect(git(work, 'status', '--porcelain')).toBe('');
    fake.calls.length = 0;
    const bodyBefore = fake.pulls[0]!.body;
    out.length = 0;
    err.length = 0;
    const code2 = await run(args, io, deps);
    expect(code2, err.join('')).toBe(ExitCode.Ok);
    expect(fake.mutating()).toEqual([]);
    expect(fake.pulls).toHaveLength(1);
    expect(fake.newCommits()).toBe(1);
    expect(fake.pulls[0]!.body).toBe(bodyBefore);
  }, 120_000);
});
