/**
 * Worker entry point: the Hono API plus the Workflow class. Static assets are served by the
 * platform for everything outside `/api/*` (see `wrangler.jsonc`).
 */
import { createApp } from './app.js';
import { jobEnv, ScanWorkflow, type WorkerBindings } from './workflow.js';

export { ScanWorkflow };

const app = createApp({
  // Bindings arrive per request; the app is built once, so they are read through `current`.
  env: () => jobEnv(current as WorkerBindings),
  start: async (id) => {
    await (current as WorkerBindings).SCAN_WORKFLOW.create({ id, params: { id } });
  },
});

let current: WorkerBindings | undefined;

export default {
  fetch(request: Request, env: WorkerBindings): Promise<Response> | Response {
    current = env;
    return app.fetch(request, env);
  },
};
