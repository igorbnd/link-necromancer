import { VERDICTS } from '@necro/core/report';
import type { ReactNode } from 'react';
import { CLI_FIX_PR, CLI_GUIDE_URL, CLI_SCAN } from './cli.js';
import { REPO_URL } from './SiteHeader.js';
import { VISUALS } from './view.js';

/** The path of this page. The Worker serves the app shell for any path, so no server route. */
export const ABOUT_PATH = '/about';

/** Plain-language meaning of each verdict, for people who have never seen the report. */
export const VERDICT_PLAIN: Record<(typeof VERDICTS)[number], { title: string; text: string }> = {
  ALIVE: {
    title: 'Alive',
    text: 'The page still works and still says what it said when you linked it. Nothing to do.',
  },
  RESURRECTED: {
    title: 'Resurrected',
    text: 'The page moved, and we found its new home and proved it is the same content. The link is updated.',
  },
  ARCHIVED: {
    title: 'Archived',
    text: 'The page is gone for good, but the Wayback Machine kept a copy. The link points at that copy.',
  },
  DRIFTED: {
    title: 'Drifted',
    text: 'The page still loads but now says something else, such as an article that became an ad. A person decides.',
  },
  PARKED: { title: 'Parked', text: 'The domain is now parked or for sale. A person decides.' },
  SOFT_404: {
    title: 'Soft 404',
    text: 'The site says "page not found" while pretending all is well. A person decides.',
  },
  UNRESOLVED: {
    title: 'Unresolved',
    text: 'The page is dead with nothing to replace it, or the site blocked our checker so we could not tell. A person decides.',
  },
};

const STEPS: readonly { icon: string; title: string; text: ReactNode }[] = [
  {
    icon: '⛏️',
    title: 'Dig up every link',
    text: (
      <>
        It reads the Markdown in your repository and finds every external link, with its exact
        position. Links inside code examples are left alone. The command-line tool also reads git
        history to learn the day each link was added.
      </>
    ),
  },
  {
    icon: '🚪',
    title: 'Knock on each door',
    text: (
      <>
        It visits each address once, politely and slowly per site. It tells a site that is gone from
        a site that was just slow, and it never crawls past the one page you linked.
      </>
    ),
  },
  {
    icon: '🔬',
    title: 'Hold an autopsy',
    text: (
      <>
        A page can load fine and still be wrong. Quick checks catch parked domains and "not found"
        pages first. Then today&apos;s page is compared with the{' '}
        <a href="https://web.archive.org/" rel="noreferrer noopener">
          Wayback Machine
        </a>
        &apos;s copy from the day the link was added (or its oldest copy, when that day is unknown).
        Only when that is unclear does a small AI model look at both.
      </>
    ),
  },
  {
    icon: '🔦',
    title: 'Search for the new home',
    text: (
      <>
        For a dead or broken link it gathers candidates: where the old address now redirects, and a
        web search through{' '}
        <a href="https://www.tavily.com/" rel="noreferrer noopener">
          Tavily
        </a>{' '}
        for the old page&apos;s own title, on the original site first.
      </>
    ),
  },
  {
    icon: '⚖️',
    title: 'Prove it is the same page',
    text: (
      <>
        A stronger AI model, running on{' '}
        <a href="https://nebius.com/services/token-factory" rel="noreferrer noopener">
          Nebius Token Factory
        </a>
        , is asked to find a reason to reject each candidate, and must quote both the old and the
        new page word for word. Then the quotes are checked against the real pages. If the model
        made a quote up, the candidate is thrown out.
      </>
    ),
  },
  {
    icon: '🪄',
    title: 'Fix it, or hand it to you',
    text: (
      <>
        Proven fixes rewrite only the address, leaving every other character of your file as it was.
        The command-line tool can open one pull request with the evidence for every fix. Anything
        uncertain goes on a &quot;needs a human&quot; list instead.
      </>
    ),
  },
];

const FAQ: readonly { q: string; a: ReactNode }[] = [
  {
    q: 'Will it change my files?',
    a: (
      <>
        Not on this website: it only reads public repositories and shows results, which you can
        download as a patch. The command-line tool changes files only when you run{' '}
        <code>necro fix</code>, and only the link addresses. It will not touch a file that has
        uncommitted changes in git, unless you tell it to.
      </>
    ),
  },
  {
    q: 'Can it get a working link wrong?',
    a: (
      <>
        It is built to prefer a missed fix over a wrong one. A replacement needs quotes from both
        pages that are checked against the real text, and a high score. When a site blocks automated
        checkers, as YouTube and npm do, the link is reported as &quot;could not check&quot;, never
        as dead, and never rewritten.
      </>
    ),
  },
  {
    q: 'Does it work with GitLab, Bitbucket or a private repository?',
    a: (
      <>
        Yes, with the command-line tool, which works on any local clone from any git host: run{' '}
        <code>{CLI_SCAN}</code>. This website scans public GitHub repositories only, and opening a
        pull request is GitHub-only. On other hosts the tool edits the files or writes a patch for
        you to push.
      </>
    ),
  },
  {
    q: 'Do I need API keys?',
    a: (
      <>
        Not to try it. Without keys the tool still finds dead links and zombies and can point them
        at archived copies, but it cannot prove that a new page is the same page, so it never swaps
        one in. The report says it ran in this reduced mode. With a Nebius key it can prove
        replacements, and with a Tavily key it can search for them.
      </>
    ),
  },
  {
    q: 'Is my code stored?',
    a: (
      <>
        This website keeps a scan&apos;s results and a copy of the files it read for 24 hours, so a
        page reload does not lose your scan, and then deletes them. It reads only public
        repositories, with a read-only token that never leaves the server. The command-line tool
        runs on your machine.
      </>
    ),
  },
  {
    q: 'Why only 10 links per scan here?',
    a: (
      <>
        The website runs on Cloudflare&apos;s free plan, which limits how much one scan can do. The
        report says when it stopped early. The command-line tool has no such limit.
      </>
    ),
  },
];

