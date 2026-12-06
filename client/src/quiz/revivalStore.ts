// Keeps each run's prefetched revival question in memory and in sessionStorage,
// so the question can still show when the phone is offline at 0 hearts.

import type { Question } from '@allnighter/shared';

/** The storage functions we use; sessionStorage in the browser, a fake in tests. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

const KEY_PREFIX = 'allnighter.revival.';

export function storageKey(runId: string): string {
  return KEY_PREFIX + runId;
}

/** Checks the shape of a stored question; anything else is ignored. */
export function isQuestion(value: unknown): value is Question {
  if (typeof value !== 'object' || value === null) return false;
  const q = value as Record<string, unknown>;
  return (
    typeof q.id === 'string' &&
    typeof q.text === 'string' &&
    typeof q.topic === 'string' &&
    Array.isArray(q.options) &&
    q.options.length >= 2 &&
    q.options.every((o) => typeof o === 'string')
  );
}

export interface RevivalStore {
  get(runId: string): Question | null;
  set(runId: string, question: Question): void;
}

export function createRevivalStore(storage: KeyValueStorage | null): RevivalStore {
  const memory = new Map<string, Question>();
  return {
    get(runId) {
      const cached = memory.get(runId);
      if (cached) return cached;
      try {
        const raw = storage?.getItem(storageKey(runId));
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        if (!isQuestion(parsed)) return null;
        memory.set(runId, parsed);
        return parsed;
      } catch {
        return null; // Storage disabled or broken JSON: treat as not prefetched.
      }
    },
    set(runId, question) {
      memory.set(runId, question);
      try {
        storage?.setItem(storageKey(runId), JSON.stringify(question));
      } catch {
        // Private mode or full storage: memory is enough for this page.
      }
    },
  };
}

/** sessionStorage if the browser allows it, else null. */
export function browserSessionStorage(): KeyValueStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
