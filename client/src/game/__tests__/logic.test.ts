import { describe, expect, it } from 'vitest';
import {
  climbSpeed,
  heartsLost,
  maxClimbSpeed,
  momentumAfterBoost,
  momentumAfterDecay,
  momentumAfterHeartLost,
  scorePreview,
  speedFactor,
  TUNING,
} from '../logic';
import { TEST_PRESET as preset } from './fixtures';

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

  it('drops when a heart is lost', () => {
    expect(momentumAfterHeartLost(1)).toBeCloseTo(TUNING.momentumKeptOnHeartLost);
  });

  it('decays over time and never goes below 0', () => {
    expect(momentumAfterDecay(0.5, 1000)).toBeCloseTo(0.5 - TUNING.momentumDecayPerSec);
    expect(momentumAfterDecay(0.01, 10_000)).toBe(0);
  });
});

describe('hearts and score', () => {
  it('hearts lost = misTaps + missedWindows', () => {
    expect(heartsLost({ misTaps: 1, missedWindows: 2 })).toBe(3);
  });

  it('score preview matches the shared scoring rules', () => {
    // 20 floors * 10 + 30 s * 2 = 260, +100 with a correct revival
    expect(scorePreview({ floors: 20, durationMs: 30_500 }, false, preset)).toBe(260);
    expect(scorePreview({ floors: 20, durationMs: 30_500 }, true, preset)).toBe(360);
  });
});
