import { describe, expect, it } from 'vitest';
import {
  computeScore,
  computeTier,
  heartsLostIsPlausible,
  litChanceForFloor,
  maxPlausibleFloors,
} from './scoring';
import type { DifficultyPreset, EventConfig } from './types';

const preset: DifficultyPreset = {
  climbSpeedStart: 1,
  climbAcceleration: 0.5,
  litChanceStart: 0.3,
  litChancePerFloor: 0.01,
  litChanceMax: 0.6,
  windowsPerFloorMin: 4,
  windowsPerFloorMax: 6,
  maxHearts: 3,
  maxRevivals: 1,
  maxRunMs: 60000,
  scoring: {
    pointsPerFloor: 10,
    pointsPerSecondSurvived: 2,
    revivalBonus: 300,
  },
};

const tiers: Pick<EventConfig, 'tiers'> = {
  tiers: {
    sticker: { minScore: 0, minCorrect: 0 },
    badge: { minScore: 500, minCorrect: 0 },
    plush: { minScore: 1000, minCorrect: 1 },
  },
};

describe('computeScore', () => {
  it('adds floors and whole seconds of active play', () => {
    const score = computeScore({ floors: 30, survivalMs: 45999, revivalCorrect: null }, preset);
    expect(score).toBe(300 + 45 * 2);
  });

  it('adds the revival bonus only for a correct revival answer', () => {
    const base = { floors: 1, survivalMs: 0 };
    expect(computeScore({ ...base, revivalCorrect: 1 }, preset)).toBe(10 + 300);
    expect(computeScore({ ...base, revivalCorrect: 0 }, preset)).toBe(10);
    expect(computeScore({ ...base, revivalCorrect: null }, preset)).toBe(10);
  });

  it('is never negative', () => {
    expect(computeScore({ floors: 0, survivalMs: 0, revivalCorrect: 0 }, preset)).toBe(0);
  });
});

describe('computeTier', () => {
  it('gives the highest tier whose two thresholds are reached', () => {
    expect(computeTier(1200, 1, tiers)).toBe('plush');
    expect(computeTier(1200, 0, tiers)).toBe('badge');
    expect(computeTier(400, 1, tiers)).toBe('sticker');
  });

  it('returns null when no tier is reached', () => {
    const strict = { tiers: { ...tiers.tiers, sticker: { minScore: 100, minCorrect: 0 } } };
    expect(computeTier(50, 0, strict)).toBeNull();
  });
});

describe('maxPlausibleFloors', () => {
  it('is zero at the start and for negative time', () => {
    expect(maxPlausibleFloors(0, preset)).toBe(0);
    expect(maxPlausibleFloors(-500, preset)).toBe(0);
  });

  it('follows v0*t + a*t^2/2', () => {
    // 10 s: 1*10 + 0.5*100/2 = 35
    expect(maxPlausibleFloors(10_000, preset)).toBe(35);
  });

  it('is capped at maxRunMs', () => {
    expect(maxPlausibleFloors(600_000, preset)).toBe(maxPlausibleFloors(60_000, preset));
  });
});

describe('heartsLostIsPlausible', () => {
  it('needs exactly maxHearts without a granted heart', () => {
    expect(heartsLostIsPlausible(2, 3, 0)).toBe(false);
    expect(heartsLostIsPlausible(3, 3, 0)).toBe(true);
    expect(heartsLostIsPlausible(4, 3, 0)).toBe(false);
  });

  it('allows one more lost heart per granted heart', () => {
    expect(heartsLostIsPlausible(3, 3, 1)).toBe(true);
    expect(heartsLostIsPlausible(4, 3, 1)).toBe(true);
    expect(heartsLostIsPlausible(5, 3, 1)).toBe(false);
  });
});

describe('litChanceForFloor', () => {
  it('starts at litChanceStart and grows per floor', () => {
    expect(litChanceForFloor(0, preset)).toBeCloseTo(0.3);
    expect(litChanceForFloor(10, preset)).toBeCloseTo(0.4);
  });

  it('is capped at litChanceMax and never below the start', () => {
    expect(litChanceForFloor(1000, preset)).toBe(0.6);
    expect(litChanceForFloor(-5, preset)).toBeCloseTo(0.3);
  });
});
