import { describe, expect, it } from 'vitest';

import {
  ACTION_FOR,
  ACTIONS,
  CAUSES,
  isBroken,
  isCause,
  isReplacement,
  isVerdict,
  needsAttention,
  VERDICTS,
} from './verdict.js';

/**
 * Requirement 8.8: each verdict maps to exactly one action, and ALIVE never produces a change.
 *
 * The full property over (Condition, Verification) is task 13.2. This covers the map itself,
 * exhaustively — there are only seven verdicts, so enumerate rather than sample.
 */
describe('ACTION_FOR', () => {
  it('covers every verdict', () => {
    expect(Object.keys(ACTION_FOR).sort()).toEqual([...VERDICTS].sort());
  });

  it.each(VERDICTS)('maps %s to exactly one known action', (verdict) => {
    const action = ACTION_FOR[verdict];
    expect(ACTIONS).toContain(action);
    // Exactly one: a Record cannot hold two values for a key, so what is actually worth
    // asserting is that the lookup is total and the value is a known action.
    expect(Object.keys(ACTION_FOR).filter((k) => k === verdict)).toHaveLength(1);
  });

  it('never gives ALIVE an action that would change a file', () => {
    expect(ACTION_FOR.ALIVE).toBe('none');
    expect(isReplacement('ALIVE')).toBe(false);
    expect(needsAttention('ALIVE')).toBe(false);
  });

  it('assigns no action other than none to ALIVE, and none to nothing else', () => {
    const noneVerdicts = VERDICTS.filter((v) => ACTION_FOR[v] === 'none');
    expect(noneVerdicts).toEqual(['ALIVE']);
  });

  it('treats exactly the two successor verdicts as replacements', () => {
    expect(VERDICTS.filter(isReplacement)).toEqual(['RESURRECTED', 'ARCHIVED']);
  });

  it('flags everything that is neither alive nor replaceable', () => {
    expect(VERDICTS.filter(needsAttention)).toEqual([
      'DRIFTED',
      'PARKED',
      'SOFT_404',
      'UNRESOLVED',
    ]);
  });
});

describe('isBroken', () => {
  it('treats only OK as healthy', () => {
    expect(CAUSES.filter((c) => !isBroken(c))).toEqual(['OK']);
  });

  it('treats both zombie causes as broken, despite their 200 OK responses', () => {
    expect(isBroken('PARKED')).toBe(true);
    expect(isBroken('SOFT_404')).toBe(true);
  });
});

describe('guards', () => {
  it('accepts every member and rejects near-misses', () => {
    expect(CAUSES.every(isCause)).toBe(true);
    expect(VERDICTS.every(isVerdict)).toBe(true);

    for (const bad of ['alive', 'ALIVE ', 'DEAD', '', 'OK ', null, undefined, 7, {}]) {
      expect(isVerdict(bad)).toBe(false);
      expect(isCause(bad)).toBe(false);
    }
  });

  it('does not confuse the two vocabularies where they overlap', () => {
    // PARKED and SOFT_404 are spelled the same in both enums, which is intentional, but a
    // value that exists in only one must not pass the other's guard.
    expect(isCause('OK')).toBe(true);
    expect(isVerdict('OK')).toBe(false);
    expect(isVerdict('ALIVE')).toBe(true);
    expect(isCause('ALIVE')).toBe(false);
  });
});
