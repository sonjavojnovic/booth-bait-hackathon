// Geometry of the dorm building in internal pixels (180x320). Pure functions, no DOM.
//
// World units: a floor is 1.0 high. `climb` is the camera position in floors:
// climb = 0 shows the ground floor resting on the street at the bottom of the screen.

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';

export const HUD_HEIGHT = 22;
/** Screen y of the bottom of floor `climb` (the street line at the start). */
export const BASE_Y = GAME_HEIGHT - 20;
export const FLOOR_HEIGHT = 36;

export const BUILDING_LEFT = 12;
export const BUILDING_RIGHT = GAME_WIDTH - 12;
export const BUILDING_WIDTH = BUILDING_RIGHT - BUILDING_LEFT;

export const WINDOW_WIDTH = 18;
export const WINDOW_HEIGHT = 22;
/** Distance from the top of a floor to the top of its windows. */
export const WINDOW_TOP_OFFSET = 6;

/** Most windows that fit on one floor with walls between them. */
export const MAX_WINDOWS = 6;

/** Extra pixels around a window that still count as a hit (fingers are big). */
export const HIT_SLOP = 4;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WindowRef {
  floor: number;
  index: number;
}

export function windowKey(floor: number, index: number): string {
  return `${floor}:${index}`;
}

/**
 * Window x positions on the ground floor: left and right of the dorm door (x 79-101) and of
 * Kodee standing beside it (x 103-119).
 */
const GROUND_WINDOW_X: Readonly<Record<number, readonly number[]>> = {
  1: [40],
  2: [40, 136],
  3: [22, 52, 140],
};

/**
 * Left x of window `index` on a floor with `count` windows: spread evenly, except on the
 * ground floor where the windows sit beside the door.
 */
export function windowX(count: number, index: number, floor = 1): number {
  const ground = floor === 0 ? GROUND_WINDOW_X[count] : undefined;
  if (ground) return ground[index] ?? ground[0]!;
  const gap = (BUILDING_WIDTH - count * WINDOW_WIDTH) / (count + 1);
  return Math.round(BUILDING_LEFT + gap + index * (WINDOW_WIDTH + gap));
}

/** Screen y of the top edge of a floor (can be fractional). */
export function floorTopY(floor: number, climb: number): number {
  return BASE_Y - (floor - climb + 1) * FLOOR_HEIGHT;
}

/** Screen rectangle of window `index` on a floor with `count` windows. */
export function windowRect(count: number, floor: number, index: number, climb: number): Rect {
  return {
    x: windowX(count, index, floor),
    y: floorTopY(floor, climb) + WINDOW_TOP_OFFSET,
    w: WINDOW_WIDTH,
    h: WINDOW_HEIGHT,
  };
}

/** Floors that are at least partly on screen, lowest first. */
export function visibleFloors(climb: number): number[] {
  const lowest = Math.max(0, Math.floor(climb - (GAME_HEIGHT - BASE_Y) / FLOOR_HEIGHT) - 1);
  const highest = Math.ceil(climb + BASE_Y / FLOOR_HEIGHT);
  const floors: number[] = [];
  for (let f = lowest; f <= highest; f++) floors.push(f);
  return floors;
}

/** Screen y of a window's center when the camera is at `climb`. */
export function windowCenterY(floor: number, climb: number): number {
  return floorTopY(floor, climb) + WINDOW_TOP_OFFSET + WINDOW_HEIGHT / 2;
}

/** True once the windows of `floor` have fully left the frame at the bottom. */
export function hasLeftFrame(floor: number, climb: number): boolean {
  return floorTopY(floor, climb) + WINDOW_TOP_OFFSET >= GAME_HEIGHT;
}

function contains(rect: Rect, x: number, y: number, slop: number): boolean {
  return (
    x >= rect.x - slop &&
    x < rect.x + rect.w + slop &&
    y >= rect.y - slop &&
    y < rect.y + rect.h + slop
  );
}

function distanceToCenter(rect: Rect, x: number, y: number): number {
  return Math.hypot(rect.x + rect.w / 2 - x, rect.y + rect.h / 2 - y);
}

/**
 * Finds the one window under (x, y), or null for a wall, the sky or the HUD.
 * Fingers are big, so a few pixels around a window count too (HIT_SLOP). When the slop
 * zones of two windows overlap, a window the finger is really inside wins, then a window
 * for which `prefer` is true (a lit one), then the nearest. A tap never hits two windows.
 */
export function hitTestWindow(
  climb: number,
  countOf: (floor: number) => number,
  x: number,
  y: number,
  prefer: (ref: WindowRef) => boolean = () => false,
): WindowRef | null {
  if (y < HUD_HEIGHT || y >= GAME_HEIGHT) return null;
  let best: { ref: WindowRef; score: number } | null = null;
  for (const floor of visibleFloors(climb)) {
    const count = countOf(floor);
    for (let index = 0; index < count; index++) {
      const rect = windowRect(count, floor, index, climb);
      if (!contains(rect, x, y, HIT_SLOP)) continue;
      const ref = { floor, index };
      const score =
        (contains(rect, x, y, 0) ? 0 : 2000) +
        (prefer(ref) ? 0 : 1000) +
        distanceToCenter(rect, x, y);
      if (!best || score < best.score) best = { ref, score };
    }
  }
  return best?.ref ?? null;
}
