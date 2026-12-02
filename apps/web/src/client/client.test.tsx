import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VERDICTS, type JsonLink, type Verdict } from '@necro/core/report';
import { HAUNTED_DEMO } from './demo.js';
import { EvidenceCard } from './EvidenceCard.js';
import { Graveyard } from './Graveyard.js';
import { Headstone } from './Headstone.js';
import { DegradedNotice, PartialNotice } from './Notices.js';
import { FailureView, ProgressView } from './ProgressView.js';
import { ResurrectionAnimation } from './ResurrectionAnimation.js';
import { describeSubmitError, LIMITS_TEXT, RETENTION_TEXT, SubmitForm } from './SubmitForm.js';
import { ScanApiError, type JobReport, type JobView } from './api.js';
import { contrast, cssVariables, PALETTE, TEXT_PAIRS } from './theme.js';
import {
  applyFilters,
  formatTimestamp,
  NO_FILTERS,
  scoreOf,
  sortLinks,
  successorOf,
  VISUALS,
} from './view.js';

const links = HAUNTED_DEMO.links;
const byUrl = (u: string): JsonLink => links.find((l) => l.url === u) as JsonLink;
const render = (n: React.ReactNode): string => renderToStaticMarkup(n);

describe('the recorded haunted demo', () => {
  it('carries every planted verdict, both zombies included', () => {
    expect(HAUNTED_DEMO.links).toHaveLength(10);
    const counts = HAUNTED_DEMO.summary.counts;
    expect(counts).toMatchObject({
      ALIVE: 1,
      RESURRECTED: 2,
      ARCHIVED: 4,
      DRIFTED: 1,
      UNRESOLVED: 2,
    });
    const parked = byUrl('https://parked.example.com/gravel/custom-domains');
    const soft = byUrl('https://certs.example.com/guides/tls-renewal');
    expect(parked).toMatchObject({ cause: 'PARKED', verdict: 'ARCHIVED', probe: { status: 200 } });
    expect(soft).toMatchObject({ cause: 'SOFT_404', verdict: 'ARCHIVED', probe: { status: 200 } });
  });
  it('has no credentials and no config in the bundle', () => {
    expect(JSON.stringify(HAUNTED_DEMO)).not.toMatch(
      /"config"|apiKey|api_key|"token"|Bearer|ghp_|sk-/i,
    );
  });
});

describe('verdict to visual', () => {
  it('maps every verdict, each with an icon and a text label', () => {
    for (const v of VERDICTS) {
      expect(VISUALS[v].icon.length).toBeGreaterThan(0);
      expect(VISUALS[v].label).toBe(v);
    }
    expect(new Set(VERDICTS.map((v) => VISUALS[v].variant)).size).toBe(VERDICTS.length);
  });
});

describe('Headstone', () => {
  it.each(VERDICTS.filter((v) => links.some((l) => l.verdict === v)))(
    'renders a %s card with verdict and cause badges',
    (v: Verdict) => {
      const l = links.find((x) => x.verdict === v) as JsonLink;
      const html = render(<Headstone link={l} reducedMotion />);
      expect(html).toContain(`headstone-${VISUALS[v].variant}`);
      expect(html).toContain(`>${v}</span>`);
      expect(html).toContain(`>${l.cause}</span>`);
      expect(html).toContain(l.url);
      expect(html).toContain(`data-verdict="${v}"`);
    },
  );

  it('shows "200 OK, and parked": the cause badge sits beside a verdict that is not PARKED', () => {
    const html = render(
      <Headstone link={byUrl('https://parked.example.com/gravel/custom-domains')} reducedMotion />,
    );
    expect(html).toContain('>ARCHIVED</span>');
    expect(html).toContain('>PARKED</span>');
  });

  it('labels the card for assistive technology, never colour alone', () => {
    const html = render(
      <Headstone link={byUrl('https://docs.example.com/old/api-reference')} reducedMotion />,
    );
    expect(html).toMatch(/aria-labelledby="h-[0-9a-f]+"/);
    expect(html).toContain('a ghost rising from an open grave');
    expect(html).toContain('aria-hidden="true"');
  });

  it('marks a needs-a-human card and presents its suggestion as a suggestion, not a fix', () => {
    const html = render(
      <Headstone
        link={byUrl('https://blog.example.com/posts/ci-pipelines-explained')}
        reducedMotion
      />,
    );
    expect(html).toContain('NEEDS A HUMAN');
    expect(html).toContain('Suggestion, not a fix');
    expect(html).not.toContain('Fix: ');
    expect(html).not.toContain('Show the evidence');
  });

  it('offers evidence only for a fix', () => {
    expect(
      render(
        <Headstone link={byUrl('https://docs.example.com/old/api-reference')} reducedMotion />,
      ),
    ).toContain('Show the evidence');
    expect(
      render(
        <Headstone
          link={byUrl('https://forum.example.org/gravel-users/welcome-thread')}
          reducedMotion
        />,
      ),
    ).not.toContain('Show the evidence');
  });
});

