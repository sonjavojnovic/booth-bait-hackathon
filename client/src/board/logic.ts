// Pure helpers for the scoreboard (tested in logic.test.ts).

import type { BoardEntry, BoardSnapshot } from '@allnighter/shared';

/**
 * What the server sends. totalPlayers is an S3 extra not yet in the shared contract
 * (TODO(S3): see docs/CONTRACT_REQUESTS.md), so it is optional here.
 */
export type BoardData = BoardSnapshot & { totalPlayers?: number };

export const RECONNECT_BASE_MS = 500;
export const RECONNECT_MAX_MS = 5000;
export const POLL_INTERVAL_MS = 5000;

/** 500 ms, 1 s, 2 s, 4 s, then 5 s forever. `attempt` starts at 0. */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt));
}

/**
 * Runs that just entered the top list or improved their score there, to animate them.
 * Returns nothing on the first render (`previous` null), so the page does not flash on load.
 */
export function newTopEntries(previous: BoardEntry[] | null, next: BoardEntry[]): Set<string> {
  if (!previous) return new Set();
  const oldScores = new Map(previous.map((e) => [e.runId, e.score]));
  return new Set(
    next
      .filter((e) => !oldScores.has(e.runId) || oldScores.get(e.runId)! < e.score)
      .map((e) => e.runId),
  );
}

/** The link players should open: the server's public link, or this page's own origin. */
export function resolveJoinUrl(joinUrl: string | undefined, origin: string): string {
  const trimmed = joinUrl?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : origin;
}

/** Short form for the screen: no "https://" and no trailing slash. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/** 12345 -> "12,345" */
export function formatScore(score: number): string {
  return score.toLocaleString('en-US');
}
