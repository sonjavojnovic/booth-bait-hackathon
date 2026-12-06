import { describe, expect, it } from 'vitest';
import type { Question } from '@allnighter/shared';
import { createRevivalStore, isQuestion, storageKey, type KeyValueStorage } from './revivalStore';

const QUESTION: Question = { id: 'q', text: 'Q?', options: ['a', 'b', 'c'], topic: 'ide' };

function fakeStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

describe('revival store', () => {
  it('keeps the question in memory and in storage', () => {
    const storage = fakeStorage();
    createRevivalStore(storage).set('run1', QUESTION);
    // A new store (e.g. after a reload) reads it back from storage.
    expect(createRevivalStore(storage).get('run1')).toEqual(QUESTION);
    expect(storage.data.has(storageKey('run1'))).toBe(true);
  });

  it('returns null for unknown runs and broken data', () => {
    const storage = fakeStorage();
    storage.setItem(storageKey('bad'), '{not json');
    storage.setItem(storageKey('shape'), JSON.stringify({ id: 'x' }));
    const store = createRevivalStore(storage);
    expect(store.get('missing')).toBeNull();
    expect(store.get('bad')).toBeNull();
    expect(store.get('shape')).toBeNull();
  });

  it('works without storage and survives a throwing storage', () => {
    const memoryOnly = createRevivalStore(null);
    memoryOnly.set('run1', QUESTION);
    expect(memoryOnly.get('run1')).toEqual(QUESTION);

    const throwing: KeyValueStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const store = createRevivalStore(throwing);
    expect(() => store.set('run2', QUESTION)).not.toThrow();
    expect(store.get('run2')).toEqual(QUESTION);
    expect(store.get('other')).toBeNull();
  });

  it('accepts only the public question shape', () => {
    expect(isQuestion(QUESTION)).toBe(true);
    expect(isQuestion({ ...QUESTION, options: 'abc' })).toBe(false);
    expect(isQuestion(null)).toBe(false);
  });
});
