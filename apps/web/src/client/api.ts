/** Client side of the scan API. Types come from the worker; nothing else is shared. */
import type { JobView } from '../worker/scan-job.js';

export type { JobReport, JobView } from '../worker/scan-job.js';

export interface ApiError {
  readonly error: string;
  readonly message: string;
  readonly retryAfterSeconds?: number;
}

export class ScanApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds: number | undefined;
  constructor(status: number, body: ApiError) {
    super(body.message);
    this.name = 'ScanApiError';
    this.code = body.error;
    this.status = status;
    this.retryAfterSeconds = body.retryAfterSeconds;
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res
    .json()
    .catch(() => ({ error: 'internal', message: 'The server sent an unreadable answer.' }))) as T &
    ApiError;
  if (!res.ok) throw new ScanApiError(res.status, body);
  return body;
}

export interface StartScanInput {
  readonly repo: string;
  readonly ref?: string;
  readonly subdirectory?: string;
}

export async function startScan(input: StartScanInput, f: typeof fetch = fetch): Promise<string> {
  const res = await f('/api/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return (await parse<{ jobId: string }>(res)).jobId;
}

export async function fetchJob(id: string, f: typeof fetch = fetch): Promise<JobView> {
  return parse<JobView>(await f(`/api/scan/${encodeURIComponent(id)}`));
}

export const patchUrl = (id: string): string => `/api/scan/${encodeURIComponent(id)}/patch`;