describe('a link the checker could not judge (podlikar regression)', () => {
  const blocked: JsonLink = {
    ...byUrl('https://forum.example.org/gravel-users/welcome-thread'),
    url: 'https://www.youtube.com/watch?v=bjh2Cmaes9k',
    signals: ['http-429'],
    couldNotCheck:
      'Could not check: the site sent our checker to a bot check (www.google.com) instead of the page. The link is probably fine; open it in a browser to confirm.',
  };

  it('is shown as "could not check", with the reason, not as a dead link', () => {
    const html = render(<Headstone link={blocked} reducedMotion />);
    expect(html).toContain('COULD NOT CHECK');
    expect(html).toContain('bot check (www.google.com)');
    expect(html).toContain('headstone-unchecked');
    expect(html).toContain('not checked:');
    expect(html).not.toContain('NEEDS A HUMAN');
    expect(html).not.toContain('a plain tombstone');
  });

  it('is counted and explained in the graveyard', () => {
    const report = { ...HAUNTED_DEMO, links: [...HAUNTED_DEMO.links, blocked] };
    const html = render(<Graveyard report={report} reducedMotion />);
    expect(html).toContain('1 link could not be checked');
    expect(html).toContain('Nothing was changed');
  });
});

describe('EvidenceCard', () => {
  it('shows both quotes, the snapshot time and link, the score, the reason and the deciding tier', () => {
    const l = byUrl('https://docs.example.com/old/api-reference');
    const html = render(<EvidenceCard link={l} />);
    expect(html).toContain(l.fix!.successor!.evidence!.oldQuote);
    expect(html).toContain(l.fix!.successor!.evidence!.newQuote);
    expect(html).toContain('archived 2021-09-22 14:05 UTC');
    expect(html).toContain('web.archive.org/web/20210922140500/');
    expect(html).toContain('0.96');
    expect(html).toContain(l.fix!.successor!.reason);
    expect(html).toContain('decided by <code>status</code>');
  });

  it('shows a repaired anchor', () => {
    const html = render(
      <EvidenceCard link={links.find((l) => l.fragment === 'legacy-options') as JsonLink} />,
    );
    expect(html).toContain('Section repaired');
    expect(html).toContain('#legacy-options');
    expect(html).toContain('#deprecated-options');
  });

  it('renders without an anchor note when the link had no fragment', () => {
    expect(
      render(<EvidenceCard link={byUrl('https://docs.example.com/old/api-reference')} />),
    ).not.toContain('Section');
  });

  it('says a dropped fragment was dropped', () => {
    const l = structuredClone(links.find((x) => x.fragment === 'legacy-options') as JsonLink) as {
      fix: { successor: { anchor: unknown } };
    } & JsonLink;
    l.fix.successor.anchor = { original: 'legacy-options', lost: true };
    expect(render(<EvidenceCard link={l} />)).toContain('was not found on the new page');
  });

  it('explains an archived fix honestly: no live successor was proven', () => {
    const html = render(
      <EvidenceCard link={byUrl('https://certs.example.com/guides/tls-renewal')} />,
    );
    expect(html).toContain('No live successor was proven');
    expect(html).toContain('Archived 2021-10-04 17:03 UTC');
  });

  it('renders nothing for a link without a fix', () => {
    expect(
      render(
        <EvidenceCard link={byUrl('https://forum.example.org/gravel-users/welcome-thread')} />,
      ),
    ).toBe('');
  });
});

describe('ResurrectionAnimation and reduced motion', () => {
  it('plays once, with a visible replay control', () => {
    const html = render(<ResurrectionAnimation reducedMotion={false}>👻</ResurrectionAnimation>);
    expect(html).toContain('ghost-rise');
    expect(html).toContain('Replay the resurrection animation');
  });
  it('under reduced motion shows the final state and hides the replay control', () => {
    const html = render(<ResurrectionAnimation reducedMotion>👻</ResurrectionAnimation>);
    expect(html).toContain('ghost-still');
    expect(html).not.toContain('ghost-rise');
    expect(html).not.toContain('Replay');
  });
});

