import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CORE_PACKAGE } from './index.js';

/**
 * Toolchain wiring check, not a real property of the product.
 *
 * It exists so `pnpm test:prop` has something to run, which keeps the
 * `property-tests-gate` Stop hook honest: a green run means fast-check and Vitest
 * are actually wired together, rather than meaning "no properties were found".
 *
 * Delete this file once task 4.2 lands the first real property
 * (URL normalization idempotence). The six real properties are listed in
 * `.kiro/steering/testing.md`.
 */
describe('scaffold', () => {
  it('exposes the core package marker', () => {
    expect(CORE_PACKAGE).toBe('@necro/core');
  });

  it('runs fast-check properties', () => {
    // Idempotence of a trivial pure function — the same shape as the real
    // normalize(normalize(u)) === normalize(u) property it stands in for.
    const collapse = (s: string) => s.replace(/\s+/gu, ' ').trim();

    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(collapse(collapse(s))).toBe(collapse(s));
      }),
    );
  });
});
