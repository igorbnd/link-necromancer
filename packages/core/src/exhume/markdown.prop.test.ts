import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ResolvedConfig } from '../config/schema.js';
import { NecroConfig } from '../config/schema.js';
import { memFs } from './fake-fs.test-util.js';
import { exhume } from './index.js';

const config: Pick<ResolvedConfig, 'extraction' | 'normalize'> = NecroConfig.parse({});

const slug = fc.stringMatching(/^[a-z0-9]{1,8}$/);
const prose = fc.constantFrom(
  'intro',
  'é日',
  '😀 emoji',
  'plain words',
  'tab\there',
  '',
  '# Heading',
  '> quote',
  '- item',
);
// An HTML comment between blocks ends any open list, so a 4-space indent after `- item` is
// code rather than a list continuation (which CommonMark would correctly treat as a paragraph).
const eol = fc.constantFrom('\n', '\r\n', '\r');

/** A block that must not yield a link, hiding a `code.example` URL. */
const codeBlock = slug.chain((s) =>
  fc.constantFrom(
    `\`\`\`\nhttps://code.example/${s}\n\`\`\``,
    `\`\`\`md\n[x](https://code.example/${s})\n\`\`\``,
    `~~~\n<https://code.example/${s}>\n~~~`,
    `    https://code.example/${s}`,
    `\`https://code.example/${s}\``,
    `\`\`[x](https://code.example/${s})\`\``,
  ),
);

/** A block that must yield exactly one link, on a `doc.example` URL. */
const docLink = slug.chain((s) =>
  fc.constantFrom(
    `[é text](https://doc.example/${s})`,
    `[t](https://doc.example/${s} "title")`,
    `[t](<https://doc.example/${s}>)`,
    `<https://doc.example/${s}>`,
    `[ref]: https://doc.example/${s}`,
    `see https://doc.example/${s} now`,
  ),
);

const block = fc.oneof(
  { weight: 3, arbitrary: prose.map((p) => ({ kind: 'prose' as const, text: p })) },
  { weight: 2, arbitrary: codeBlock.map((t) => ({ kind: 'code' as const, text: t })) },
  { weight: 2, arbitrary: docLink.map((t) => ({ kind: 'doc' as const, text: t })) },
);

describe('property: code is never a doc link, and spans are exact bytes', () => {
  it('holds over adversarial documents', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(block, { maxLength: 10 }),
        eol,
        fc.boolean(),
        async (blocks, nl, bom) => {
          const body = blocks.map((b) => b.text).join(`${nl}${nl}<!-- sep -->${nl}${nl}`) + nl;
          const bytes = new TextEncoder().encode((bom ? '\uFEFF' : '') + body);
          const result = await exhume({ fs: memFs({ 'a.md': bytes }) }, config);

          expect(result.fileErrors).toEqual([]);
          // Nothing from inside code.
          expect(result.links.filter((l) => l.rawUrl.includes('code.example'))).toEqual([]);
          // Every doc link outside code is found.
          const want = blocks.filter((b) => b.kind === 'doc').length;
          expect(result.links.filter((l) => l.rawUrl.includes('doc.example')).length).toBe(want);
          // Spans cover exactly the raw URL bytes.
          for (const l of result.links) {
            const slice = new TextDecoder().decode(bytes.subarray(l.byteStart, l.byteEnd));
            expect(slice).toBe(l.rawUrl);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
