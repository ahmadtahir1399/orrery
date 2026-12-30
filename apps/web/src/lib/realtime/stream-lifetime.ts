/**
 * Lifetime of one `/api/events/stream` response.
 *
 * Serverless platforms kill a function that is still streaming at their
 * duration limit (Vercel: 300s by default). A killed stream is logged as a
 * function timeout and the client only notices through a network error, so
 * events published during its backoff and reconnect are lost. The route
 * instead announces a handover with a `reconnect` event before the limit, and
 * keeps delivering for a short grace window while the client opens its
 * replacement stream, then closes cleanly.
 */

/** Default stream lifetime: comfortably under a 300s function limit. */
export const DEFAULT_STREAM_LIFETIME_MS = 240_000;
/** Time the old stream keeps delivering after announcing the handover. */
export const STREAM_HANDOVER_GRACE_MS = 15_000;
/** Lower bound so a misconfiguration cannot turn the stream into polling. */
export const MIN_STREAM_LIFETIME_MS = 30_000;
/** Lifetimes are shortened by up to this fraction so tabs do not reconnect in lockstep. */
export const STREAM_LIFETIME_JITTER = 0.1;

/** SSE frame that tells the client to open its replacement stream now. */
export const STREAM_RECONNECT_EVENT = 'reconnect';

/**
 * Resolve the configured lifetime (`SSE_STREAM_MAX_LIFETIME_MS`). Invalid or
 * too-small values fall back to the default or the minimum respectively.
 */
export function resolveStreamLifetimeMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_STREAM_LIFETIME_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_STREAM_LIFETIME_MS;
  return Math.max(MIN_STREAM_LIFETIME_MS, Math.floor(parsed));
}

/** Apply jitter: the result is in `(lifetime * (1 - jitter), lifetime]`. */
export function jitterStreamLifetimeMs(lifetimeMs: number, random: () => number = Math.random) {
  return Math.round(lifetimeMs * (1 - STREAM_LIFETIME_JITTER * random()));
}
