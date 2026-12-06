// The dorm building as a pure function of the run seed: how many windows each floor has
// and which of them are lit. Same seed + same preset = the same building for everyone.

import { litChanceForFloor, type DifficultyPreset } from '@allnighter/shared';
import { MAX_WINDOWS } from './layout';
import { createStream, deriveSeed, randInt, STREAM } from './rng';

export interface FloorPlan {
  /** Number of windows on the floor. */
  count: number;
  /** lit[i] is true when window i is lit (warm light, student on a laptop). */
  lit: readonly boolean[];
}

/** Windows on the ground floor, beside the dorm door. Exactly one is lit: the starter. */
export const GROUND_WINDOWS = { min: 2, max: 3 } as const;

/**
 * Floors 1 and 2 always have a lit window too: an easy staircase to learn the tap. Like the
 * ground floor they never cost a heart when they leave the frame (see world.ts).
 */
export const STAIRCASE_FLOORS = 2;

/** Window count range from the preset, kept to what fits on one floor (1-6). */
export function windowRange(preset: DifficultyPreset): { min: number; max: number } {
  const min = Math.max(1, Math.min(MAX_WINDOWS, Math.round(preset.windowsPerFloorMin)));
  const max = Math.max(min, Math.min(MAX_WINDOWS, Math.round(preset.windowsPerFloorMax)));
  return { min, max };
}

/**
 * Builds floor `floor`. Floor 0 (ground floor) has 2-3 windows beside the door with exactly one
 * lit: the starter window. Above it each window is lit with litChanceForFloor(). Floors 1-2 and
 * every even floor get at least one lit window (if the dice light none, a random one is lit
 * anyway), so most floors have a lit window and never two in a row are dark.
 */
export function floorPlan(seed: number, floor: number, preset: DifficultyPreset): FloorPlan {
  const rng = createStream(seed, STREAM.layout * 100003 + Math.max(0, floor));
  if (floor <= 0) {
    const count = randInt(rng, GROUND_WINDOWS.min, GROUND_WINDOWS.max);
    const starter = randInt(rng, 0, count - 1);
    return { count, lit: Array.from({ length: count }, (_, i) => i === starter) };
  }
  const { min, max } = windowRange(preset);
  const count = randInt(rng, min, max);
  const chance = litChanceForFloor(floor, preset);
  const lit = Array.from({ length: count }, () => rng() < chance);
  const mustHaveLit = floor <= STAIRCASE_FLOORS || floor % 2 === 0;
  if (mustHaveLit && !lit.includes(true)) lit[randInt(rng, 0, count - 1)] = true;
  return { count, lit };
}

/** The starter window: the one lit window on the ground floor. */
export function starterIndex(plan: FloorPlan): number {
  return plan.lit.indexOf(true);
}

/** Number of lit windows on a floor. */
export function litCount(plan: FloorPlan): number {
  return plan.lit.filter(Boolean).length;
}

/** Picks the student's pose and facing, and the curtains of dark windows. */
export function windowVariant(seed: number, floor: number, index: number): number {
  return deriveSeed(seed, floor * 8 + index) % 1024;
}
