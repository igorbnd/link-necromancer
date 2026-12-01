/**
 * Per-IP rate limiting (task 4.2). On Workers this is a security control, not only a cost
 * control: our requests come from Cloudflare's network, and an origin that trusts those ranges
 * must not be reachable at a visitor's chosen rate.
 *
 * Fixed windows in KV. KV is eventually consistent, so a burst across two edge locations can
 * slip a few extra requests through; the ceilings are set with that slack in mind.
 */
import type { KvLike } from './kv.js';

export interface RateLimits {
  readonly perMinute: number;
  readonly perHour: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { perMinute: 3, perHour: 20 };

export type RateDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly retryAfterSeconds: number };

async function bump(kv: KvLike, key: string, ttl: number): Promise<number> {
  const n = Number((await kv.get(key)) ?? '0') + 1;
  await kv.put(key, String(n), { expirationTtl: ttl });
  return n;
}

/**
 * Count one request from `ip`. A rejected request still counts toward the window it hit, so a
 * client that keeps hammering stays blocked instead of getting one request through per retry.
 */
export async function checkRate(
  kv: KvLike,
  ip: string,
  limits: RateLimits = DEFAULT_RATE_LIMITS,
  nowMs: number = Date.now(),
): Promise<RateDecision> {
  const minute = Math.floor(nowMs / 60_000);
  const hour = Math.floor(nowMs / 3_600_000);
  const perMinute = await bump(kv, `rl:m:${ip}:${minute}`, 120);
  const perHour = await bump(kv, `rl:h:${ip}:${hour}`, 7200);

  if (perMinute > limits.perMinute) {
    return { ok: false, retryAfterSeconds: Math.max(1, 60 - Math.floor((nowMs / 1000) % 60)) };
  }
  if (perHour > limits.perHour) {
    return { ok: false, retryAfterSeconds: Math.max(1, 3600 - Math.floor((nowMs / 1000) % 3600)) };
  }
  return { ok: true };
}

/** The client address Cloudflare saw. Anything else is spoofable and is not used. */
export function clientIp(headers: Headers): string {
  return headers.get('cf-connecting-ip') ?? 'unknown';
}