describe('Graveyard', () => {
  it('collapses ALIVE links by default and says how many', () => {
    const html = render(<Graveyard report={HAUNTED_DEMO} reducedMotion />);
    expect(html).not.toContain('data-verdict="ALIVE"');
    expect(html).toContain('Showing 9 of 10 links');
    expect(html).toContain('1 living link is collapsed');
    expect(html).toContain('Show 1 living link');
  });

  it('shows a count chip per verdict, and the repository name', () => {
    const html = render(<Graveyard report={HAUNTED_DEMO} reducedMotion />);
    expect(html).toContain('gravel-demo/haunted-repo');
    for (const v of VERDICTS) expect(html).toContain(VISUALS[v].label);
  });

  it('shows the empty state, not an error, when there are no links', () => {
    const empty: JobReport = {
      ...HAUNTED_DEMO,
      links: [],
      summary: {
        ...HAUNTED_DEMO.summary,
        counts: Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>,
        fixes: 0,
        needsHuman: 0,
      },
    };
    const html = render(<Graveyard report={empty} reducedMotion />);
    expect(html).toContain('No links to bury');
    expect(html).not.toContain('class="grid"');
  });

  it('every resurrected card in the demo carries two quotes and a snapshot timestamp', () => {
    for (const l of links.filter((x) => x.verdict === 'RESURRECTED')) {
      const html = render(<Headstone link={l} reducedMotion />);
      expect(html).toContain(l.fix!.successor!.evidence!.oldQuote);
      expect(html).toContain(l.fix!.successor!.evidence!.newQuote);
      expect(html).toMatch(/archived \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
    }
  });

  it('offers the JSON and Markdown exports but no patch download for the recorded demo', () => {
    const html = render(<Graveyard report={HAUNTED_DEMO} reducedMotion />);
    expect(html).toContain('Download Markdown');
    expect(html).toContain('Download JSON');
    expect(html).not.toContain('Download patch');
    expect(html).toContain('pnpm necro fix path/to/your/repo --pr');
  });

  it('offers the patch for a live job with fixes', () => {
    const html = render(<Graveyard report={HAUNTED_DEMO} jobId="abc" reducedMotion />);
    expect(html).toContain('href="/api/scan/abc/patch"');
  });
});

describe('view logic', () => {
  it('filters by verdict and cause, and ALIVE reappears when asked for by name', () => {
    expect(applyFilters(links, NO_FILTERS)).toHaveLength(9);
    expect(applyFilters(links, { ...NO_FILTERS, showAlive: true })).toHaveLength(10);
    expect(
      applyFilters(links, { ...NO_FILTERS, verdicts: new Set<Verdict>(['ALIVE']) }),
    ).toHaveLength(1);
    expect(
      applyFilters(links, { ...NO_FILTERS, verdicts: new Set<Verdict>(['ARCHIVED']) }),
    ).toHaveLength(4);
    expect(
      applyFilters(links, { ...NO_FILTERS, causes: new Set(['PARKED']) }).map((l) => l.verdict),
    ).toEqual(['ARCHIVED']);
  });

  it('sorts by file, by verdict order, and by score with unscored last', () => {
    const file = sortLinks(links, 'file').map((l) => l.file);
    expect(file).toEqual([...file].sort((a, b) => a.localeCompare(b)));
    const verdicts = sortLinks(links, 'verdict').map((l) => VERDICTS.indexOf(l.verdict));
    expect(verdicts).toEqual([...verdicts].sort((a, b) => a - b));
    const scores = sortLinks(links, 'score').map(scoreOf);
    expect(scores[0]).toBe(0.96);
    expect(scores.at(-1)).toBeUndefined();
  });

  it('picks a fix over a suggestion, and nothing when there is neither', () => {
    expect(successorOf(byUrl('https://docs.example.com/old/api-reference'))?.kind).toBe('fix');
    expect(successorOf(byUrl('https://blog.example.com/posts/ci-pipelines-explained'))?.kind).toBe(
      'suggestion',
    );
    expect(
      successorOf(byUrl('https://forum.example.org/gravel-users/welcome-thread')),
    ).toBeUndefined();
  });

  it('formats timestamps', () => {
    expect(formatTimestamp('20210922140500')).toBe('2021-09-22 14:05 UTC');
    expect(formatTimestamp('x')).toBe('x');
  });
});

describe('notices', () => {
  it('states degraded mode by naming what was missing', () => {
    const html = render(
      <DegradedNotice
        degraded={{ llm: true, search: true, reasons: ['NEBIUS_API_KEY is not set.'] }}
      />,
    );
    expect(html).toContain('Degraded mode');
    expect(html).toContain('No language model');
    expect(html).toContain('Web search was unavailable');
    expect(html).toContain('NEBIUS_API_KEY is not set.');
  });
  it('renders nothing when nothing is degraded', () => {
    expect(render(<DegradedNotice degraded={{ llm: false, search: false, reasons: [] }} />)).toBe(
      '',
    );
  });
  it('names the cap that cut a scan short and says completed verdicts are usable', () => {
    const html = render(
      <PartialNotice
        complete
        reasons={['Scanned the first 10 unique links. Run the CLI for the whole repository.']}
      />,
    );
    expect(html).toContain('Partial scan');
    expect(html).toContain('Run the CLI');
    expect(html).toContain('complete and usable');
  });
  it('is silent for a complete, uncapped scan and labels a running one', () => {
    expect(render(<PartialNotice complete reasons={[]} />)).toBe('');
    expect(render(<PartialNotice complete={false} reasons={[]} />)).toContain('Scan in progress');
  });
});

describe('SubmitForm', () => {
  const props = { busy: false, onSubmit: () => undefined, onDemo: () => undefined };
  it('offers the demo button, the limits and the retention statement before submission', () => {
    const html = render(<SubmitForm {...props} />);
    expect(html).toContain('Try the haunted demo');
    expect(html).toContain(LIMITS_TEXT.free);
    expect(html).toContain(RETENTION_TEXT);
    expect(html).toContain('github/docs');
    expect(html).toContain('for="repo"');
  });
  it('shows the paid limits on the paid plan', () => {
    expect(render(<SubmitForm {...props} plan="paid" />)).toContain(LIMITS_TEXT.paid);
  });
  it('disables submit while busy', () => {
    expect(render(<SubmitForm {...props} busy />)).toMatch(/<button[^>]*disabled[^>]*>Starting/);
  });
  it.each([
    ['not_github', 'This page scans public GitHub repositories', true],
    ['repo_not_found', 'Repository not found', true],
    ['rate_limited', 'Slow down', false],
    ['github_error', 'could not start', false],
  ])('describes %s specifically', (code, text, cli) => {
    const d = describeSubmitError(
      new ScanApiError(400, { error: code, message: 'm', retryAfterSeconds: 42 }),
    );
    expect(d.title + d.detail).toContain(text.split(' ')[0] as string);
    expect(d.cli === true).toBe(cli);
    const html = render(
      <SubmitForm {...props} error={new ScanApiError(400, { error: code, message: 'm' })} />,
    );
    expect(html).toContain('role="alert"');
    // Only the error box: the intro above the form always shows the command.
    const alert = /<div id="submit-error"[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
    expect(alert.includes('pnpm necro scan')).toBe(cli);
  });
  it('tells a rate-limited visitor how long to wait', () => {
    expect(
      describeSubmitError(
        new ScanApiError(429, { error: 'rate_limited', message: 'x', retryAfterSeconds: 42 }),
      ).detail,
    ).toContain('42 seconds');
  });
  it('handles an unknown failure', () => {
    expect(describeSubmitError(new TypeError('fetch failed')).detail).toContain('connection');
  });
});

describe('progress and failure', () => {
  const view = (over: Partial<JobView['job']>): JobView => ({
    job: {
      id: 'i',
      owner: 'o',
      repo: 'r',
      ref: 'main',
      sha: 's',
      status: 'running',
      stage: 'scan',
      plan: 'free',
      createdAt: 'now',
      batches: 4,
      batchesDone: 1,
      ...over,
    },
  });
  it('shows each stage with its state in text, and batch progress', () => {
    const html = render(<ProgressView view={view({})} />);
    expect(html).toContain('(1 of 4 batches)');
    expect(html).toContain('data-state="done"');
    expect(html).toContain('data-state="active"');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('You can reload this page');
  });
  it('names the failed stage and offers a retry', () => {
    const html = render(
      <FailureView stage="scan" message="GitHub went away" onRetry={() => undefined} />,
    );
    expect(html).toContain('failed during “scan”');
    expect(html).toContain('GitHub went away');
    expect(html).toContain('Try again');
    expect(html).toContain('role="alert"');
  });
});

describe('theme (WCAG AA)', () => {
  it.each(TEXT_PAIRS)('$fg on $bg reaches $min:1', ({ fg, bg, min }) => {
    expect(contrast(PALETTE[fg], PALETTE[bg])).toBeGreaterThanOrEqual(min);
  });
  it('computes known contrast values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  it('injects every palette entry as a CSS variable', () => {
    const css = cssVariables();
    for (const k of Object.keys(PALETTE))
      expect(css).toContain(`--${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:`);
  });
});
