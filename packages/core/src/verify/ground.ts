/**
 * Quote grounding (task 12.2, requirement 7.2): the gate that makes the evidence claim real.
 *
 * A quote is grounded when, after normalization, it occurs in its source text. Normalization
 * folds Unicode form and case, turns every run of punctuation and whitespace into one space, and
 * nothing else. It never drops words, so a paraphrase cannot pass. A candidate with an ungrounded
 * quote is rejected outright, whatever score the model gave it.
 */

/** Fewest normalized characters a quote must have to count as evidence at all. */
export const MIN_QUOTE_CHARS = 12;

export function normalizeForGrounding(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function isGrounded(quote: string, source: string): boolean {
  const q = normalizeForGrounding(quote);
  if (q.length < MIN_QUOTE_CHARS) return false;
  // Pad so a quote matches whole words only: "table" must not ground inside "stable".
  return ` ${normalizeForGrounding(source)} `.includes(` ${q} `);
}
