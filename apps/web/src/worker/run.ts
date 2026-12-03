/**
 * The scan Workflow's step sequence, kept free of `cloudflare:workers` so it is testable.
 *
 * On the free plan an invocation gets 50 external subrequests, and consecutive steps can share
 * one invocation. A sleep lets the instance hibernate, so each batch, including the first one
 * after the plan step, starts in a fresh invocation with a fresh budget (graveyard-dashboard
 * task 1.4). Without the sleep before batch 0, a plan step that read many files left the first
 * batch with no budget, and its first request failed as "Connection error.".
 */
import { failJob, stepBatch, stepFinalize, stepPlan, type JobEnv } from './scan-job.js';

export interface StepRunner {
  do<T>(name: string, callback: () => Promise<T>): Promise<T>;
  do<T>(name: string, config: typeof RETRY, callback: () => Promise<T>): Promise<T>;
  sleep(name: string, duration: string | number): Promise<void>;
}

export const RETRY = {
  retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' as const },
  timeout: '5 minutes',
};

/** An error's message plus its causes, because SDKs wrap the useful part ("Too many subrequests"). */
export function describeError(err: unknown): string {
  const parts: string[] = [];
  let e: unknown = err;
  for (let depth = 0; e !== undefined && e !== null && depth < 4; depth++) {
    const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
    if (msg && !parts.includes(msg)) parts.push(msg);
    e = e instanceof Error ? e.cause : undefined;
  }
  return parts.join(' Cause: ');
}

export async function runScan(env: JobEnv, id: string, step: StepRunner): Promise<void> {
  let stage = 'plan';
  try {
    const batches = await step.do(
      'plan',
      RETRY,
      async () => (await stepPlan(env, id)).batches?.length ?? 0,
    );
    stage = 'scan';
    for (let i = 0; i < batches; i++) {
      await step.sleep(`pause-${i}`, '1 second');
      await step.do(`scan-${i}`, RETRY, async () => {
        await stepBatch(env, id, i);
        return i;
      });
    }
    stage = 'finalize';
    await step.do('finalize', RETRY, async () => (await stepFinalize(env, id)).links.length);
  } catch (err) {
    // Earlier stages' results stay readable; the job records which stage failed.
    await step.do('record-failure', async () => {
      await failJob(env, id, stage, describeError(err));
      return stage;
    });
    throw err;
  }
}