/** The "How it works" page: why the tool exists, what it finds, how it decides, and where to run it. */
export function About(): ReactNode {
  return (
    <article className="about" aria-labelledby="about-title">
      <header className="about-hero">
        <h2 id="about-title">How Link Necromancer works</h2>
        <p className="lead">
          Links rot. Pages move, sites close and domains get sold. Link Necromancer finds the broken
          links in your docs, finds where each page went, and proves the replacement is the same
          page before it changes anything.
        </p>
        <p className="about-actions">
          <a className="button primary" href="/?demo">
            See the haunted demo
          </a>
          <a className="button" href="/">
            Scan a repository
          </a>
        </p>
      </header>

      <section aria-labelledby="why">
        <h3 id="why">Why it exists</h3>
        <div className="about-columns">
          <div className="about-card">
            <h4>Link checkers stop at &quot;404&quot;</h4>
            <p>
              They tell you a link is broken. They do not tell you where the page went, so someone
              still has to search for it, read both pages and decide.
            </p>
          </div>
          <div className="about-card">
            <h4>Some broken links look fine</h4>
            <p>
              A <strong>zombie link</strong> still loads, with a &quot;200 OK&quot;, but the domain
              is now for sale, or the page says &quot;not found&quot;, or it became a completely
              different page. Link checkers see &quot;OK&quot; and move on.
            </p>
          </div>
          <div className="about-card">
            <h4>AI guesses need proof</h4>
            <p>
              Asking an AI &quot;where did this page go?&quot; gives a confident answer, right or
              wrong. Here every replacement comes with quotes you can check yourself.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="what">
        <h3 id="what">What it tells you about each link</h3>
        <p>
          Every link gets one of seven verdicts. Two of them change your file. The rest are a list
          for a person, because guessing wrong would break a link that was fine.
        </p>
        <ul className="verdict-list">
          {VERDICTS.map((v) => (
            <li key={v} className={`verdict-item verdict-${VISUALS[v].variant}`}>
              <span className="verdict-icon" aria-hidden="true">
                {VISUALS[v].icon}
              </span>
              <span>
                <strong>{VERDICT_PLAIN[v].title}</strong>
                {v === 'RESURRECTED' || v === 'ARCHIVED' ? (
                  <span className="tag tag-fix">fixed</span>
                ) : null}
                {v !== 'ALIVE' && v !== 'RESURRECTED' && v !== 'ARCHIVED' ? (
                  <span className="tag tag-human">for a person</span>
                ) : null}
                <br />
                {VERDICT_PLAIN[v].text}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="how">
        <h3 id="how">How it decides, step by step</h3>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="step">
              <span className="step-icon" aria-hidden="true">
                {s.icon}
              </span>
              <div>
                <h4>
                  <span className="step-number">{i + 1}.</span> {s.title}
                </h4>
                <p>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="trust">
        <h3 id="trust">Two promises it never breaks</h3>
        <div className="about-columns two">
          <div className="about-card promise">
            <h4>No fix without proof</h4>
            <p>
              A new address is used only with a quote from the old page and a quote from the new
              one, both found in the real text. An archived copy is used only when the archive
              really holds the page, and the report says which day it is from.
            </p>
          </div>
          <div className="about-card promise">
            <h4>Only the link changes</h4>
            <p>
              A fix rewrites the address and nothing else: not the link text, not your line endings,
              not a single space. Running it twice changes nothing the second time.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="where">
        <h3 id="where">Where to use it</h3>
        <div className="about-columns">
          <div className="about-card">
            <h4>🌐 This website</h4>
            <p>
              For a quick look at a public GitHub repository. Nothing to install. Scans up to 10
              links and lets you download the report or a patch.
            </p>
          </div>
          <div className="about-card">
            <h4>⌨️ The command-line tool</h4>
            <p>
              For any repository, on any git host, private ones too, with no link limit. It can fix
              the files and open a pull request with the evidence: <code>{CLI_FIX_PR}</code>.{' '}
              <a href={CLI_GUIDE_URL} rel="noreferrer noopener">
                How to set it up
              </a>
            </p>
          </div>
          <div className="about-card">
            <h4>🤖 Inside your AI assistant</h4>
            <p>
              An MCP server lets an assistant such as Kiro check the links in a document while it
              edits it. It only reports; your assistant decides what to change.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="faq">
        <h3 id="faq">Questions</h3>
        <div className="faq">
          {FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section aria-labelledby="built" className="about-built">
        <h3 id="built">What it is built from</h3>
        <p>
          AI models via{' '}
          <a href="https://nebius.com/services/token-factory" rel="noreferrer noopener">
            Nebius Token Factory
          </a>
          , web search via{' '}
          <a href="https://www.tavily.com/" rel="noreferrer noopener">
            Tavily
          </a>
          , page history from the{' '}
          <a href="https://web.archive.org/" rel="noreferrer noopener">
            Wayback Machine
          </a>
          , link dates from git, pull requests through GitHub, and this website on Cloudflare
          Workers. Built for Kiroween 2026 with Kiro. Open source under the MIT licence:{' '}
          <a href={REPO_URL} rel="noreferrer noopener">
            source code on GitHub
          </a>
          .
        </p>
        <p className="about-actions">
          <a className="button primary" href="/?demo">
            See the haunted demo
          </a>
          <a className="button" href="/">
            Scan a repository
          </a>
        </p>
      </section>
    </article>
  );
}
