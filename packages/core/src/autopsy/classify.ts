/** The tier-3 classifier prompt and schema (requirement 5.5). */
import { z } from 'zod';
import type { ChatMessage } from '../verify/prompt.js';
import type { ClassifyInput, ClassifyLabel, PageDigest } from '../providers/types.js';

export const CLASSIFY_LABELS = [
  'same_content',
  'different_content',
  'error_page',
  'parked',
  'unclear',
] as const;

export const ClassifySchema = z.object({
  label: z.enum(CLASSIFY_LABELS),
  reason: z.string().max(400),
});

/** Wire label to the pipeline's label. */
export const LABEL_MAP: Record<(typeof CLASSIFY_LABELS)[number], ClassifyLabel> = {
  same_content: 'same',
  different_content: 'drifted',
  error_page: 'soft_404',
  parked: 'parked',
  unclear: 'unclear',
};

export const CLASSIFY_SYSTEM = `You compare an ARCHIVED page with what the same URL serves LIVE today, and choose one label for the live page:
- same_content: the live page carries the same material as the archived page, possibly lightly updated.
- different_content: the live page is a real page but about something else, for example a marketing or home page that replaced an article.
- error_page: the live page is an error or "not found" page that returned a success status.
- parked: the live page is a parked domain, a domain-for-sale page or an ad landing page.
- unclear: you cannot tell from the excerpts.
Choose unclear rather than guess. Reply with one JSON object: {"label": ..., "reason": ...} and nothing else.`;

function section(label: string, d: PageDigest): string {
  return [
    `${label} URL: ${d.url}`,
    `${label} TITLE: ${d.title ?? '(none)'}`,
    `${label} HEADINGS: ${d.headings.length > 0 ? d.headings.join(' | ') : '(none)'}`,
    `${label} TEXT:`,
    d.excerpt,
  ].join('\n');
}

export function classifyMessages(input: ClassifyInput): ChatMessage[] {
  return [
    { role: 'system', content: CLASSIFY_SYSTEM },
    {
      role: 'user',
      content: [section('ARCHIVED', input.archived), '', section('LIVE', input.live)].join('\n'),
    },
  ];
}
