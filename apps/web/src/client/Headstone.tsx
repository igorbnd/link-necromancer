import type { JsonLink } from '@necro/core/report';
import type { CSSProperties, ReactNode } from 'react';
import { EvidenceCard } from './EvidenceCard.js';
import { ResurrectionAnimation } from './ResurrectionAnimation.js';
import { describeLocation, scoreOf, successorOf, VISUALS } from './view.js';

/**
 * One link as a tombstone. The verdict badge and the cause badge sit side by side, which is how a
 * visitor reads "200 OK, and parked". Icon plus text means colour never carries meaning alone.
 */
export function Headstone({
  link,
  reducedMotion,
  index = 0,
}: {
  readonly link: JsonLink;
  readonly reducedMotion: boolean;
  /** Position in the grid, for the settling stagger. Capped so a long list does not lag. */
  readonly index?: number;
}): ReactNode {
  const visual = VISUALS[link.verdict];
  const successor = successorOf(link);
  const score = scoreOf(link);
  const headingId = `h-${link.id}`;
  const icon = link.couldNotCheck ? (
    <span aria-hidden="true">❔</span>
  ) : link.verdict === 'RESURRECTED' ? (
    <ResurrectionAnimation reducedMotion={reducedMotion}>{visual.icon}</ResurrectionAnimation>
  ) : (
    <span aria-hidden="true">{visual.icon}</span>
  );

  return (
    <article
      className={`headstone headstone-${link.couldNotCheck ? 'unchecked' : visual.variant}`}
      aria-labelledby={headingId}
      data-verdict={link.verdict}
      style={{ '--i': Math.min(index, 12) } as CSSProperties}
    >
      <header>
        <div className="icon">{icon}</div>
        <div className="badges">
          <span className="badge badge-verdict">{visual.label}</span>
          <span className="badge badge-cause" title="Why the link is broken">
            {link.cause}
          </span>
          {link.couldNotCheck ? (
            <span className="badge badge-unchecked">COULD NOT CHECK</span>
          ) : link.needsHuman ? (
            <span className="badge badge-human">NEEDS A HUMAN</span>
          ) : null}
        </div>
      </header>
      <h3 id={headingId} className="url">
        <span className="visually-hidden">
          {link.couldNotCheck ? 'not checked' : visual.description}:{' '}
        </span>
        {link.url}
      </h3>
      <p className="where">
        <code>{describeLocation(link)}</code>
        {link.linkText ? <> · “{link.linkText}”</> : null}
      </p>

      {link.couldNotCheck ? <p className="unchecked">{link.couldNotCheck}</p> : null}

      {successor ? (
        <p className={successor.kind === 'fix' ? 'successor fix' : 'successor suggestion'}>
          {successor.kind === 'fix' ? 'Fix: ' : 'Suggestion, not a fix: '}
          <a href={successor.url} rel="noreferrer noopener">
            {successor.url}
          </a>
          {score !== undefined && successor.kind === 'suggestion' ? (
            <> (score {score.toFixed(2)})</>
          ) : null}
        </p>
      ) : null}

      {link.fix ? (
        <details>
          <summary>Show the evidence</summary>
          <EvidenceCard link={link} />
        </details>
      ) : link.needsHuman && link.verifications[0] ? (
        <p className="reason">{link.verifications[0].reason}</p>
      ) : null}

      {link.error ? (
        <p className="error" role="note">
          Stage {link.error.stage}: {link.error.message}
        </p>
      ) : null}
    </article>
  );
}
