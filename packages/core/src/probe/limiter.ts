/**
 * Politeness limits (requirement 4.4, task 7.3): per-host concurrency and minimum start interval,
 * plus a global concurrency cap. Hosts are keyed by full hostname; the registrable-domain bucket
 * from the design is deferred (see the spec's Deviations).
 *
 * Order matters: the host slot is taken before the global slot. Taking the global slot first would
 * let 16 requests to one slow host fill the whole global budget while they wait their turn.
 */
export interface LimiterOptions {
  readonly perHostConcurrency: number;
  readonly perHostMinIntervalMs: number;
  readonly globalConcurrency: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface Limiter {
  run<T>(host: string, task: () => Promise<T>): Promise<T>;
}

class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];
  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    } else this.active++;
    // A waiter inherits the releasing task's slot, so `active` is unchanged on handoff.
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) next();
      else this.active--;
    };
  }
}

interface HostState {
  readonly slots: Semaphore;
  /** Earliest time the next request to this host may start. */
  nextStart: number;
}

export function createLimiter(o: LimiterOptions): Limiter {
  const now = o.now ?? (() => Date.now());
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const global = new Semaphore(o.globalConcurrency);
  const hosts = new Map<string, HostState>();

  return {
    async run(host, task) {
      let state = hosts.get(host);
      if (!state) {
        state = { slots: new Semaphore(o.perHostConcurrency), nextStart: 0 };
        hosts.set(host, state);
      }
      const releaseHost = await state.slots.acquire();
      try {
        // Reserve the start time synchronously so concurrent callers cannot share a slot in time.
        const start = Math.max(now(), state.nextStart);
        state.nextStart = start + o.perHostMinIntervalMs;
        const wait = start - now();
        if (wait > 0) await sleep(wait);
        const releaseGlobal = await global.acquire();
        try {
          return await task();
        } finally {
          releaseGlobal();
        }
      } finally {
        releaseHost();
      }
    },
  };
}
