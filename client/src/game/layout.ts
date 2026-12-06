// Geometry of the dorm building in internal pixels (180x320). Pure functions, no DOM.
//
// World units: a floor is 1.0 high. `climb` is the camera position in floors:
// climb = 0 shows the ground floor resting on the street at the bottom of the screen.

import { GAME_HEIGHT, GAME_WIDTH } from '../canvas';
import { createStream, randInt, STREAM } from './rng';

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

export const MIN_WINDOWS = 4;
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

/** How many windows floor `floor` has (4-6), fixed by the seed. Floor 0 is the lobby: none. */
export function windowCount(seed: number, floor: number): number {
  if (floor <= 0) return 0;
  const rng = createStream(seed, STREAM.layout * 100003 + floor);
  return randInt(rng, MIN_WINDOWS, MAX_WINDOWS);
}

/** Left x of window `index` on a floor with `count` windows, spread evenly. */
export function windowX(count: number, index: number): number {
  const gap = (BUILDING_WIDTH - count * WINDOW_WIDTH) / (count + 1);
  return Math.round(BUILDING_LEFT + gap + index * (WINDOW_WIDTH + gap));
}

/** Screen y of the top edge of a floor (can be fractional). */
export function floorTopY(floor: number, climb: number): number {
  return BASE_Y - (floor - climb + 1) * FLOOR_HEIGHT;
}

export function windowRect(seed: number, floor: number, index: number, climb: number): Rect {
  const count = windowCount(seed, floor);
  return {
    x: windowX(count, index),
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

/** True once a window's center has scrolled past the bottom of the screen. */
export function isScrolledOff(floor: number, climb: number): boolean {
  return windowCenterY(floor, climb) > GAME_HEIGHT;
}

/**
 * Can a window on `floor` light up now and stay tappable until it would burn out?
 * Its top must be below the HUD now, and its center must still be on screen after
 * the camera climbs `travelFloors` more.
 */
export function isSpawnableFloor(floor: number, climb: number, travelFloors: number): boolean {
  const topNow = floorTopY(floor, climb) + WINDOW_TOP_OFFSET;
  const centerLater = windowCenterY(floor, climb + travelFloors);
  return topNow >= HUD_HEIGHT + 2 && centerLater <= GAME_HEIGHT - 6;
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
 * Finds the window under (x, y). Windows for which `prefer` returns true win over others
 * (so a lit window is found even when the finger is in the slop zone of a dark neighbor).
 */
export function hitTestWindow(
  seed: number,
  climb: number,
  x: number,
  y: number,
  prefer: (ref: WindowRef) => boolean = () => true,
): WindowRef | null {
  if (y < HUD_HEIGHT) return null;
  let best: { ref: WindowRef; score: number } | null = null;
  for (const floor of visibleFloors(climb)) {
    const count = windowCount(seed, floor);
    for (let index = 0; index < count; index++) {
      const rect = windowRect(seed, floor, index, climb);
      if (!contains(rect, x, y, HIT_SLOP)) continue;
      const ref = { floor, index };
      const score = distanceToCenter(rect, x, y) - (prefer(ref) ? 1000 : 0);
      if (!best || score < best.score) best = { ref, score };
    }
  }
  return best?.ref ?? null;
}
