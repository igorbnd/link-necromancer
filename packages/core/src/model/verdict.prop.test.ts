import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ACTION_FOR,
  ACTIONS,
  CAUSES,
  isCause,
  isReplacement,
  isVerdict,
  VERDICTS,
} from './verdict.js';

/**
 * Requirement 8.8, at the vocabulary level: each verdict maps to exactly one action and
 * `ALIVE` never produces a change.
 *
 * The verdict and cause sets are finite, so `verdict.test.ts` enumerates them — stronger than
 * sampling. What is genuinely property-shaped here is the *guards*, whose input space is every
 * string: a guard that accepts something outside the vocabulary would let a bad verdict reach
 * the adjudicator and, from there, a user's file.
 *
 * The full property over `(Condition, Verification)` pairs is task 13.2.
 */
describe('verdict vocabulary properties', () => {
  it('isVerdict accepts a string if and only if it is a member', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(isVerdict(s)).toBe((VERDICTS as readonly string[]).includes(s));
      }),
    );
  });

  it('isCause accepts a string if and only if it is a member', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(isCause(s)).toBe((CAUSES as readonly string[]).includes(s));
      }),
    );
  });

  it('rejects non-strings whatever their shape', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.object(), fc.array(fc.string())),
        (value) => {
          expect(isVerdict(value)).toBe(false);
          expect(isCause(value)).toBe(false);
        },
      ),
    );
  });

  it('maps every verdict to exactly one known action', () => {
    fc.assert(
      fc.property(fc.constantFrom(...VERDICTS), (verdict) => {
        const action = ACTION_FOR[verdict];
        expect(ACTIONS).toContain(action);
      }),
    );
  });

  it('never lets ALIVE change a file, however it was obtained', () => {
    fc.assert(
      fc.property(fc.constantFrom(...VERDICTS), (verdict) => {
        if (verdict === 'ALIVE') expect(isReplacement(verdict)).toBe(false);
      }),
    );
  });

  it('is case- and whitespace-sensitive, so a near-miss never passes', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...VERDICTS),
        fc.constantFrom(' ', '\t', '\n', 'x'),
        (verdict, noise) => {
          expect(isVerdict(verdict + noise)).toBe(false);
          expect(isVerdict(noise + verdict)).toBe(false);
          expect(isVerdict(verdict.toLowerCase())).toBe(false);
        },
      ),
    );
  });
});
