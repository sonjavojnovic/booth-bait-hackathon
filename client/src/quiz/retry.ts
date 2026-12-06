// Small network helpers for the revival and results screens.
// TODO(S6 booth): when client/src/net/api.ts has its retry queue, these loops can use it.

import { ApiRequestError } from '../net/api';

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class TimeoutError extends Error {
  constructor() {
    super('Request timed out');
  }
}

/** Rejects with TimeoutError if `promise` takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** True when trying again might help: offline, timeout, server error or rate limit. */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return true;
  return error.retryable || error.status === 429;
}

/** HTTP status of an API error, or 0 for network errors and timeouts. */
export function errorStatus(error: unknown): number {
  return error instanceof ApiRequestError ? error.status : 0;
}

export type DeadlineResult<T> =
  { ok: true; value: T } | { ok: false; reason: 'unreachable' | 'rejected'; error: unknown };

export interface DeadlineOptions {
  /** Give up after this long in total. */
  totalMs: number;
  /** Longest wait for one attempt. */
  attemptMs: number;
  /** Pause between attempts. */
  gapMs: number;
}

/**
 * Calls `send` until it succeeds, a non-retryable error comes back ('rejected'),
 * or `totalMs` has passed ('unreachable'). Never rejects and never runs past the deadline.
 */
export async function retryWithinDeadline<T>(
  send: () => Promise<T>,
  { totalMs, attemptMs, gapMs }: DeadlineOptions,
): Promise<DeadlineResult<T>> {
  const deadline = Date.now() + totalMs;
  let lastError: unknown = new TimeoutError();
  while (Date.now() < deadline) {
    const left = deadline - Date.now();
    try {
      return { ok: true, value: await withTimeout(send(), Math.min(attemptMs, left)) };
    } catch (error) {
      lastError = error;
      if (!isRetryable(error)) return { ok: false, reason: 'rejected', error };
    }
    const pause = Math.min(gapMs, deadline - Date.now());
    if (pause > 0) await sleep(pause);
  }
  return { ok: false, reason: 'unreachable', error: lastError };
}

/** Backoff for retry-forever loops: 1 s, 2 s, 4 s, then 5 s. */
export function backoffMs(attempt: number): number {
  return Math.min(5000, 1000 * 2 ** attempt);
}
