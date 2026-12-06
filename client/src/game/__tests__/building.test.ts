import { litChanceForFloor } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import { FIRST_LIT_FLOOR, floorPlan, litCount, windowRange } from '../building';
import { TEST_PRESET as preset } from './fixtures';

describe('lit pattern', () => {
  it('is the same building for the same seed', () => {
    for (let floor = 0; floor < 100; floor++) {
      expect(floorPlan(42, floor, preset)).toEqual(floorPlan(42, floor, preset));
    }
  });

  it('is a different building for a different seed', () => {
    const a = Array.from({ length: 30 }, (_, f) => floorPlan(1, f, preset));
    const b = Array.from({ length: 30 }, (_, f) => floorPlan(2, f, preset));
    expect(a).not.toEqual(b);
  });

  it('the ground floor is a lobby without windows', () => {
    expect(floorPlan(7, 0, preset)).toEqual({ count: 0, lit: [] });
  });

  it('the first floors above the lobby are dark, so nothing is missed at the start', () => {
    for (let seed = 0; seed < 50; seed++) {
      for (let floor = 1; floor < FIRST_LIT_FLOOR; floor++) {
        expect(litCount(floorPlan(seed, floor, preset))).toBe(0);
      }
    }
  });

  it('every floor has the preset window count', () => {
    for (let floor = 1; floor < 500; floor++) {
      const plan = floorPlan(7, floor, preset);
      expect(plan.count).toBeGreaterThanOrEqual(preset.windowsPerFloorMin);
      expect(plan.count).toBeLessThanOrEqual(preset.windowsPerFloorMax);
      expect(plan.lit).toHaveLength(plan.count);
    }
  });

  it('most floors have a lit window, and never two dark floors in a row', () => {
    const sparse = { ...preset, litChanceStart: 0.05, litChancePerFloor: 0, litChanceMax: 0.05 };
    let withLit = 0;
    for (let floor = FIRST_LIT_FLOOR; floor < 1000; floor++) {
      const hasLit = litCount(floorPlan(3, floor, sparse)) > 0;
      if (hasLit) withLit++;
      if (!hasLit) expect(litCount(floorPlan(3, floor + 1, sparse))).toBeGreaterThan(0);
    }
    expect(withLit / (1000 - FIRST_LIT_FLOOR)).toBeGreaterThan(0.5);
  });

  it('follows litChanceForFloor: more lit windows higher up', () => {
    const share = (from: number, to: number): number => {
      let lit = 0;
      let total = 0;
      for (let floor = from; floor < to; floor++) {
        const plan = floorPlan(11, floor, preset);
        lit += litCount(plan);
        total += plan.count;
      }
      return lit / total;
    };
    const high = share(1000, 3000);
    // The "at least one on even floors" rule adds a little on top of litChanceMax.
    expect(high).toBeGreaterThan(litChanceForFloor(1000, preset) - 0.03);
    expect(high).toBeLessThan(litChanceForFloor(1000, preset) + 0.06);
    expect(share(FIRST_LIT_FLOOR, 8)).toBeLessThan(high);
  });

  it('keeps the window count to what fits on a floor', () => {
    expect(windowRange({ ...preset, windowsPerFloorMin: 0, windowsPerFloorMax: 9 })).toEqual({
      min: 1,
      max: 6,
    });
    expect(windowRange({ ...preset, windowsPerFloorMin: 5, windowsPerFloorMax: 3 })).toEqual({
      min: 5,
      max: 5,
    });
  });
});
