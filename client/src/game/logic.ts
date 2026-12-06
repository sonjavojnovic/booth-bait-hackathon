// Pure game rules: climb speed, momentum, spawning, burnout, score preview.
// No DOM, no canvas: everything here is covered by vitest tests in __tests__/.
//
// Climb speed: the preset gives the speed of a PERFECT player
// (climbSpeedStart + climbAcceleration * seconds), the same formula the server uses in
// maxPlausibleFloors(). The real speed is that times a "momentum factor" between
// MIN_SPEED_FACTOR and 1: every Air boost adds momentum, burnouts and idling lose it.
// So skilled players climb higher, and no one can climb faster than the server allows.

import { computeScore, type DifficultyPreset } from '@allnighter/shared';
import { isSpawnableFloor, visibleFloors, type WindowRef } from './layout';
import type { Rng } from './rng';

/** Gameplay tuning that is not in config/game.json (it does not affect plausibility). */
export const TUNING = {
  /** Speed factor at zero momentum. Momentum 1 gives factor 1 (the preset speed). */
  minSpeedFactor: 0.55,
  momentumStart: 0.25,
  /** Momentum added per Air boost. */
  momentumPerBoost: 0.09,
  /** Fraction of momentum kept after a burnout. */
  momentumKeptOnBurnout: 0.4,
  /** Momentum lost per second. */
  momentumDecayPerSec: 0.05,
  /** The first window lights up after this long. */
  firstSpawnMs: 900,
  /** Spawn interval shrinks by this fraction per second of play... */
  spawnSpeedupPerSec: 0.009,
  /** ...but never below this fraction of windowLitIntervalMs. */
  minSpawnIntervalFactor: 0.5,
  /** Random spread of the spawn interval: 0.25 means +-25%. */
  spawnJitter: 0.25,
  /** Never more lit windows at once than this. */
  maxLitWindows: 6,
  // TODO(S2 hearts): contract v2 removed these from DifficultyPreset (hearts + lit chance
  // replace burnouts). Compile-only fix: the old "normal" values, so the game plays as before.
  legacyWindowLitIntervalMs: 900,
  legacyBurnoutMs: 2200,
  legacyMaxBurnouts: 4,
} as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Momentum 0..1 to a speed factor MIN_SPEED_FACTOR..1. */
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

export function momentumAfterBurnout(momentum: number): number {
  return clamp(momentum * TUNING.momentumKeptOnBurnout, 0, 1);
}

export function momentumAfterDecay(momentum: number, dtMs: number): number {
  return clamp(momentum - (TUNING.momentumDecayPerSec * dtMs) / 1000, 0, 1);
}

/** Average time between two windows lighting up at `elapsedMs` (before jitter). */
export function spawnIntervalMs(_preset: DifficultyPreset, elapsedMs: number): number {
  const factor = Math.max(
    TUNING.minSpawnIntervalFactor,
    1 - TUNING.spawnSpeedupPerSec * (elapsedMs / 1000),
  );
  return TUNING.legacyWindowLitIntervalMs * factor;
}

/** Spawn interval with seeded jitter. Uses exactly one rng() call. */
export function nextSpawnDelayMs(preset: DifficultyPreset, elapsedMs: number, rng: Rng): number {
  const jitter = 1 + (rng() * 2 - 1) * TUNING.spawnJitter;
  return spawnIntervalMs(preset, elapsedMs) * jitter;
}

/** A lit window burns out once it has been lit for burnoutMs. */
export function isBurnedOut(litAtMs: number, nowMs: number, burnoutMs: number): boolean {
  return nowMs - litAtMs >= burnoutMs;
}

/** 1 when a window just lit up, 0 when it burns out. */
export function remainingFraction(litAtMs: number, nowMs: number, burnoutMs: number): number {
  return clamp(1 - (nowMs - litAtMs) / burnoutMs, 0, 1);
}

export interface SpawnQuery {
  climb: number;
  /** Current climb speed in floors per second. */
  speed: number;
  burnoutMs: number;
  windowCount: (floor: number) => number;
  isTaken: (ref: WindowRef) => boolean;
}

/** All windows that may light up now: on screen long enough and not already used. */
export function spawnCandidates(q: SpawnQuery): WindowRef[] {
  const travel = (q.speed * q.burnoutMs) / 1000;
  const candidates: WindowRef[] = [];
  for (const floor of visibleFloors(q.climb)) {
    if (!isSpawnableFloor(floor, q.climb, travel)) continue;
    const count = q.windowCount(floor);
    for (let index = 0; index < count; index++) {
      const ref = { floor, index };
      if (!q.isTaken(ref)) candidates.push(ref);
    }
  }
  return candidates;
}

/** Picks the next window to light up, or null if none fits. Uses one rng() call. */
export function pickSpawn(q: SpawnQuery, rng: Rng): WindowRef | null {
  const r = rng();
  const candidates = spawnCandidates(q);
  if (candidates.length === 0) return null;
  return candidates[Math.floor(r * candidates.length)]!;
}

export interface RunNumbers {
  floors: number;
  burnouts: number;
  survivalMs: number;
}

/** Score before the quiz, for display only. The server computes the real score. */
export function scorePreview(run: RunNumbers, preset: DifficultyPreset): number {
  return computeScore(
    { floors: run.floors, survivalMs: run.survivalMs, revivalCorrect: null },
    preset,
  );
}
