import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalize, deriveKey } from './cache.js';

/**
 * Cache key stability.
 *
 * The cache is the fixture store and the demo determinism mechanism, so an unstable key is not
 * a performance bug — it silently re-fetches in replay mode (where that throws) and quietly
 * doubles cost everywhere else. Two requests that mean the same thing must hash the same.
 */

/** Objects, arrays and scalars, nested — the shape real provider arguments take. */
const jsonValue = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 3 },
    fc.string(),
    fc.integer(),
    fc.boolean(),
    fc.constant(null),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(fc.string({ minLength: 1 }), tie('value'), { maxKeys: 4 }),
  ),
})).value;

/** Rebuilds every object in a structure with its keys in a different order. */
function shuffleKeys(value: unknown, rng: () => number): unknown {
  if (Array.isArray(value)) return value.map((item) => shuffleKeys(item, rng));
  if (value === null || typeof value !== 'object') return value;

  const entries = Object.entries(value as Record<string, unknown>);
  for (let i = entries.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const a = entries[i];
    const b = entries[j];
    if (a !== undefined && b !== undefined) {
      entries[i] = b;
      entries[j] = a;
    }
  }
  return Object.fromEntries(entries.map(([k, v]) => [k, shuffleKeys(v, rng)]));
}

describe('canonicalize', () => {
  it('is invariant under object key ordering', () => {
    fc.assert(
      fc.property(jsonValue, fc.integer({ min: 1 }), (value, seed) => {
        let state = seed;
        const rng = () => {
          state = (state * 1103515245 + 12345) % 2147483648;
          return state / 2147483648;
        };
        expect(canonicalize(shuffleKeys(value, rng))).toBe(canonicalize(value));
      }),
    );
  });

  it('is deterministic: the same input always gives the same string', () => {
    fc.assert(
      fc.property(jsonValue, (value) => {
        expect(canonicalize(value)).toBe(canonicalize(value));
      }),
    );
  });

  it('preserves array order, which carries meaning', () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 2, maxLength: 6 }), (items) => {
        const reversed = [...items].reverse();
        // Only assert a difference when reversing actually changes the sequence.
        if (JSON.stringify(items) !== JSON.stringify(reversed)) {
          expect(canonicalize(items)).not.toBe(canonicalize(reversed));
        }
      }),
    );
  });

  it('treats an explicitly undefined member as absent', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), jsonValue, (key, value) => {
        expect(canonicalize({ [key]: value, extra: undefined })).toBe(
          canonicalize({ [key]: value }),
        );
      }),
    );
  });
});

describe('deriveKey', () => {
  it('gives the same key for arguments that differ only in key order', async () => {
    await fc.assert(
      fc.asyncProperty(jsonValue, fc.integer({ min: 1 }), async (value, seed) => {
        let state = seed;
        const rng = () => {
          state = (state * 1103515245 + 12345) % 2147483648;
          return state / 2147483648;
        };
        const a = await deriveKey({ provider: 'p', method: 'm', args: [value] });
        const b = await deriveKey({ provider: 'p', method: 'm', args: [shuffleKeys(value, rng)] });
        expect(a).toBe(b);
      }),
      { numRuns: 40 },
    );
  });

  it('separates different providers and methods even with identical arguments', async () => {
    await fc.assert(
      fc.asyncProperty(jsonValue, async (value) => {
        const keys = await Promise.all([
          deriveKey({ provider: 'wayback', method: 'nearest', args: [value] }),
          deriveKey({ provider: 'wayback', method: 'fetchSnapshot', args: [value] }),
          deriveKey({ provider: 'tavily', method: 'nearest', args: [value] }),
        ]);
        expect(new Set(keys).size).toBe(3);
      }),
      { numRuns: 30 },
    );
  });

  it('always produces a browsable provider/method/hash shape', async () => {
    await fc.assert(
      fc.asyncProperty(jsonValue, async (value) => {
        const key = await deriveKey({ provider: 'wayback', method: 'nearest', args: [value] });
        expect(key).toMatch(/^wayback\/nearest\/[0-9a-f]{64}$/);
      }),
      { numRuns: 30 },
    );
  });
});
