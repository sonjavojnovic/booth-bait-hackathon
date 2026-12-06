// The dorm building as a pure function of the run seed: how many windows each floor has
// and which of them are lit. Same seed + same preset = the same building for everyone.

import { litChanceForFloor, type DifficultyPreset } from '@allnighter/shared';
import { MAX_WINDOWS } from './layout';
import { createStream, deriveSeed, randInt, STREAM } from './rng';

export interface FloorPlan {
  /** Number of windows on the floor (0 for the lobby). */
  count: number;
  /** lit[i] is true when window i is lit (warm light, student on a laptop). */
  lit: readonly boolean[];
}

const LOBBY: FloorPlan = { count: 0, lit: [] };

/** Window count range from the preset, kept to what fits on one floor (1-6). */
export function windowRange(preset: DifficultyPreset): { min: number; max: number } {
  const min = Math.max(1, Math.min(MAX_WINDOWS, Math.round(preset.windowsPerFloorMin)));
  const max = Math.max(min, Math.min(MAX_WINDOWS, Math.round(preset.windowsPerFloorMax)));
  return { min, max };
}

/**
 * Builds floor `floor`. Floor 0 is the lobby (no windows). Each window is lit with
 * litChanceForFloor(). On even floors at least one window is lit (if the dice light none,
 * a random one is lit anyway), so most floors have a lit window and never two in a row are dark.
 */
export function floorPlan(seed: number, floor: number, preset: DifficultyPreset): FloorPlan {
  if (floor <= 0) return LOBBY;
  const rng = createStream(seed, STREAM.layout * 100003 + floor);
  const { min, max } = windowRange(preset);
  const count = randInt(rng, min, max);
  const chance = litChanceForFloor(floor, preset);
  const lit = Array.from({ length: count }, () => rng() < chance);
  if (floor % 2 === 0 && !lit.includes(true)) lit[randInt(rng, 0, count - 1)] = true;
  return { count, lit };
}

/** Number of lit windows on a floor. */
export function litCount(plan: FloorPlan): number {
  return plan.lit.filter(Boolean).length;
}

/** Picks the student's pose and facing, and the curtains of dark windows. */
export function windowVariant(seed: number, floor: number, index: number): number {
  return deriveSeed(seed, floor * 8 + index) % 1024;
}
