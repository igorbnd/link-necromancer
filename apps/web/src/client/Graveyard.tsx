import { VERDICTS, type Verdict } from '@necro/core/report';
import { useMemo, useState, type ReactNode } from 'react';
import type { JobReport } from './api.js';
import { ExportBar } from './ExportBar.js';
import { Headstone } from './Headstone.js';
import { DegradedNotice, PartialNotice } from './Notices.js';
import { GhostMark } from './Scenery.js';
import { useReducedMotion } from './useReducedMotion.js';
import {
  applyFilters,
  causesIn,
  NO_FILTERS,
  sortLinks,
  VISUALS,
  type Filters,
  type SortKey,
} from './view.js';

export interface GraveyardProps {
  readonly report: JobReport;
  /** Present for live scans; the patch endpoint needs it. Absent for the recorded demo. */
  readonly jobId?: string;
  readonly reducedMotion?: boolean;
}

/** The results: a verdict summary, filters and sort, and one headstone per link. */
export function Graveyard({ report, jobId, reducedMotion }: GraveyardProps): ReactNode {
  const systemReduced = useReducedMotion();
  const reduced = reducedMotion ?? systemReduced;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey>('verdict');

  const links = report.links;
  const visible = useMemo(
    () => sortLinks(applyFilters(links, filters), sort),
    [links, filters, sort],
  );
  const causes = useMemo(() => causesIn(links), [links]);
  const aliveCount = report.summary.counts.ALIVE;
  const unchecked = links.filter((l) => l.couldNotCheck !== undefined).length;

  const toggleVerdict = (v: Verdict): void =>
    setFilters((f) => {
      const next = new Set(f.verdicts);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return { ...f, verdicts: next };
    });
  const toggleCause = (c: string): void =>
    setFilters((f) => {
      const next = new Set(f.causes);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return { ...f, causes: next };
    });

  return (
    <section aria-labelledby="graveyard-title" className="graveyard">
      <h2 id="graveyard-title">
        {report.repo.owner}/{report.repo.name}
      </h2>

      <DegradedNotice degraded={report.degraded} />
      <PartialNotice
        reasons={[
          ...(report.partialReasons ?? []),
          ...(report.truncated && !report.partialReasons
            ? [`The scan stopped early (${report.truncated}).`]
            : []),
        ]}
        complete={report.complete}
      />

      {links.length === 0 ? (
        <div className="empty" role="status">
          <GhostMark className="ghost-mark ghost-lonely" />
          <p className="empty-title">An empty graveyard</p>
          <p>No links to bury. This repository has no external links in its Markdown files.</p>
        </div>
      ) : (
        <>
          <ul className="summary" aria-label="Verdict summary">
            {VERDICTS.map((v) => (
              <li key={v}>
                <button
                  type="button"
                  className={`chip chip-${VISUALS[v].variant}`}
                  aria-pressed={filters.verdicts.has(v)}
                  onClick={() => toggleVerdict(v)}
                  disabled={report.summary.counts[v] === 0}
                >
                  <span aria-hidden="true">{VISUALS[v].icon}</span> {VISUALS[v].label}{' '}
                  <strong>{report.summary.counts[v]}</strong>
                </button>
              </li>
            ))}
          </ul>

          <div className="controls">
            <fieldset>
              <legend>Cause</legend>
              {causes.map((c) => (
                <label key={c}>
                  <input
                    type="checkbox"
                    checked={filters.causes.has(c)}
                    onChange={() => toggleCause(c)}
                  />{' '}
                  {c}
                </label>
              ))}
            </fieldset>
            <label>
              Sort by{' '}
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="verdict">verdict</option>
                <option value="file">file</option>
                <option value="score">score</option>
              </select>
            </label>
            {aliveCount > 0 ? (
              <label>
                <input
                  type="checkbox"
                  checked={filters.showAlive}
                  onChange={(e) => setFilters((f) => ({ ...f, showAlive: e.target.checked }))}
                />{' '}
                Show {aliveCount} living {aliveCount === 1 ? 'link' : 'links'}
              </label>
            ) : null}
          </div>

          {unchecked > 0 ? (
            <p className="fine">
              {unchecked} {unchecked === 1 ? 'link' : 'links'} could not be checked because the site
              blocked or rate-limited the checker. {unchecked === 1 ? 'It is' : 'They are'} counted
              under UNRESOLVED and marked “could not check”. Nothing was changed.
            </p>
          ) : null}

          <p className="count" role="status">
            Showing {visible.length} of {links.length} links
            {!filters.showAlive && aliveCount > 0 && filters.verdicts.size === 0
              ? ` (${aliveCount} living ${aliveCount === 1 ? 'link is' : 'links are'} collapsed)`
              : ''}
          </p>

          <div className="grid">
            {visible.map((l, i) => (
              <Headstone key={l.id} link={l} reducedMotion={reduced} index={i} />
            ))}
          </div>
        </>
      )}

      <ExportBar report={report} {...(jobId ? { jobId } : {})} />
    </section>
  );
}
