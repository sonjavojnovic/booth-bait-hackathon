import { describe, expect, it } from 'vitest';
import { GAME_HEIGHT } from '../../canvas';
import {
  BASE_Y,
  BUILDING_LEFT,
  BUILDING_RIGHT,
  floorTopY,
  FLOOR_HEIGHT,
  hitTestWindow,
  isScrolledOff,
  MAX_WINDOWS,
  MIN_WINDOWS,
  visibleFloors,
  windowCount,
  windowRect,
  windowX,
  WINDOW_WIDTH,
} from '../layout';

describe('layout', () => {
  it('the ground floor is a lobby without windows', () => {
    expect(windowCount(99, 0)).toBe(0);
  });

  it('every other floor has 4-6 windows, fixed by the seed', () => {
    for (let floor = 1; floor < 200; floor++) {
      const n = windowCount(99, floor);
      expect(n).toBeGreaterThanOrEqual(MIN_WINDOWS);
      expect(n).toBeLessThanOrEqual(MAX_WINDOWS);
      expect(windowCount(99, floor)).toBe(n);
    }
  });

  it('windows fit inside the building without overlapping', () => {
    for (let count = MIN_WINDOWS; count <= MAX_WINDOWS; count++) {
      for (let i = 0; i < count; i++) {
        const x = windowX(count, i);
        expect(x).toBeGreaterThan(BUILDING_LEFT);
        expect(x + WINDOW_WIDTH).toBeLessThan(BUILDING_RIGHT);
        if (i > 0) expect(x).toBeGreaterThan(windowX(count, i - 1) + WINDOW_WIDTH);
      }
    }
  });

  it('the ground floor sits on the street at the start', () => {
    expect(floorTopY(0, 0) + FLOOR_HEIGHT).toBe(BASE_Y);
  });

  it('floors move down the screen as the camera climbs', () => {
    expect(floorTopY(3, 1)).toBeGreaterThan(floorTopY(3, 0));
    expect(isScrolledOff(0, 0)).toBe(false);
    expect(isScrolledOff(0, 3)).toBe(true);
  });

  it('visible floors cover the whole screen', () => {
    const floors = visibleFloors(10.5);
    const top = floorTopY(floors.at(-1)!, 10.5);
    const bottom = floorTopY(floors[0]!, 10.5) + FLOOR_HEIGHT;
    expect(top).toBeLessThanOrEqual(0);
    expect(bottom).toBeGreaterThanOrEqual(GAME_HEIGHT);
  });

  it('hit test finds the window under the finger, with slop', () => {
    const r = windowRect(5, 2, 1, 0.3);
    expect(hitTestWindow(5, 0.3, r.x + 3, r.y + 3)).toEqual({ floor: 2, index: 1 });
    expect(hitTestWindow(5, 0.3, r.x - 2, r.y + 5)).toEqual({ floor: 2, index: 1 });
    expect(hitTestWindow(5, 0.3, 1, r.y + 5)).toBeNull();
  });

  it('hit test prefers the preferred (lit) window in an overlap', () => {
    // On a 6-window floor the gap is smaller than two slops, so neighbors overlap.
    const floor = [...Array(50).keys()].find((f) => windowCount(5, f) === 6)!;
    const left = windowRect(5, floor, 0, 0);
    const right = windowRect(5, floor, 1, 0);
    const x = (left.x + left.w + right.x) / 2;
    const y = left.y + 5;
    expect(hitTestWindow(5, 0, x, y, (r) => r.index === 0)?.index).toBe(0);
    expect(hitTestWindow(5, 0, x, y, (r) => r.index === 1)?.index).toBe(1);
  });
});
