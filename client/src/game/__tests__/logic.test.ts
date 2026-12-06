import { describe, expect, it } from 'vitest';
import game from '../../../../config/game.json';
import {
  climbSpeed,
  formatElapsed,
  heartsLost,
  maxClimbSpeed,
  momentumAfterBoost,
  momentumAfterDecay,
  momentumAfterHeartLost,
  scorePreview,
  speedFactor,
  speedLevel,
  speedMultiplier,
  targetClimbSpeed,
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

  it('is never above maxClimbSpeed() for any time and momentum (server plausibility)', () => {
    for (const p of [preset, ...Object.values(game.presets)]) {
      for (let t = 0; t <= p.maxRunMs; t += 1000) {
        for (const momentum of [-1, 0, 0.3, 0.5, 0.9, 1, 3]) {
          const speed = climbSpeed(p, t, momentum);
          expect(speed).toBeLessThanOrEqual(maxClimbSpeed(p, t) + 1e-12);
          expect(speed).toBeLessThanOrEqual(TUNING.maxClimbSpeedCap);
        }
      }
    }
  });

  it('the cap holds late in a run, and only ever lowers the speed', () => {
    const normal = game.presets.normal;
    expect(climbSpeed(normal, 600_000, 1)).toBe(TUNING.maxClimbSpeedCap);
    expect(targetClimbSpeed(normal, 600_000)).toBe(TUNING.maxClimbSpeedCap);
    expect(climbSpeed(normal, 0, 1)).toBe(normal.climbSpeedStart);
  });

  it('starts fast on normal and still rises clearly over the first 30 s', () => {
    const normal = game.presets.normal;
    const at = (s: number): number => climbSpeed(normal, s * 1000, 0.5);
    // No slow warm-up: the first seconds already move (players were lost at the start).
    expect(at(0)).toBeGreaterThanOrEqual(1.8);
    expect(at(10)).toBeGreaterThan(at(0) * 1.15);
    expect(at(20)).toBeGreaterThan(at(10) * 1.1);
    expect(at(30)).toBeGreaterThan(at(20) * 1.1);
    expect(at(30)).toBeGreaterThanOrEqual(at(0) * 1.5);
  });

  it('a lit window at the top stays on screen at least 1.5 s at the cap', () => {
    // From fully below the HUD until it has left the bottom of the screen: about 8.4 floors.
    expect(8.4 / TUNING.maxClimbSpeedCap).toBeGreaterThan(1.5);
  });
});

describe('speed level', () => {
  it('steps up every 10 s of active play', () => {
    expect(speedLevel(preset, 0)).toBe(0);
    expect(speedLevel(preset, 9_999)).toBe(0);
    expect(speedLevel(preset, 10_000)).toBe(1);
    expect(speedLevel(preset, 19_999)).toBe(1);
    expect(speedLevel(preset, 20_000)).toBe(2);
    expect(speedLevel(preset, 30_000)).toBe(3);
  });

  it('stops stepping once the speed has reached the cap', () => {
    const fast = { ...preset, climbSpeedStart: 1, climbAcceleration: 0.1 }; // cap at 35 s
    expect(speedLevel(fast, 40_000)).toBe(4);
    expect(speedLevel(fast, 50_000)).toBe(4);
    expect(speedLevel(fast, 600_000)).toBe(4);
  });

  it('the HUD multiplier starts at x1.0 and grows to cap / start', () => {
    expect(speedMultiplier(preset, 0)).toBe(1);
    expect(speedMultiplier(preset, 10_000)).toBeCloseTo(1.3);
    expect(speedMultiplier(preset, 900_000)).toBeCloseTo(TUNING.maxClimbSpeedCap);
  });
});

describe('HUD time', () => {
  it('counts up and keeps working past 9:59', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(999)).toBe('0:00');
    expect(formatElapsed(1000)).toBe('0:01');
    expect(formatElapsed(59_999)).toBe('0:59');
    expect(formatElapsed(60_000)).toBe('1:00');
    expect(formatElapsed(599_000)).toBe('9:59');
    expect(formatElapsed(600_000)).toBe('10:00');
    expect(formatElapsed(900_000)).toBe('15:00');
    expect(formatElapsed(3_600_000)).toBe('1:00:00');
    expect(formatElapsed(-5)).toBe('0:00');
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
