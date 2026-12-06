import type { DifficultyPreset } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import {
  climbSpeed,
  isBurnedOut,
  maxClimbSpeed,
  momentumAfterBoost,
  momentumAfterBurnout,
  momentumAfterDecay,
  nextSpawnDelayMs,
  pickSpawn,
  remainingFraction,
  scorePreview,
  spawnCandidates,
  spawnIntervalMs,
  speedFactor,
  TUNING,
  type SpawnQuery,
} from '../logic';

const preset: DifficultyPreset = {
  climbSpeedStart: 1,
  climbAcceleration: 0.03,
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
    revivalBonus: 100,
  },
};

describe('climb speed', () => {
  it('starts at climbSpeedStart and grows by climbAcceleration per second', () => {
    expect(maxClimbSpeed(preset, 0)).toBe(1);
    expect(maxClimbSpeed(preset, 10_000)).toBeCloseTo(1.3);
  });

  it('full momentum gives exactly the preset speed, never more', () => {
    expect(climbSpeed(preset, 5000, 1)).toBeCloseTo(maxClimbSpeed(preset, 5000));
    expect(climbSpeed(preset, 5000, 5)).toBeCloseTo(maxClimbSpeed(preset, 5000));
  });

  it('zero momentum still climbs, at the minimum factor', () => {
    expect(speedFactor(0)).toBe(TUNING.minSpeedFactor);
    expect(climbSpeed(preset, 0, 0)).toBeCloseTo(TUNING.minSpeedFactor);
  });
});

describe('momentum', () => {
  it('goes up with boosts and is capped at 1', () => {
    expect(momentumAfterBoost(0.5)).toBeCloseTo(0.5 + TUNING.momentumPerBoost);
    expect(momentumAfterBoost(0.99)).toBe(1);
  });

  it('drops on burnout', () => {
    expect(momentumAfterBurnout(1)).toBeCloseTo(TUNING.momentumKeptOnBurnout);
  });

  it('decays over time and never goes below 0', () => {
    expect(momentumAfterDecay(0.5, 1000)).toBeCloseTo(0.5 - TUNING.momentumDecayPerSec);
    expect(momentumAfterDecay(0.01, 10_000)).toBe(0);
  });
});

describe('spawn interval', () => {
  it('starts at windowLitIntervalMs and gets shorter', () => {
    expect(spawnIntervalMs(preset, 0)).toBe(900);
    expect(spawnIntervalMs(preset, 30_000)).toBeLessThan(900);
  });

  it('never drops below the minimum factor', () => {
    expect(spawnIntervalMs(preset, 1_000_000)).toBe(900 * TUNING.minSpawnIntervalFactor);
  });

  it('jitter stays within the configured spread', () => {
    const base = spawnIntervalMs(preset, 0);
    expect(nextSpawnDelayMs(preset, 0, () => 0)).toBeCloseTo(base * (1 - TUNING.spawnJitter));
    expect(nextSpawnDelayMs(preset, 0, () => 0.999999)).toBeCloseTo(
      base * (1 + TUNING.spawnJitter),
    );
  });
});

describe('burnout', () => {
  it('burns out exactly at burnoutMs', () => {
    expect(isBurnedOut(1000, 3199, 2200)).toBe(false);
    expect(isBurnedOut(1000, 3200, 2200)).toBe(true);
  });

  it('remaining fraction goes from 1 to 0', () => {
    expect(remainingFraction(0, 0, 2000)).toBe(1);
    expect(remainingFraction(0, 1000, 2000)).toBe(0.5);
    expect(remainingFraction(0, 5000, 2000)).toBe(0);
  });
});

describe('spawn picking', () => {
  const query = (overrides: Partial<SpawnQuery> = {}): SpawnQuery => ({
    climb: 0,
    speed: 1,
    burnoutMs: 2200,
    windowCount: (floor) => (floor === 0 ? 0 : 5),
    isTaken: () => false,
    ...overrides,
  });

  it('only offers floors that stay on screen until burnout', () => {
    const floors = new Set(spawnCandidates(query()).map((r) => r.floor));
    expect(floors.size).toBeGreaterThan(3);
    // A slow camera allows the lowest floor with windows; a fast camera does not.
    const slow = new Set(spawnCandidates(query({ speed: 0.3 })).map((r) => r.floor));
    expect(slow.has(1)).toBe(true);
    const fast = new Set(spawnCandidates(query({ speed: 3 })).map((r) => r.floor));
    expect(fast.has(1)).toBe(false);
  });

  it('skips taken windows', () => {
    const all = spawnCandidates(query());
    const some = spawnCandidates(query({ isTaken: (r) => r.index === 0 }));
    expect(some.length).toBe(all.length - all.filter((r) => r.index === 0).length);
  });

  it('returns null when everything is taken', () => {
    expect(pickSpawn(query({ isTaken: () => true }), () => 0.5)).toBeNull();
  });

  it('is deterministic for the same rng value', () => {
    expect(pickSpawn(query(), () => 0.42)).toEqual(pickSpawn(query(), () => 0.42));
  });
});

describe('score preview', () => {
  it('matches the shared scoring rules without quiz points', () => {
    // 20 floors * 10 + 30 s * 2 = 260 (contract v2: no burnout penalty)
    expect(scorePreview({ floors: 20, burnouts: 1, survivalMs: 30_500 }, preset)).toBe(260);
  });
});
