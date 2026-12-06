import { describe, expect, it } from 'vitest';
import { ApiRequestError, isRetryableStatus } from './api';
import { backoffWithJitter, parseRetryAfter } from './backoff';

describe('backoffWithJitter', () => {
  const opts = { baseMs: 500, maxMs: 4000 };

  it('doubles the delay each attempt, half fixed and half random', () => {
    expect(backoffWithJitter(0, opts, () => 0)).toBe(250);
    expect(backoffWithJitter(0, opts, () => 1)).toBe(500);
    expect(backoffWithJitter(2, opts, () => 0)).toBe(1000);
    expect(backoffWithJitter(2, opts, () => 1)).toBe(2000);
  });

  it('never goes above maxMs', () => {
    expect(backoffWithJitter(20, opts, () => 1)).toBe(4000);
    expect(backoffWithJitter(20, opts, () => 0)).toBe(2000);
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and HTTP dates, capped at 60 s', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter('9999')).toBe(60_000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 8_000)).toBe(2000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});

describe('retryable statuses', () => {
  it('retries network errors, timeouts, 429 and 5xx, not other 4xx', () => {
    for (const status of [0, 408, 429, 500, 502, 503]) expect(isRetryableStatus(status)).toBe(true);
    for (const status of [400, 401, 404, 409, 422]) expect(isRetryableStatus(status)).toBe(false);
    expect(new ApiRequestError(429, null, 2000).retryable).toBe(true);
  });
});
