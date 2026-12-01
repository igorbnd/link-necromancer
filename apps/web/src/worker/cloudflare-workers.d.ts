/**
 * The few Cloudflare Workers types this app uses, declared here instead of adding
 * `@cloudflare/workers-types`, which redefines `fetch`, `Response` and friends and would conflict
 * with the Node and DOM types the rest of the repository typechecks against.
 */
declare module 'cloudflare:workers' {
  export interface WorkflowEvent<T> {
    readonly payload: Readonly<T>;
    readonly instanceId: string;
  }
  export interface WorkflowStepConfig {
    retries?: {
      limit: number;
      delay: string | number;
      backoff?: 'constant' | 'linear' | 'exponential';
    };
    timeout?: string | number;
  }
  export interface WorkflowStep {
    do<T>(name: string, callback: () => Promise<T>): Promise<T>;
    do<T>(name: string, config: WorkflowStepConfig, callback: () => Promise<T>): Promise<T>;
    sleep(name: string, duration: string | number): Promise<void>;
  }
  export abstract class WorkflowEntrypoint<Env = unknown, Params = unknown> {
    protected ctx: unknown;
    protected env: Env;
    constructor(ctx: unknown, env: Env);
    abstract run(event: Readonly<WorkflowEvent<Params>>, step: WorkflowStep): Promise<unknown>;
  }
}
