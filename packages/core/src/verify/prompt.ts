/**
 * The verifier prompt and its schema (task 12.1, requirement 7.1).
 *
 * The prompt is adversarial on purpose: the model is told its job is to find a reason to reject
 * the candidate, and that every quote must be copied verbatim. Quote grounding (`ground.ts`)
 * then checks those quotes against the real page text, so a model that invents one is caught
 * no matter how confident its score is.
 */
import { z } from 'zod';
import type { PageDigest, VerifyInput } from '../providers/types.js';

/**
 * Wire format of the model's answer. `anchor_suggestion` is required but nullable so the schema
 * satisfies strict structured output, which demands every property be listed as required.
 */
export const VerifySchema = z.object({
  match_score: z.number().min(0).max(1),
  reason: z.string().max(400),
  old_quote: z.string().min(20).max(300),
  new_quote: z.string().min(20).max(300),
  same_topic_different_content: z.boolean(),
  anchor_suggestion: z.string().nullable(),
});
export type VerifyWire = z.infer<typeof VerifySchema>;

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export const VERIFY_SYSTEM = `You are a strict reviewer deciding whether a web page is the SAME CONTENT as an older page, now at a new URL.
Your job is to find a reason to REJECT the candidate. Pages on the same topic, the same site or with a similar title are not the same content. Only a page that carries the same material, possibly reorganized or lightly updated, passes.

Rules:
- match_score is between 0 and 1. Use 0.85 or above only when you are confident it is the same content. Use 0.5 or below for a related but different page.
- old_quote must be copied VERBATIM, character for character, from the ORIGINAL text. new_quote must be copied VERBATIM from the CANDIDATE text. Each is a passage of 20 to 300 characters that shows both pages say the same thing. Never paraphrase, never fix typos, never join separate passages.
- same_topic_different_content is true when the pages cover a similar topic but not the same material.
- If the link points to a section (a fragment) and the candidate has a section that plays the same role under a different name, put that section's heading text in anchor_suggestion. Otherwise anchor_suggestion is null.
- Reply with one JSON object and nothing else.`;

function section(label: string, d: PageDigest): string {
  return [
    `${label} URL: ${d.url}`,
    `${label} TITLE: ${d.title ?? '(none)'}`,
    `${label} HEADINGS: ${d.headings.length > 0 ? d.headings.join(' | ') : '(none)'}`,
    `${label} TEXT:`,
    d.excerpt,
  ].join('\n');
}

export function verifyMessages(input: VerifyInput): ChatMessage[] {
  const context = [
    input.linkText ? `The link text in the document was: "${input.linkText}"` : undefined,
    input.fragment ? `The link pointed at the section: #${input.fragment}` : undefined,
  ].filter((x): x is string => x !== undefined);
  return [
    { role: 'system', content: VERIFY_SYSTEM },
    {
      role: 'user',
      content: [
        ...context,
        section('ORIGINAL', input.original),
        '',
        section('CANDIDATE', input.candidate),
      ].join('\n'),
    },
  ];
}
