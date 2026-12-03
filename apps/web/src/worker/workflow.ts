/**
 * The scan Workflow (task 4.4). Durable execution: each step is retried on its own, state
 * persists between steps, and an instance resumes after a crash from the last finished step.
 *
 * The step sequence lives in `run.ts`; the steps only call the functions in `scan-job.ts` and
 * return small values, because a step result is persisted and large payloads belong in KV.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { KvLike } from './kv.js';
import { runScan } from './run.js';
import type { JobEnv } from './scan-job.js';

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

export class ScanWorkflow extends WorkflowEntrypoint<WorkerBindings, { id: string }> {
  async run(event: Readonly<WorkflowEvent<{ id: string }>>, step: WorkflowStep): Promise<void> {
    await runScan(jobEnv(this.env), event.payload.id, step);
  }
}
