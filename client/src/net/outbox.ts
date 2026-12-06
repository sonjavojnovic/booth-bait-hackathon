// Persistent outbox for the one POST whose result must reach the server even if the signal
// drops: POST /api/run/:id/finish. Nothing else is queued (isQueueable): never the start
// request, which carries the player's email (personal data must not sit in localStorage). Each request is saved in localStorage before it is
// sent and removed only when the server answered. On the next page load (or when the phone is
// back online) whatever is left is sent again. Safe because every POST carries a clientRunId
// and the server answers a repeat with the same result.
//
// Paths are stored relative to the origin ("/api/..."). Limit: localStorage belongs to one
// origin, so entries saved under an old tunnel link stay there when the link changes; they are
// sent only if that same link works again. That is why the booth launcher keeps the tunnel alive.

import { backoffWithJitter, type BackoffOptions } from './backoff';

export interface OutboxEntry {
  key: string;
  path: string;
  body: { clientRunId: string };
  createdAt: number;
}

/** Minimal storage interface (localStorage in the browser, a Map in tests). */
export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface OutboxDeps {
  storage: OutboxStorage | null;
  /** Sends one request. Throws on failure. */
  send: (path: string, body: unknown) => Promise<unknown>;
  /** True when trying again might help (network down, timeout, 429, 5xx). */
  isRetryable: (error: unknown) => boolean;
  /** Server-requested wait (Retry-After), if any. */
  retryAfterMs?: (error: unknown) => number | undefined;
  /** Waits `ms`; may resolve early (for example when the phone comes back online). */
  sleep: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  backoff?: BackoffOptions;
  /** Entries older than this are dropped (default 12 h: the booth day is over). */
  maxAgeMs?: number;
  onSizeChange?: (size: number) => void;
}

export const OUTBOX_STORAGE_KEY = 'allnighter.outbox.v1';
const MAX_ENTRIES = 20;
const DEFAULT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const DEFAULT_OUTBOX_BACKOFF: BackoffOptions = { baseMs: 1000, maxMs: 20_000 };

/** Only the finish request may be stored. */
const QUEUEABLE_PATH = /^\/api\/run\/[^/?#]+\/finish$/;

/**
 * True for a finish request without personal data. The start request (nickname + email) and
 * anything carrying an `email` field are refused, so they never reach localStorage.
 */
export function isQueueable(path: string, body: unknown): boolean {
  if (!QUEUEABLE_PATH.test(path)) return false;
  return typeof body === 'object' && body !== null && !('email' in body);
}

/** send() was called with a request the outbox must not store (see isQueueable). */
export class OutboxRefusedError extends Error {
  constructor(path: string) {
    super(`Outbox only queues the finish request, not ${path}`);
  }
}

export class OutboxExpiredError extends Error {
  constructor() {
    super('Outbox entry expired');
  }
}

export interface Outbox {
  /** Saves the request, then sends it until the server answers. Same key -> same promise. */
  send<T>(path: string, body: { clientRunId: string }): Promise<T>;
  /** Sends every saved entry again (page load, back online). Never rejects. */
  flush(): void;
  size(): number;
}

function isEntry(value: unknown): value is OutboxEntry {
  if (typeof value !== 'object' || value === null) return false;
  const e = value as Record<string, unknown>;
  const body = e.body as Record<string, unknown> | null;
  return (
    typeof e.key === 'string' &&
    typeof e.path === 'string' &&
    e.path.startsWith('/') &&
    typeof e.createdAt === 'number' &&
    typeof body === 'object' &&
    body !== null &&
    typeof body.clientRunId === 'string' &&
    isQueueable(e.path, body)
  );
}

export function outboxKey(path: string, clientRunId: string): string {
  return `${path}#${clientRunId}`;
}

export function createOutbox(deps: OutboxDeps): Outbox {
  const now = deps.now ?? Date.now;
  const maxAgeMs = deps.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const backoff = deps.backoff ?? DEFAULT_OUTBOX_BACKOFF;
  const inFlight = new Map<string, Promise<unknown>>();
  // Used when localStorage is missing or full (private mode): still retries in this page.
  let memory: OutboxEntry[] = [];

  function read(): OutboxEntry[] {
    if (!deps.storage) return memory;
    try {
      const parsed: unknown = JSON.parse(deps.storage.getItem(OUTBOX_STORAGE_KEY) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
    } catch {
      return memory;
    }
  }

  function write(entries: OutboxEntry[]): void {
    memory = entries;
    try {
      deps.storage?.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Storage full or blocked: `memory` keeps the entries for this page.
    }
    deps.onSizeChange?.(entries.length);
  }

  const isExpired = (entry: OutboxEntry) => now() - entry.createdAt > maxAgeMs;

  function save(entry: OutboxEntry): void {
    const others = read().filter((e) => e.key !== entry.key && !isExpired(e));
    write([...others, entry].slice(-MAX_ENTRIES));
  }

  function remove(key: string): void {
    const entries = read();
    const left = entries.filter((e) => e.key !== key);
    if (left.length !== entries.length) write(left);
  }

  async function deliverLoop(entry: OutboxEntry): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      if (isExpired(entry)) {
        remove(entry.key);
        throw new OutboxExpiredError();
      }
      try {
        const result = await deps.send(entry.path, entry.body);
        remove(entry.key);
        return result;
      } catch (error) {
        if (!deps.isRetryable(error)) {
          remove(entry.key); // 4xx such as 422 implausible: sending again gives the same answer.
          throw error;
        }
        const wait = deps.retryAfterMs?.(error) ?? backoffWithJitter(attempt, backoff, deps.random);
        await deps.sleep(wait);
      }
    }
  }

  function deliver(entry: OutboxEntry): Promise<unknown> {
    const running = inFlight.get(entry.key);
    if (running) return running;
    const promise = deliverLoop(entry).finally(() => inFlight.delete(entry.key));
    inFlight.set(entry.key, promise);
    return promise;
  }

  return {
    send<T>(path: string, body: { clientRunId: string }): Promise<T> {
      if (!isQueueable(path, body)) return Promise.reject(new OutboxRefusedError(path));
      const key = outboxKey(path, body.clientRunId);
      const existing = read().find((e) => e.key === key);
      const entry = existing ?? { key, path, body, createdAt: now() };
      if (!existing) save(entry);
      return deliver(entry) as Promise<T>;
    },
    flush(): void {
      // Always rewrite: also clears anything read() refused (old versions, other paths).
      const fresh = read().filter((e) => !isExpired(e));
      write(fresh);
      for (const entry of fresh) deliver(entry).catch(() => undefined);
    },
    size: () => read().length,
  };
}
