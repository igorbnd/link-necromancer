import type { JsonLink } from '@necro/core/report';
import type { ReactNode } from 'react';
import { formatTimestamp } from './view.js';

/**
 * The proof behind a fix (requirement 4.4): the quote from the old page with its snapshot time and
 * link, the quote from the replacement with its URL, the match score, the model's reason and which
 * autopsy tier decided. Everything a reviewer needs to check the claim without trusting the tool.
 */
export function EvidenceCard({ link }: { readonly link: JsonLink }): ReactNode {
  const fix = link.fix;
  if (!fix) return null;

  if (fix.successor) {
    const v = fix.successor;
    const old = v.evidence?.oldSource;
    return (
      <section className="evidence" aria-label="Evidence for this fix">
        <p className="score">
          Match score <strong>{v.score.toFixed(2)}</strong> · decided by{' '}
          <code>{link.decidedBy}</code>
        </p>
        <figure>
          <figcaption>
            Old page
            {old?.timestamp ? <> · archived {formatTimestamp(old.timestamp)}</> : null}
            {old?.url ? (
              <>
                {' '}
                ·{' '}
                <a href={old.url} rel="noreferrer noopener">
                  snapshot
                </a>
              </>
            ) : null}
          </figcaption>
          <blockquote>{v.evidence?.oldQuote}</blockquote>
        </figure>
        <figure>
          <figcaption>
            Replacement ·{' '}
            <a href={v.url} rel="noreferrer noopener">
              {v.url}
            </a>
          </figcaption>
          <blockquote>{v.evidence?.newQuote}</blockquote>
        </figure>
        <p className="reason">{v.reason}</p>
        {v.anchor ? (
          <p className="anchor">
            {v.anchor.lost ? (
              <>
                The section <code>#{v.anchor.original}</code> was not found on the new page, so the
                link now points at the page.
              </>
            ) : v.anchor.repaired ? (
              <>
                Section repaired: <code>#{v.anchor.original}</code> →{' '}
                <code>#{v.anchor.repaired}</code>
              </>
            ) : (
              <>
                The section <code>#{v.anchor.original}</code> exists on the new page.
              </>
            )}
          </p>
        ) : null}
      </section>
    );
  }

  const a = fix.archive;
  return (
    <section className="evidence" aria-label="Evidence for this fix">
      <p className="score">
        No live successor was proven. The link points at the archived copy · decided by{' '}
        <code>{link.decidedBy}</code>
      </p>
      {a ? (
        <figure>
          <figcaption>
            Archived {formatTimestamp(a.timestamp)} ·{' '}
            <a href={a.url} rel="noreferrer noopener">
              snapshot
            </a>
          </figcaption>
          <blockquote>{a.excerpt}</blockquote>
        </figure>
      ) : null}
    </section>
  );
}
