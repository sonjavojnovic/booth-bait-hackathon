// Pure formatting helpers for the admin page (tested in format.test.ts).

import type { PresetSummary, RunsBucket } from './types';

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** "21:45" in the browser's time zone. */
export function clockTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function revivalLabel(revivalCorrect: 0 | 1 | null): string {
  if (revivalCorrect === 1) return 'revived';
  if (revivalCorrect === 0) return 'wrong';
  return '-';
}

export function presetDetails(preset: PresetSummary): string {
  const lit = `${percent(preset.litChanceStart)}-${percent(preset.litChanceMax)} lit`;
  const revivals = preset.maxRevivals === 1 ? '1 revival' : `${preset.maxRevivals} revivals`;
  return `${preset.maxHearts} hearts, ${revivals}, ${lit}`;
}

/** Bar heights in percent of the tallest bar (all 0 when there are no runs). */
export function barHeights(buckets: RunsBucket[]): number[] {
  const max = Math.max(0, ...buckets.map((b) => b.count));
  return buckets.map((b) => (max === 0 ? 0 : Math.round((b.count / max) * 100)));
}

/** Message after "Allow replay": released, or why not. */
export function replayMessage(nickname: string, released: boolean, hadEmail: boolean): string {
  if (released) return `${nickname}: released, they can play again`;
  return hadEmail
    ? `${nickname}: already finished, can't release`
    : `${nickname}: no email stored, nothing to release`;
}
