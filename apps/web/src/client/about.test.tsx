import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VERDICTS } from '@necro/core/report';
import { About, ABOUT_PATH, VERDICT_PLAIN } from './About.js';
import { CLI_FIX_PR, CLI_SCAN } from './cli.js';
import { SiteHeader } from './SiteHeader.js';
import { SubmitForm } from './SubmitForm.js';

const html = renderToStaticMarkup(<About />);
const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the How it works page', () => {
  it('answers why, what and how, in that order, then where and the questions', () => {
    const order = [
      'Why it exists',
      'What it tells you about each link',
      'How it decides, step by step',
      'Two promises it never breaks',
      'Where to use it',
      'Questions',
    ];
    const at = order.map((h) => text.indexOf(h));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('has one page title and a clean heading outline (h2, then h3 sections, then h4)', () => {
    expect(html.match(/<h2\b/g)).toHaveLength(1);
    expect(html.match(/<h3\b/g)?.length).toBeGreaterThanOrEqual(6);
    expect(html).not.toMatch(/<h1\b|<h5\b/);
    // Every section is labelled by its heading.
    for (const id of ['why', 'what', 'how', 'trust', 'where', 'faq', 'built']) {
      expect(html).toContain(`aria-labelledby="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('explains every verdict in plain words, and marks which ones change a file', () => {
    for (const v of VERDICTS) {
      expect(VERDICT_PLAIN[v].text.length).toBeGreaterThan(20);
      expect(text).toContain(VERDICT_PLAIN[v].title);
    }
    expect(html.match(/tag-fix/g)).toHaveLength(2);
    expect(html.match(/tag-human/g)).toHaveLength(4);
  });

  it('walks through the six steps of the pipeline, numbered', () => {
    expect(html.match(/class="step"/g)).toHaveLength(6);
    for (const t of [
      'Dig up every link',
      'Knock on each door',
      'Hold an autopsy',
      'Search for the new home',
      'Prove it is the same page',
      'Fix it, or hand it to you',
    ]) {
      expect(text).toContain(t);
    }
    expect(text).toMatch(/1\. Dig up every link.*6\. Fix it, or hand it to you/);
  });

  it('names the services it is built from, with links', () => {
    expect(html).toContain('href="https://nebius.com/services/token-factory"');
    expect(html).toContain('href="https://www.tavily.com/"');
    expect(html).toContain('href="https://web.archive.org/"');
    expect(text).toContain('Kiroween 2026');
  });

  it('is accurate about hosts, limits, keys, data and safety', () => {
    expect(text).toMatch(/This website scans public GitHub repositories only/);
    expect(text).toMatch(/any local clone from any git host/);
    expect(text).toContain(CLI_SCAN);
    expect(text).toContain(CLI_FIX_PR);
    expect(text).toMatch(/Scans up to 10 links/);
    expect(text).toMatch(/24 hours/);
    expect(text).toMatch(/uncommitted changes in git, unless you tell it to/);
    expect(text).toMatch(/never swaps one in/);
    expect(text).toMatch(/could not check/);
    expect(html).not.toContain('npx necro');
  });

  it('offers the demo and a scan at the top and at the bottom', () => {
    expect(html.match(/href="\/\?demo"/g)).toHaveLength(2);
    expect(html.match(/<a class="button" href="\/">Scan a repository<\/a>/g)).toHaveLength(2);
  });

  it('keeps every FAQ answer reachable by keyboard (native details and summary)', () => {
    expect(html.match(/<details>/g)?.length).toBeGreaterThanOrEqual(6);
    expect(html.match(/<summary>/g)?.length).toBe(html.match(/<details>/g)?.length);
  });
});

describe('getting there', () => {
  it('the header links to it on every screen', () => {
    expect(ABOUT_PATH).toBe('/about');
    expect(renderToStaticMarkup(<SiteHeader />)).toContain('<a href="/about">How it works</a>');
  });

  it('the home page points newcomers to it', () => {
    const form = renderToStaticMarkup(
      <SubmitForm busy={false} onSubmit={() => undefined} onDemo={() => undefined} />,
    );
    expect(form).toContain('<a href="/about">Read how it works</a>');
  });
});
