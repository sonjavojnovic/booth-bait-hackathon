import { maxPlausibleFloors, type DifficultyPreset } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import { windowRect } from '../layout';
import { TUNING } from '../logic';
import {
  boostWindow,
  createWorld,
  floorsReached,
  litWindows,
  stepWorld,
  tapAt,
  type World,
  type WorldEvent,
} from '../world';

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

const STEP = 1000 / 60;

function runFor(world: World, ms: number): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let t = 0; t < ms && !world.over; t += STEP) events.push(...stepWorld(world, STEP));
  return events;
}

/** Steps until the first window lights up. */
function untilFirstLit(world: World): void {
  while (litWindows(world).length === 0) stepWorld(world, STEP);
}

describe('world', () => {
  it('lights the first window after firstSpawnMs', () => {
    const world = createWorld(1, preset);
    runFor(world, TUNING.firstSpawnMs - 50);
    expect(litWindows(world)).toHaveLength(0);
    runFor(world, 100);
    expect(litWindows(world)).toHaveLength(1);
  });

  it('is deterministic for the same seed', () => {
    const a = createWorld(42, preset);
    const b = createWorld(42, preset);
    runFor(a, 5000);
    runFor(b, 5000);
    expect([...a.windows.keys()]).toEqual([...b.windows.keys()]);
    expect(a.climb).toBe(b.climb);
  });

  it('a different seed gives a different pattern', () => {
    const a = createWorld(1, preset);
    const b = createWorld(2, preset);
    runFor(a, 5000);
    runFor(b, 5000);
    expect([...a.windows.keys()]).not.toEqual([...b.windows.keys()]);
  });

  it('tapping a lit window boosts it', () => {
    const world = createWorld(7, preset);
    untilFirstLit(world);
    const lit = litWindows(world)[0]!;
    const rect = windowRect(world.seed, lit.floor, lit.index, world.climb);
    const event = tapAt(world, rect.x + rect.w / 2, rect.y + rect.h / 2);
    expect(event?.type).toBe('boost');
    expect(world.boosts).toBe(1);
    expect(world.windows.get(lit.key)?.status).toBe('boosted');
  });

  it('tapping the same window twice only counts once', () => {
    const world = createWorld(7, preset);
    untilFirstLit(world);
    const lit = litWindows(world)[0]!;
    expect(boostWindow(world, lit.key)).not.toBeNull();
    expect(boostWindow(world, lit.key)).toBeNull();
    expect(world.boosts).toBe(1);
  });

  it('tapping the sky does nothing', () => {
    const world = createWorld(7, preset);
    untilFirstLit(world);
    expect(tapAt(world, 2, 100)).toBeNull();
    expect(tapAt(world, 90, 5)).toBeNull(); // HUD
  });

  it('an untapped window burns out after burnoutMs', () => {
    const world = createWorld(3, preset);
    untilFirstLit(world);
    const first = litWindows(world)[0]!;
    runFor(world, TUNING.legacyBurnoutMs + 50);
    expect(world.windows.get(first.key)?.status).toBe('burnt');
    expect(world.burnouts).toBeGreaterThanOrEqual(1);
  });

  it('ends at maxBurnouts when nobody taps', () => {
    const world = createWorld(3, preset);
    const events = runFor(world, 60_000);
    expect(world.over).toBe('burnouts');
    expect(world.burnouts).toBe(TUNING.legacyMaxBurnouts);
    expect(events.at(-1)).toEqual({ type: 'gameOver', reason: 'burnouts' });
  });

  it('ends at maxRunMs for a perfect player, within the server limit', () => {
    const world = createWorld(5, preset);
    while (!world.over) {
      stepWorld(world, STEP);
      for (const w of litWindows(world)) boostWindow(world, w.key);
    }
    expect(world.over).toBe('time');
    expect(world.timeMs).toBe(preset.maxRunMs);
    expect(floorsReached(world)).toBeLessThanOrEqual(maxPlausibleFloors(world.timeMs, preset));
    expect(floorsReached(world)).toBeGreaterThan(80);
  });

  it('does nothing after game over', () => {
    const world = createWorld(3, preset);
    runFor(world, 60_000);
    const climb = world.climb;
    expect(stepWorld(world, 1000)).toEqual([]);
    expect(world.climb).toBe(climb);
  });
});
