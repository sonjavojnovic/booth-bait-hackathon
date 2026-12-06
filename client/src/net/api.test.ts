import { afterEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Loads api.ts fresh, with a fake localStorage and fetch (it reads them when it loads). */
async function loadApi(fetchMock: typeof fetch) {
  vi.resetModules();
  const storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('fetch', fetchMock);
  const module = await import('./api');
  return { ...module, storage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isRetryableStatus', () => {
  it('retries network errors, timeouts, 429 and 5xx', () => {
    return import('./api').then(({ isRetryableStatus }) => {
      for (const status of [0, 408, 429, 500, 502, 503])
        expect(isRetryableStatus(status)).toBe(true);
    });
  });

  it('never retries 409 (email_already_played) or other 4xx', () => {
    return import('./api').then(({ isRetryableStatus }) => {
      for (const status of [400, 401, 404, 409, 422]) expect(isRetryableStatus(status)).toBe(false);
    });
  });
});

describe('api.startRun (contract v3: email)', () => {
  const START = { clientRunId: 'cr-1', nickname: 'Ada', email: 'ada@example.invalid' };

  it('fails at once on 409 email_already_played, without retrying', async () => {
    const fetchMock = vi.fn(async () =>
      json(409, { error: 'This email already played tonight.', code: 'email_already_played' }),
    );
    const { api, ApiRequestError } = await loadApi(fetchMock as unknown as typeof fetch);
    const error = await api.startRun(START).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as InstanceType<typeof ApiRequestError>).status).toBe(409);
    expect((error as InstanceType<typeof ApiRequestError>).body?.code).toBe('email_already_played');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never stores the start request or the email in localStorage', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(json(200, { runId: 'r1' }));
    const { api, storage } = await loadApi(fetchMock as unknown as typeof fetch);
    await api.startRun(START);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Same clientRunId and email on the retry.
    const bodies = fetchMock.mock.calls.map(([, init]) => (init as RequestInit).body);
    expect(bodies[0]).toBe(bodies[1]);
    expect([...storage.data.values()].join('')).not.toContain('@');
  });
});
