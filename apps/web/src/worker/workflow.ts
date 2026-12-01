/**
 * The scan Workflow (task 4.4). Durable execution: each step is retried on its own, state
 * persists between steps, and an instance resumes after a crash from the last finished step.
 *
 * The steps only call the functions in `scan-job.ts`; they return small values, because a
 * step result is persisted and large payloads belong in KV.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { KvLike } from './kv.js';
import { failJob, stepBatch, stepFinalize, stepPlan, type JobEnv } from './scan-job.js';

export interface WorkerBindings {
  SCAN_KV: KvLike;
  SCAN_WORKFLOW: { create(options: { id: string; params: { id: string } }): Promise<unknown> };
  PLAN?: string;
  GITHUB_TOKEN?: string;
  NEBIUS_API_KEY?: string;
  TAVILY_API_KEY?: string;
  CLASSIFIER_MODEL?: string;
  VERIFIER_MODEL?: string;
}

export function jobEnv(b: WorkerBindings): JobEnv {
  return {
    kv: b.SCAN_KV,
    fetch: (url, init) => fetch(url, init),
    plan: b.PLAN === 'paid' ? 'paid' : 'free',
    ...(b.GITHUB_TOKEN ? { githubToken: b.GITHUB_TOKEN } : {}),
    ...(b.NEBIUS_API_KEY ? { nebiusApiKey: b.NEBIUS_API_KEY } : {}),
    ...(b.TAVILY_API_KEY ? { tavilyApiKey: b.TAVILY_API_KEY } : {}),
    ...(b.CLASSIFIER_MODEL ? { classifierModel: b.CLASSIFIER_MODEL } : {}),
    ...(b.VERIFIER_MODEL ? { verifierModel: b.VERIFIER_MODEL } : {}),
  };
}

const RETRY = {
  retries: { limit: 2, delay: '5 seconds', backoff: 'exponential' as const },
  timeout: '5 minutes',
};

export class ScanWorkflow extends WorkflowEntrypoint<WorkerBindings, { id: string }> {
  async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep): Promise<void> {
    const env = jobEnv(this.env);
    const { id } = event.payload;
    let stage = 'plan';
    try {
      const batches = await step.do(
        'plan',
        RETRY,
        async () => (await stepPlan(env, id)).batches?.length ?? 0,
      );
      stage = 'scan';
      for (let i = 0; i < batches; i++) {
        // On the free plan an invocation gets 50 external subrequests, and consecutive steps can
        // share one invocation. A sleep lets the instance hibernate, so each batch starts in a
        // fresh invocation with a fresh budget (graveyard-dashboard task 1.4).
        if (i > 0) await step.sleep(`pause-${i}`, '1 second');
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
        await failJob(env, id, stage, err instanceof Error ? err.message : String(err));
        return stage;
      });
      throw err;
    }
  }
}
