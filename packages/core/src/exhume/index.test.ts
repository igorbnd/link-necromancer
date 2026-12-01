/* eslint-disable @typescript-eslint/require-await -- test doubles implement async provider interfaces */
import { describe, expect, it } from 'vitest';
import { NecroConfig } from '../config/schema.js';
import type { Git } from '../providers/types.js';
import { memFs } from './fake-fs.test-util.js';
import { exhume } from './index.js';
import { SHALLOW_WARNING } from './blame.js';

const config = NecroConfig.parse({});
const enc = (s: string) => new TextEncoder().encode(s);
const git = (over: Partial<Git> = {}): Git => ({
  blamePorcelain: async () => undefined,
  isShallow: async () => false,
  changedFiles: async () => undefined,
  ...over,
});

describe('exhume', () => {
  it('fills the LinkRef: normalized URL, fragment, stable id', async () => {
    const fs = memFs({ 'a.md': '[x](HTTPS://Example.com:443/a?utm_source=z#Sec)\n' });
    const r1 = await exhume({ fs }, config);
    const r2 = await exhume({ fs }, config);
    expect(r1.links).toHaveLength(1);
    expect(r1.links[0]).toMatchObject({
      file: 'a.md',
      rawUrl: 'HTTPS://Example.com:443/a?utm_source=z#Sec',
      docUrl: 'https://example.com/a',
      fragment: 'Sec',
      linkText: 'x',
    });
    expect(r1.links[0]!.id).toBe(r2.links[0]!.id);
    expect(r1.links[0]!.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('records skipped links with a reason and excludes them', async () => {
    const fs = memFs({
      'a.md': '[m](mailto:a@b.co) [r](./x.md) [l](http://localhost/x) [ok](https://ok.example/)\n',
    });
    const r = await exhume({ fs }, config);
    expect(r.links.map((l) => l.rawUrl)).toEqual(['https://ok.example/']);
    expect(r.skipped.map((s) => s.reason)).toEqual(['scheme', 'relative', 'local-host']);
  });

  it('isolates a bad file (invalid UTF-8, invalid MDX) and continues', async () => {
    const fs = memFs({
      'a.md': '[x](https://a.example/1)',
      'bad.md': new Uint8Array([0x5b, 0xff, 0xfe, 0x5d]),
      'bad.mdx': '<Unclosed',
      'z.md': '[x](https://z.example/1)',
    });
    const r = await exhume({ fs }, config);
    expect(r.links.map((l) => l.file)).toEqual(['a.md', 'z.md']);
    expect(r.fileErrors.map((e) => e.file).sort()).toEqual(['bad.md', 'bad.mdx']);
    expect(r.fileErrors.every((e) => e.message.length > 0)).toBe(true);
  });

  it('continues when reading a file fails', async () => {
    const fs = {
      ...memFs({ 'a.md': '[x](https://a.example/1)' }),
      list: async () => ['gone.md', 'a.md'],
    };
    const r = await exhume({ fs }, config);
    expect(r.links).toHaveLength(1);
    expect(r.fileErrors[0]?.file).toBe('gone.md');
  });

  it('keeps byte offsets right after a BOM', async () => {
    const bytes = enc('\uFEFF[x](https://a.example/1)');
    const r = await exhume({ fs: memFs({ 'a.md': bytes }) }, config);
    const l = r.links[0]!;
    expect(new TextDecoder().decode(bytes.subarray(l.byteStart, l.byteEnd))).toBe(
      'https://a.example/1',
    );
    expect(l.byteStart).toBe(3 + 4);
  });

  it('dates links from blame; no git or failing blame leaves them undated', async () => {
    const sha = 'c'.repeat(40);
    const porcelain = `${sha} 1 1 1\nauthor-time 1552348800\nfilename a.md\n\t[x](https://a.example/1)\n`;
    const fs = memFs({ 'a.md': '[x](https://a.example/1)\n' });
    const dated = await exhume({ fs, git: git({ blamePorcelain: async () => porcelain }) }, config);
    expect(dated.links[0]).toMatchObject({ addedAt: '2019-03-12T00:00:00.000Z', addedCommit: sha });
    for (const g of [
      undefined,
      git(),
      git({
        blamePorcelain: async () => {
          throw new Error('x');
        },
      }),
    ]) {
      const r = await exhume({ fs, ...(g ? { git: g } : {}) }, config);
      expect(r.links[0]).not.toHaveProperty('addedAt');
    }
  });

  it('warns once on a shallow clone', async () => {
    const fs = memFs({ 'a.md': '[x](https://a.example/1)', 'b.md': '[x](https://b.example/1)' });
    const r = await exhume({ fs, git: git({ isShallow: async () => true }) }, config);
    expect(r.warnings).toEqual([SHALLOW_WARNING]);
  });

  it('changedOnly restricts to the files git reports', async () => {
    const fs = memFs({ 'a.md': '[x](https://a.example/1)', 'b.md': '[x](https://b.example/1)' });
    const g = git({ changedFiles: async (base) => (base === 'main' ? ['b.md'] : undefined) });
    const r = await exhume({ fs, git: g }, config, { changedOnly: { base: 'main' } });
    expect(r.links.map((l) => l.file)).toEqual(['b.md']);
    const fallback = await exhume({ fs, git: g }, config, { changedOnly: { base: 'nope' } });
    expect(fallback.links).toHaveLength(2);
    expect(fallback.warnings[0]).toMatch(/nope/);
  });
});
