import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchJob, startScan, type JobReport, type JobView, type StartScanInput } from './api.js';
import { About, ABOUT_PATH } from './About.js';
import { HAUNTED_DEMO } from './demo.js';
import { Graveyard } from './Graveyard.js';
import { FailureView, ProgressView } from './ProgressView.js';
import { SubmitForm } from './SubmitForm.js';

const POLL_MS = 2000;
const JOB_PARAM = 'scan';

type Screen =
  | { kind: 'submit'; error?: unknown }
  | { kind: 'about' }
  | { kind: 'demo' }
  | { kind: 'job'; id: string; view?: JobView };

function initialScreen(): Screen {
  // `/about` is the "How it works" page. The Worker serves the app shell for every path.
  if (window.location.pathname.replace(/\/+$/, '') === ABOUT_PATH) return { kind: 'about' };
  const params = new URLSearchParams(window.location.search);
  const id = params.get(JOB_PARAM);
  if (id) return { kind: 'job', id };
  // `?demo` opens the recorded haunted demo directly: a shareable link for judges and the video.
  return params.has('demo') ? { kind: 'demo' } : { kind: 'submit' };
}

/**
 * The whole app. Three screens: submit, a running or finished job, and the recorded demo. The
 * job id lives in the URL, so a reload resumes the same scan with no progress lost (task 6.8).
 */
export function App(): ReactNode {
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const goSubmit = useCallback((error?: unknown) => {
    window.history.replaceState(null, '', window.location.pathname);
    setScreen(error === undefined ? { kind: 'submit' } : { kind: 'submit', error });
  }, []);

  const submit = useCallback(
    async (input: StartScanInput): Promise<void> => {
      setBusy(true);
      try {
        const id = await startScan(input);
        window.history.replaceState(null, '', `?${JOB_PARAM}=${encodeURIComponent(id)}`);
        setScreen({ kind: 'job', id });
      } catch (err) {
        goSubmit(err);
      } finally {
        setBusy(false);
      }
    },
    [goSubmit],
  );

  // Poll while a job is not finished.
  const jobId = screen.kind === 'job' ? screen.id : undefined;
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    const tick = async (): Promise<void> => {
      try {
        const view = await fetchJob(jobId);
        if (cancelled) return;
        setScreen({ kind: 'job', id: jobId, view });
        if (view.job.status === 'queued' || view.job.status === 'running') {
          timer.current = window.setTimeout(() => void tick(), POLL_MS);
        }
      } catch (err) {
        if (!cancelled) goSubmit(err);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer.current);
    };
  }, [jobId, goSubmit]);

  return (
    <main id="main">
      {screen.kind === 'about' ? (
        <About />
      ) : screen.kind === 'submit' ? (
        <SubmitForm
          busy={busy}
          {...(screen.error !== undefined ? { error: screen.error } : {})}
          onSubmit={(i) => void submit(i)}
          onDemo={() => {
            window.history.replaceState(null, '', '?demo');
            setScreen({ kind: 'demo' });
          }}
        />
      ) : screen.kind === 'demo' ? (
        <>
          <p className="demo-banner" role="note">
            This is a recorded run of the seeded haunted repository. No live scan, no API calls.
          </p>
          <Graveyard report={HAUNTED_DEMO} />
          <p>
            <button type="button" className="link-button" onClick={() => goSubmit()}>
              ← Scan a repository
            </button>
          </p>
        </>
      ) : !screen.view ? (
        <p role="status">Loading the scan…</p>
      ) : screen.view.job.status === 'failed' ? (
        <>
          <FailureView
            stage={screen.view.job.error?.stage ?? 'unknown'}
            message={screen.view.job.error?.message ?? 'The scan stopped unexpectedly.'}
            onRetry={() => goSubmit()}
          />
          {screen.view.report && screen.view.report.links.length > 0 ? (
            <Graveyard report={screen.view.report} jobId={screen.id} />
          ) : null}
        </>
      ) : screen.view.job.status === 'done' && screen.view.report ? (
        <>
          <Graveyard report={screen.view.report satisfies JobReport} jobId={screen.id} />
          <p>
            <button type="button" className="link-button" onClick={() => goSubmit()}>
              ← Scan another repository
            </button>
          </p>
        </>
      ) : (
        <>
          <ProgressView view={screen.view} />
          {screen.view.report && screen.view.report.links.length > 0 ? (
            <Graveyard report={screen.view.report} jobId={screen.id} />
          ) : null}
        </>
      )}
    </main>
  );
}
