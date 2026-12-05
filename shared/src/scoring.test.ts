import { describe, expect, it } from 'vitest';
import { computeScore, computeTier, maxPlausibleFloors } from './scoring';
import type { DifficultyPreset, EventConfig } from './types';

const preset: DifficultyPreset = {
  climbSpeedStart: 1,
  climbAcceleration: 0.5,
  windowLitIntervalMs: 900,
  burnoutMs: 2000,
  maxBurnouts: 3,
  maxRunMs: 60000,
  scoring: {
    pointsPerFloor: 10,
    pointsPerSecondSurvived: 2,
    burnoutPenalty: 20,
    pointsPerCorrectAnswer: 100,
  },
};

const tiers: Pick<EventConfig, 'tiers'> = {
  tiers: {
    sticker: { minScore: 0, minCorrect: 0 },
    badge: { minScore: 500, minCorrect: 2 },
    plush: { minScore: 1000, minCorrect: 3 },
  },
};

describe('computeScore', () => {
  it('adds floors, whole seconds and correct answers, minus burnouts', () => {
    const score = computeScore({ floors: 30, burnouts: 2, survivalMs: 45999, correct: 3 }, preset);
    expect(score).toBe(300 + 45 * 2 + 300 - 40);
  });

  it('treats an unanswered quiz as 0 correct', () => {
    expect(computeScore({ floors: 1, burnouts: 0, survivalMs: 0, correct: null }, preset)).toBe(10);
  });

  it('never goes below zero', () => {
    expect(computeScore({ floors: 0, burnouts: 3, survivalMs: 0, correct: 0 }, preset)).toBe(0);
  });
});

describe('computeTier', () => {
  it('gives the highest tier whose two thresholds are reached', () => {
    expect(computeTier(1200, 3, tiers)).toBe('plush');
    expect(computeTier(1200, 2, tiers)).toBe('badge');
    expect(computeTier(400, 3, tiers)).toBe('sticker');
  });

  it('returns null when no tier is reached', () => {
    const strict = { tiers: { ...tiers.tiers, sticker: { minScore: 100, minCorrect: 1 } } };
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
