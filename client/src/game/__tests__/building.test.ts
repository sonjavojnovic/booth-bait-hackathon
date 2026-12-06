import { litChanceForFloor } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import { floorPlan, litCount, starterIndex, windowRange } from '../building';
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

  it('the ground floor has 2-3 windows with exactly one lit: the starter', () => {
    const counts = new Set<number>();
    for (let seed = 0; seed < 200; seed++) {
      const plan = floorPlan(seed, 0, preset);
      counts.add(plan.count);
      expect(plan.count).toBeGreaterThanOrEqual(2);
      expect(plan.count).toBeLessThanOrEqual(3);
      expect(litCount(plan)).toBe(1);
      expect(plan.lit[starterIndex(plan)]).toBe(true);
    }
    expect([...counts].sort()).toEqual([2, 3]);
  });

  it('floors 1 and 2 always have a lit window, even with a zero lit chance', () => {
    const dark = { ...preset, litChanceStart: 0, litChancePerFloor: 0, litChanceMax: 0 };
    for (let seed = 0; seed < 200; seed++) {
      expect(litCount(floorPlan(seed, 1, dark))).toBeGreaterThan(0);
      expect(litCount(floorPlan(seed, 2, dark))).toBeGreaterThan(0);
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
    for (let floor = 0; floor < 1000; floor++) {
      const hasLit = litCount(floorPlan(3, floor, sparse)) > 0;
      if (hasLit) withLit++;
      if (!hasLit) expect(litCount(floorPlan(3, floor + 1, sparse))).toBeGreaterThan(0);
    }
    expect(withLit / 1000).toBeGreaterThan(0.5);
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
    expect(share(3, 30)).toBeLessThan(high);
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
