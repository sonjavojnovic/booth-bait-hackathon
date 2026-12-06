// Data passed between screens, nickname rules and run ids.

import type { DifficultyPreset, FinishRunRequest, PresetName } from '@allnighter/shared';

/** router.go('game', data): what the intro hands to the game. */
export interface GameStartData {
  runId: string;
  clientRunId: string;
  nickname: string;
  seed: number;
  presetName: PresetName;
  preset: DifficultyPreset;
}

/**
 * router.go('results', data): what the game hands to the results screen (S4).
 * `summary` is the body for POST /api/run/:id/finish; the results screen sends it and retries.
 */
export interface ResultsHandoff {
  runId: string;
  clientRunId: string;
  summary: FinishRunRequest;
}

export const NICKNAME_MIN = 3;
export const NICKNAME_MAX = 12;
const NICKNAME_KEY = 'allnighter.nickname';

export type NicknameCheck = { ok: true; value: string } | { ok: false; error: string };

/** Trims, collapses inner spaces and checks the 3-12 character rule. */
export function checkNickname(raw: string): NicknameCheck {
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length < NICKNAME_MIN)
    return { ok: false, error: `At least ${NICKNAME_MIN} characters` };
  if (value.length > NICKNAME_MAX)
    return { ok: false, error: `At most ${NICKNAME_MAX} characters` };
  return { ok: true, value };
}

export function loadNickname(): string {
  try {
    return localStorage.getItem(NICKNAME_KEY) ?? '';
  } catch {
    return ''; // Private mode or storage disabled.
  }
}

export function saveNickname(nickname: string): void {
  try {
    localStorage.setItem(NICKNAME_KEY, nickname);
  } catch {
    // Not saved: the player just types it again next time.
  }
}

/** Unique id for idempotent POSTs. crypto.randomUUID needs https, so fall back on plain http (LAN dev). */
export function newClientRunId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
