// Pure game rules: climb speed, momentum, hearts and the score preview.
// No DOM, no canvas: everything here is covered by vitest tests in __tests__/.
//
// Climb speed: the preset gives the speed of a PERFECT player
// (climbSpeedStart + climbAcceleration * seconds), the same formula the server uses in
// maxPlausibleFloors(). The real speed is that times a "momentum factor" between
// minSpeedFactor and 1: every Air boost adds momentum, losing a heart and idling lose it.
// So skilled players climb higher, and no one can climb faster than the server allows.
// A slower camera also keeps windows on screen longer, which helps players who struggle.

import { computeScore, type DifficultyPreset, type FinishRunRequest } from '@allnighter/shared';

/** Gameplay tuning that is not in config/game.json (it does not affect plausibility). */
export const TUNING = {
  /** Speed factor at zero momentum. Momentum 1 gives factor 1 (the preset speed). */
  minSpeedFactor: 0.55,
  momentumStart: 0.25,
  /** Momentum added per Air boost. */
  momentumPerBoost: 0.06,
  /** Fraction of momentum kept after losing a heart. */
  momentumKeptOnHeartLost: 0.5,
  /** Momentum lost per second. */
  momentumDecayPerSec: 0.05,
  /**
   * A second tap on a window boosted less than this long ago is ignored instead of costing
   * a heart: a finger bounce or a double tap is not a mistake.
   */
  doubleTapGraceMs: 400,
  /**
   * After a revival, lit windows that leave the frame during this time cost no heart, so the
   * one heart you just won is not lost to a window you had no time to reach.
   */
  reviveGraceMs: 2000,
} as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Momentum 0..1 to a speed factor minSpeedFactor..1. */
export function speedFactor(momentum: number): number {
  const m = clamp(momentum, 0, 1);
  return TUNING.minSpeedFactor + (1 - TUNING.minSpeedFactor) * m;
}

/** Fastest possible climb speed (floors per second) at `elapsedMs`. */
export function maxClimbSpeed(preset: DifficultyPreset, elapsedMs: number): number {
  return preset.climbSpeedStart + preset.climbAcceleration * (elapsedMs / 1000);
}

/** Actual climb speed in floors per second. */
export function climbSpeed(preset: DifficultyPreset, elapsedMs: number, momentum: number): number {
  return maxClimbSpeed(preset, elapsedMs) * speedFactor(momentum);
}

export function momentumAfterBoost(momentum: number): number {
  return clamp(momentum + TUNING.momentumPerBoost, 0, 1);
}

export function momentumAfterHeartLost(momentum: number): number {
  return clamp(momentum * TUNING.momentumKeptOnHeartLost, 0, 1);
}

export function momentumAfterDecay(momentum: number, dtMs: number): number {
  return clamp(momentum - (TUNING.momentumDecayPerSec * dtMs) / 1000, 0, 1);
}

/** The run numbers sent to POST /api/run/:id/finish (without clientRunId). */
export type RunSummary = Omit<FinishRunRequest, 'clientRunId'>;

/** Hearts lost so far. The server checks this is between maxHearts and maxHearts + granted. */
export function heartsLost(summary: Pick<RunSummary, 'misTaps' | 'missedWindows'>): number {
  return summary.misTaps + summary.missedWindows;
}

/** Score for display only. The server computes the real score. */
export function scorePreview(
  summary: Pick<RunSummary, 'floors' | 'durationMs'>,
  revivalCorrect: boolean,
  preset: DifficultyPreset,
): number {
  return computeScore(
    {
      floors: summary.floors,
      survivalMs: summary.durationMs,
      revivalCorrect: revivalCorrect ? 1 : 0,
    },
    preset,
  );
}
