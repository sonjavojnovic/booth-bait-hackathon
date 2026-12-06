import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../net/api';
import { backoffMs, isRetryable, retryWithinDeadline, TimeoutError, withTimeout } from './retry';

const OPTIONS = { totalMs: 8000, attemptMs: 3000, gapMs: 500 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('isRetryable', () => {
  it('retries network errors, timeouts, 5xx and 429 only', () => {
    expect(isRetryable(new ApiRequestError(0, null))).toBe(true);
    expect(isRetryable(new ApiRequestError(503, null))).toBe(true);
    expect(isRetryable(new ApiRequestError(429, null))).toBe(true);
    expect(isRetryable(new TimeoutError())).toBe(true);
    expect(isRetryable(new ApiRequestError(409, null))).toBe(false);
    expect(isRetryable(new ApiRequestError(404, null))).toBe(false);
  });
});

describe('withTimeout', () => {
  it('rejects when the promise is too slow', async () => {
    const slow = new Promise<string>(() => {});
    const result = withTimeout(slow, 1000);
    vi.advanceTimersByTime(1000);
    await expect(result).rejects.toBeInstanceOf(TimeoutError);
  });

  it('passes a fast result through', async () => {
    await expect(withTimeout(Promise.resolve(7), 1000)).resolves.toBe(7);
  });
});

describe('retryWithinDeadline', () => {
  it('returns the first success after failures', async () => {
    const send = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ApiRequestError(0, null))
      .mockRejectedValueOnce(new ApiRequestError(502, null))
      .mockResolvedValue('ok');
    const result = retryWithinDeadline(send, OPTIONS);
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ ok: true, value: 'ok' });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('stops right away on a non-retryable error', async () => {
    const error = new ApiRequestError(409, null);
    const send = vi.fn<() => Promise<string>>().mockRejectedValue(error);
    const result = await retryWithinDeadline(send, OPTIONS);
    expect(result).toEqual({ ok: false, reason: 'rejected', error });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('gives up as unreachable by the deadline when the server never answers', async () => {
    const send = vi.fn<() => Promise<string>>(() => new Promise(() => {}));
    let settledAt = -1;
    const start = Date.now();
    const result = retryWithinDeadline(send, OPTIONS).then((r) => {
      settledAt = Date.now() - start;
      return r;
    });
    await vi.advanceTimersByTimeAsync(OPTIONS.totalMs + 100);
    expect((await result).ok).toBe(false);
    expect(settledAt).toBeGreaterThan(0);
    expect(settledAt).toBeLessThanOrEqual(OPTIONS.totalMs);
    expect(await result).toMatchObject({ reason: 'unreachable' });
  });
});

describe('backoffMs', () => {
  it('doubles up to 5 s', () => {
    expect([0, 1, 2, 3, 10].map(backoffMs)).toEqual([1000, 2000, 4000, 5000, 5000]);
  });
});
