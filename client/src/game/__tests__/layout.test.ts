import { describe, expect, it } from 'vitest';
import { GAME_HEIGHT } from '../../canvas';
import {
  BASE_Y,
  BUILDING_LEFT,
  BUILDING_RIGHT,
  floorTopY,
  FLOOR_HEIGHT,
  hasLeftFrame,
  hitTestWindow,
  HUD_HEIGHT,
  MAX_WINDOWS,
  visibleFloors,
  windowRect,
  windowX,
  WINDOW_HEIGHT,
  WINDOW_TOP_OFFSET,
  WINDOW_WIDTH,
} from '../layout';

const fives = (floor: number): number => (floor === 0 ? 0 : 5);
const sixes = (floor: number): number => (floor === 0 ? 0 : 6);

describe('layout', () => {
  it('windows fit inside the building without overlapping', () => {
    for (let count = 1; count <= MAX_WINDOWS; count++) {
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

  it('a floor has left the frame only once its windows are fully below the screen', () => {
    expect(floorTopY(3, 1)).toBeGreaterThan(floorTopY(3, 0));
    expect(hasLeftFrame(1, 0)).toBe(false);
    // Climb until the window top is exactly at the bottom edge.
    const climb = 2 + (GAME_HEIGHT - BASE_Y - WINDOW_TOP_OFFSET) / FLOOR_HEIGHT;
    expect(hasLeftFrame(1, climb - 0.01)).toBe(false);
    expect(hasLeftFrame(1, climb + 1e-9)).toBe(true);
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
    expect(hitTestWindow(0.3, fives, r.x + 3, r.y + 3)).toEqual({ floor: 2, index: 1 });
    expect(hitTestWindow(0.3, fives, r.x - 2, r.y + 5)).toEqual({ floor: 2, index: 1 });
  });

  it('a tap on the wall, the sky or the HUD hits nothing', () => {
    const r = windowRect(5, 2, 1, 0);
    expect(hitTestWindow(0, fives, 1, r.y + 5)).toBeNull(); // side wall
    const wallY = r.y + WINDOW_HEIGHT + (FLOOR_HEIGHT - WINDOW_HEIGHT) / 2; // between floors
    expect(hitTestWindow(0, fives, r.x + 5, wallY)).toBeNull();
    expect(hitTestWindow(0, fives, 90, HUD_HEIGHT - 1)).toBeNull();
  });

  it('in an overlap the preferred (lit) window wins, never both', () => {
    // On a 6-window floor the gap is smaller than two slops, so neighbors overlap.
    const left = windowRect(6, 3, 0, 0);
    const right = windowRect(6, 3, 1, 0);
    const x = (left.x + left.w + right.x) / 2;
    const y = left.y + 5;
    expect(hitTestWindow(0, sixes, x, y, (r) => r.index === 0)?.index).toBe(0);
    expect(hitTestWindow(0, sixes, x, y, (r) => r.index === 1)?.index).toBe(1);
  });

  it('a finger really inside a window always gets that window', () => {
    const right = windowRect(6, 3, 1, 0);
    const hit = hitTestWindow(0, sixes, right.x, right.y + 5, (r) => r.index === 0);
    expect(hit).toEqual({ floor: 3, index: 1 });
  });
});
