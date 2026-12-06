// Retry timing for the network layer. Pure, so it is easy to test.

export interface BackoffOptions {
  /** Delay before the first retry (before jitter). */
  baseMs: number;
  /** The delay never grows above this (before jitter). */
  maxMs: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 15_000 };

/**
 * Exponential backoff with "equal jitter": half the delay is fixed, half is random.
 * The random half stops many phones that lost signal together from retrying in lockstep.
 * attempt 0 -> 250..500 ms, 1 -> 500..1000 ms, 2 -> 1..2 s, ... capped at maxMs.
 */
export function backoffWithJitter(
  attempt: number,
  options: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): number {
  const cap = Math.min(options.maxMs, options.baseMs * 2 ** Math.max(0, attempt));
  return Math.round(cap / 2 + (random() * cap) / 2);
}

/** Parses a Retry-After header (seconds or an HTTP date) into ms, or undefined. */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(0, date - now), 60_000);
}
