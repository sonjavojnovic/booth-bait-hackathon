import { describe, expect, it } from 'vitest';
import type { BoardEntry } from '@allnighter/shared';
import { displayUrl, formatScore, newTopEntries, reconnectDelayMs, resolveJoinUrl } from './logic';

const entry = (runId: string, score: number): BoardEntry => ({
  runId,
  nickname: runId,
  score,
  floors: 0,
  tier: null,
  finishedAt: 0,
});

describe('reconnectDelayMs', () => {
  it('doubles from 500 ms and stops at 5 s', () => {
    expect([0, 1, 2, 3, 4, 10].map(reconnectDelayMs)).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
  });
});

describe('newTopEntries', () => {
  it('is empty on the first render', () => {
    expect(newTopEntries(null, [entry('a', 1)]).size).toBe(0);
  });

  it('finds new and improved runs', () => {
    const before = [entry('a', 100), entry('b', 50)];
    const after = [entry('c', 120), entry('a', 100), entry('b', 80)];
    expect([...newTopEntries(before, after)].sort()).toEqual(['b', 'c']);
  });
});

describe('join url', () => {
  it('falls back to the page origin when the server has no public link', () => {
    expect(resolveJoinUrl('', 'http://localhost:5173')).toBe('http://localhost:5173');
    expect(resolveJoinUrl(' https://x.trycloudflare.com ', 'http://localhost')).toBe(
      'https://x.trycloudflare.com',
    );
  });

  it('shortens the link for display', () => {
    expect(displayUrl('https://x.trycloudflare.com/')).toBe('x.trycloudflare.com');
  });
});

describe('formatScore', () => {
  it('adds thousands separators', () => {
    expect(formatScore(12345)).toBe('12,345');
  });
});
