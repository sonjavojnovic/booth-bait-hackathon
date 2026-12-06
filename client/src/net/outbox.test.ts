import { describe, expect, it, vi } from 'vitest';
import {
  createOutbox,
  isQueueable,
  OUTBOX_STORAGE_KEY,
  OutboxExpiredError,
  OutboxRefusedError,
  type OutboxDeps,
} from './outbox';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

const isRetryable = (e: unknown) => !(e instanceof HttpError) || e.status >= 500;
const noSleep = () => Promise.resolve();

function setup(send: OutboxDeps['send'], storage = new MemoryStorage(), extra = {}) {
  const outbox = createOutbox({ storage, send, isRetryable, sleep: noSleep, ...extra });
  return { outbox, storage };
}

const BODY = { clientRunId: 'run-1', floors: 3 };
const PATH = '/api/run/abc/finish';

describe('outbox', () => {
  it('saves the request before sending and removes it after the server answered', async () => {
    const storage = new MemoryStorage();
    const send = vi.fn(async () => {
      expect(JSON.parse(storage.getItem(OUTBOX_STORAGE_KEY)!)).toHaveLength(1);
      return { score: 42 };
    });
    const { outbox } = setup(send, storage);
    await expect(outbox.send(PATH, BODY)).resolves.toEqual({ score: 42 });
    expect(outbox.size()).toBe(0);
    expect(send).toHaveBeenCalledWith(PATH, BODY);
  });

  it('retries network errors and server errors with the same body until it works', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValueOnce(new HttpError(502))
      .mockResolvedValueOnce({ score: 7 });
    const sleep = vi.fn(noSleep);
    const { outbox } = setup(send, new MemoryStorage(), { sleep });
    await expect(outbox.send(PATH, BODY)).resolves.toEqual({ score: 7 });
    expect(send).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.every(([, body]) => body === BODY)).toBe(true);
  });

  it('waits for Retry-After when the server asks for it', async () => {
    const send = vi.fn().mockRejectedValueOnce(new HttpError(503)).mockResolvedValueOnce('ok');
    const sleep = vi.fn(noSleep);
    const { outbox } = setup(send, new MemoryStorage(), { sleep, retryAfterMs: () => 4000 });
    await outbox.send(PATH, BODY);
    expect(sleep).toHaveBeenCalledWith(4000);
  });

  it('drops the entry and rejects on a non-retryable error (e.g. 422)', async () => {
    const { outbox } = setup(vi.fn().mockRejectedValue(new HttpError(422)));
    await expect(outbox.send(PATH, BODY)).rejects.toBeInstanceOf(HttpError);
    expect(outbox.size()).toBe(0);
  });

  it('joins the delivery already running for the same run instead of sending twice', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const send = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const { outbox } = setup(send);
    const first = outbox.send(PATH, BODY);
    const second = outbox.send(PATH, BODY);
    answer({ score: 1 });
    await expect(Promise.all([first, second])).resolves.toEqual([{ score: 1 }, { score: 1 }]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends entries left from an earlier page load on flush (after a reload)', async () => {
    const storage = new MemoryStorage();
    const pending = new Promise(() => undefined); // The first page never got an answer.
    setup(() => pending, storage).outbox.send(PATH, BODY);
    expect(JSON.parse(storage.getItem(OUTBOX_STORAGE_KEY)!)).toHaveLength(1);

    const send = vi.fn().mockResolvedValue({ score: 9 });
    const reloaded = setup(send, storage).outbox;
    expect(reloaded.size()).toBe(1);
    reloaded.flush();
    await vi.waitFor(() => expect(reloaded.size()).toBe(0));
    expect(send).toHaveBeenCalledWith(PATH, BODY);
  });

  it('drops entries older than maxAgeMs', async () => {
    let time = 0;
    const send = vi.fn().mockRejectedValue(new TypeError('offline'));
    const sleep = vi.fn(async () => {
      time += 1000;
    });
    const { outbox } = setup(send, new MemoryStorage(), { now: () => time, maxAgeMs: 2500, sleep });
    await expect(outbox.send(PATH, BODY)).rejects.toBeInstanceOf(OutboxExpiredError);
    expect(outbox.size()).toBe(0);
  });

  it('still retries in memory when storage is broken', async () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const send = vi.fn().mockRejectedValueOnce(new TypeError('x')).mockResolvedValueOnce('ok');
    const outbox = createOutbox({ storage: broken, send, isRetryable, sleep: noSleep });
    await expect(outbox.send(PATH, BODY)).resolves.toBe('ok');
  });

  it('ignores garbage in storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(OUTBOX_STORAGE_KEY, '[{"key":1},"x",null]');
    expect(setup(vi.fn(), storage).outbox.size()).toBe(0);
    storage.setItem(OUTBOX_STORAGE_KEY, 'not json');
    expect(setup(vi.fn(), storage).outbox.size()).toBe(0);
  });

  it('reports its size', async () => {
    const sizes: number[] = [];
    const outbox = createOutbox({
      storage: new MemoryStorage(),
      send: async () => 'ok',
      isRetryable,
      sleep: noSleep,
      onSizeChange: (n) => sizes.push(n),
    });
    await outbox.send(PATH, BODY);
    expect(sizes).toEqual([1, 0]);
  });

  describe('personal data (contract v3)', () => {
    const START = { clientRunId: 'run-1', nickname: 'Ada', email: 'ada@example.invalid' };

    it('queues only the finish request', () => {
      expect(isQueueable(PATH, BODY)).toBe(true);
      expect(isQueueable('/api/run/start', START)).toBe(false);
      expect(isQueueable('/api/run/abc/revival/answer', { clientRunId: 'x' })).toBe(false);
      expect(isQueueable('/api/admin/reset', { clientRunId: 'x' })).toBe(false);
      expect(isQueueable(PATH, { ...BODY, email: 'ada@example.invalid' })).toBe(false);
    });

    it('refuses the start request and never writes it (or the email) to storage', async () => {
      const storage = new MemoryStorage();
      const send = vi.fn();
      const { outbox } = setup(send, storage);
      await expect(outbox.send('/api/run/start', START)).rejects.toBeInstanceOf(OutboxRefusedError);
      expect(send).not.toHaveBeenCalled();
      expect(storage.data.size).toBe(0);
    });

    it('drops a stored start request (or anything with an email) on flush', () => {
      const storage = new MemoryStorage();
      const stored = [
        { key: 'a', path: '/api/run/start', body: START, createdAt: Date.now() },
        {
          key: 'b',
          path: PATH,
          body: { ...BODY, email: 'x@example.invalid' },
          createdAt: Date.now(),
        },
      ];
      storage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(stored));
      const send = vi.fn();
      const { outbox } = setup(send, storage);
      outbox.flush();
      expect(send).not.toHaveBeenCalled();
      expect(storage.getItem(OUTBOX_STORAGE_KEY)).toBe('[]');
    });
  });
});
