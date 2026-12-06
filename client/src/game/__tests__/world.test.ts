import { litChanceForFloor, maxPlausibleFloors, type DifficultyPreset } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import game from '../../../../config/game.json';
import { GAME_HEIGHT } from '../../canvas';
import { litCount, starterIndex } from '../building';
import {
  BASE_Y,
  FLOOR_HEIGHT,
  hasLeftFrame,
  HUD_HEIGHT,
  windowKey,
  windowRect,
  WINDOW_HEIGHT,
  WINDOW_TOP_OFFSET,
} from '../layout';
import { heartsLost, TUNING } from '../logic';
import {
  canRevive,
  createWorld,
  currentSpeed,
  endRun,
  floorsReached,
  markOf,
  planOf,
  revive,
  runSummary,
  stepWorld,
  tapAt,
  tapWindow,
  useRevival,
  windowState,
  type World,
  type WorldEvent,
} from '../world';
import { playWithBot, NOVICE, SKILLED } from './bot';
import { TEST_PRESET as preset } from './fixtures';

const STEP = 1000 / 60;

/** A world whose climb has already started, as if the first lit window had been tapped. */
function startedWorld(seed: number, p: DifficultyPreset): World {
  const world = createWorld(seed, p);
  world.started = true;
  return world;
}

function runFor(world: World, ms: number): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let t = 0; t < ms && world.phase === 'playing'; t += STEP) {
    events.push(...stepWorld(world, STEP));
  }
  return events;
}

/** First window in `state` that is fully on screen, with its tap point. */
function findWindow(world: World, state: 'lit' | 'dark') {
  for (let floor = 1; floor < 40; floor++) {
    const { count } = planOf(world, floor);
    for (let index = 0; index < count; index++) {
      const r = windowRect(count, floor, index, world.climb);
      const onScreen = r.y > HUD_HEIGHT && r.y + r.h < GAME_HEIGHT;
      if (onScreen && windowState(world, floor, index) === state) {
        return { floor, index, x: r.x + r.w / 2, y: r.y + r.h / 2 };
      }
    }
  }
  throw new Error(`no ${state} window on screen`);
}

describe('start', () => {
  it('the building waits until the first lit window is tapped', () => {
    const world = createWorld(7, preset);
    expect(runFor(world, 5000)).toEqual([]);
    expect(world.climb).toBe(0);
    expect(world.timeMs).toBe(0);
    const lit = findWindow(world, 'lit');
    expect(tapAt(world, lit.x, lit.y)).toEqual([
      { type: 'boost', ref: { floor: lit.floor, index: lit.index } },
    ]);
    expect(world.started).toBe(true);
    runFor(world, 1000);
    expect(world.climb).toBeGreaterThan(0);
    expect(world.timeMs).toBeCloseTo(1000, -2);
  });

  it('before the start a tap on a dark window costs nothing and does not start', () => {
    const world = createWorld(7, preset);
    const dark = findWindow(world, 'dark');
    expect(tapAt(world, dark.x, dark.y)).toEqual([]);
    expect(world.hearts).toBe(preset.maxHearts);
    expect(world.misTaps).toBe(0);
    expect(world.started).toBe(false);
  });

  it('every start screen has a lit window to tap', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const world = createWorld(seed, preset);
      expect(() => findWindow(world, 'lit')).not.toThrow();
    }
  });
});

/** The climb at which the windows of `floor` have just left the bottom of the screen. */
function leaveClimb(floor: number): number {
  return floor + 1 + (GAME_HEIGHT - BASE_Y - WINDOW_TOP_OFFSET) / FLOOR_HEIGHT;
}

/** Starts the climb the way a player does: a tap on the starter window. */
function tapStarter(world: World): void {
  const plan = planOf(world, 0);
  expect(tapWindow(world, { floor: 0, index: starterIndex(plan) })[0]?.type).toBe('boost');
}

describe('start grace and the ground floor', () => {
  const roomy = { ...preset, maxHearts: 100 };

  it('the first tap on the starter window starts the climb', () => {
    const world = createWorld(7, roomy);
    tapStarter(world);
    expect(world.started).toBe(true);
    expect(world.graceUntilMs).toBe(TUNING.startGraceMs);
  });

  it('a lit window that leaves the frame inside the start grace costs nothing', () => {
    const world = createWorld(7, roomy);
    tapStarter(world);
    const floor = 4; // Even: always has a lit window. Above the staircase.
    world.climb = leaveClimb(floor) - 1e-6;
    const events = runFor(world, 50);
    expect(world.timeMs).toBeLessThan(TUNING.startGraceMs);
    expect(hasLeftFrame(floor, world.climb)).toBe(true);
    expect(events.filter((e) => e.type === 'missed')).toEqual([]);
    expect(world.missedWindows).toBe(0);
    expect(world.hearts).toBe(roomy.maxHearts);
    const litIndex = planOf(world, floor).lit.indexOf(true);
    expect(markOf(world, floor, litIndex)?.spared).toBe(true);
  });

  it('one that leaves after the start grace costs one heart', () => {
    const world = createWorld(7, roomy);
    tapStarter(world);
    runFor(world, TUNING.startGraceMs + 100);
    const floor = 4;
    expect(hasLeftFrame(floor, world.climb)).toBe(false);
    world.climb = leaveClimb(floor) - 1e-6;
    runFor(world, 50);
    // Floors 1-3 left in the same step: 1-2 are the staircase (free), 3 may cost too.
    const lit = litCount(planOf(world, 3)) + litCount(planOf(world, floor));
    expect(lit).toBeGreaterThan(0);
    expect(world.missedWindows).toBe(lit);
    expect(world.hearts).toBe(roomy.maxHearts - lit);
  });

  it('the staircase floors 1-2 may leave untapped without costing a heart, even after the grace', () => {
    const world = createWorld(7, roomy);
    tapStarter(world);
    runFor(world, TUNING.startGraceMs + 100);
    world.climb = leaveClimb(2) - 1e-6;
    const events = runFor(world, 50);
    expect(hasLeftFrame(2, world.climb)).toBe(true);
    expect(events.filter((e) => e.type === 'missed')).toEqual([]);
    expect(world.hearts).toBe(roomy.maxHearts);
    for (const floor of [1, 2]) {
      const litIndex = planOf(world, floor).lit.indexOf(true);
      expect(markOf(world, floor, litIndex)?.spared).toBe(true);
    }
  });

  it('the starter window may leave the frame untapped without costing a heart', () => {
    const world = createWorld(7, roomy);
    // Start on a higher lit window instead of the starter.
    const plan1 = planOf(world, 1);
    tapWindow(world, { floor: 1, index: plan1.lit.indexOf(true) });
    expect(world.started).toBe(true);
    const events = runFor(world, 10_000);
    expect(hasLeftFrame(0, world.climb)).toBe(true);
    const starter = starterIndex(planOf(world, 0));
    expect(windowState(world, 0, starter)).toBe('lit');
    expect(events.some((e) => e.type === 'missed' && e.ref.floor === 0)).toBe(false);
  });
});

describe('endless run', () => {
  const endless = { ...game.presets.normal, maxHearts: 1_000_000 };

  it('no game over at 60 s, 120 s or 300 s while hearts remain', () => {
    const world = startedWorld(9, endless);
    for (const seconds of [60, 120, 300]) {
      runFor(world, seconds * 1000 - world.timeMs);
      expect(world.timeMs).toBeGreaterThanOrEqual(seconds * 1000 - STEP);
      expect(world.phase).toBe('playing');
      expect(world.over).toBeNull();
    }
    // Late in a run the speed is at the cap and the lit chance at its max.
    expect(currentSpeed(world)).toBe(TUNING.maxClimbSpeedCap);
    expect(litChanceForFloor(floorsReached(world), endless)).toBe(endless.litChanceMax);
    expect(floorsReached(world)).toBeLessThanOrEqual(maxPlausibleFloors(world.timeMs, endless));
  });

  it('announces a speed-up every 10 s while the speed still grows', () => {
    const world = startedWorld(9, { ...preset, maxHearts: 1000 });
    const levels = runFor(world, 31_000)
      .filter((e) => e.type === 'speedUp')
      .map((e) => (e.type === 'speedUp' ? e.level : 0));
    expect(levels).toEqual([1, 2, 3]);
  });
});

describe('taps', () => {
  it('a lit window gives an Air boost and becomes boosted', () => {
    const world = startedWorld(7, preset);
    const w = findWindow(world, 'lit');
    const events = tapAt(world, w.x, w.y);
    expect(events).toEqual([{ type: 'boost', ref: { floor: w.floor, index: w.index } }]);
    expect(world.boosts).toBe(1);
    expect(world.hearts).toBe(preset.maxHearts);
    expect(windowState(world, w.floor, w.index)).toBe('boosted');
  });

  it('a dark window costs one heart and counts a misTap', () => {
    const world = startedWorld(7, preset);
    const w = findWindow(world, 'dark');
    const events = tapAt(world, w.x, w.y);
    expect(events.map((e) => e.type)).toEqual(['misTap']);
    expect(world.hearts).toBe(preset.maxHearts - 1);
    expect(world.misTaps).toBe(1);
    expect(world.marks.get(windowKey(w.floor, w.index))?.misTapAtMs).toBe(world.timeMs);
  });

  it('an already boosted window costs a heart, but not a quick double tap', () => {
    const world = startedWorld(7, preset);
    const w = findWindow(world, 'lit');
    tapWindow(world, w);
    expect(tapWindow(world, w)).toEqual([]); // finger bounce
    expect(world.hearts).toBe(preset.maxHearts);
    runFor(world, TUNING.doubleTapGraceMs + 50);
    expect(tapWindow(world, w).map((e) => e.type)).toEqual(['misTap']);
    expect(world.hearts).toBe(preset.maxHearts - 1);
    expect(world.boosts).toBe(1);
  });

  it('a tap on the wall, the sky or the HUD does nothing', () => {
    const world = startedWorld(7, preset);
    const w = findWindow(world, 'dark');
    const wallY = w.y - WINDOW_HEIGHT / 2 + WINDOW_HEIGHT + (FLOOR_HEIGHT - WINDOW_HEIGHT) / 2;
    expect(tapAt(world, w.x, wallY)).toEqual([]);
    expect(tapAt(world, 2, 150)).toEqual([]);
    expect(tapAt(world, 90, 5)).toEqual([]);
    expect(world.hearts).toBe(preset.maxHearts);
    expect(world.misTaps).toBe(0);
  });
});

describe('windows leaving the frame', () => {
  it('a lit, untapped window costs exactly one heart once it has fully left', () => {
    const world = startedWorld(3, { ...preset, maxHearts: 1000 });
    const first = findWindow(world, 'lit');
    while (!hasLeftFrame(first.floor, world.climb)) {
      stepWorld(world, STEP);
      if (!hasLeftFrame(first.floor, world.climb)) {
        expect(windowState(world, first.floor, first.index)).toBe('lit');
      }
    }
    expect(windowState(world, first.floor, first.index)).toBe('missed');

    const events = runFor(world, 30_000);
    const missed = events.filter((e) => e.type === 'missed');
    const keys = new Set(
      missed.map((e) => (e.type === 'missed' ? windowKey(e.ref.floor, e.ref.index) : '')),
    );
    expect(keys.size).toBe(missed.length); // never twice for the same window
    expect(world.missedWindows).toBe(world.preset.maxHearts - world.hearts);
  });

  it('a boosted window that leaves costs nothing', () => {
    const world = startedWorld(3, { ...preset, maxHearts: 1000 });
    const w = findWindow(world, 'lit');
    tapWindow(world, w);
    while (!hasLeftFrame(w.floor, world.climb)) stepWorld(world, STEP);
    expect(windowState(world, w.floor, w.index)).toBe('boosted');
  });

  it('hearts never go below 0, even when many windows leave in one step', () => {
    const world = startedWorld(3, preset);
    const events = stepWorld(world, 20_000);
    expect(world.hearts).toBe(0);
    expect(world.missedWindows).toBe(preset.maxHearts);
    expect(events.filter((e) => e.type === 'outOfHearts')).toHaveLength(1);
  });
});

describe('hearts and revival', () => {
  it('nobody taps: the world goes down after exactly maxHearts lost', () => {
    const world = startedWorld(3, preset);
    const events = runFor(world, 60_000);
    expect(world.phase).toBe('down');
    expect(world.hearts).toBe(0);
    expect(heartsLost(runSummary(world))).toBe(preset.maxHearts);
    expect(events.at(-1)).toEqual({ type: 'outOfHearts' });
  });

  it('durationMs excludes the pause: nothing moves while the world is down', () => {
    const world = startedWorld(3, preset);
    runFor(world, 60_000);
    const { timeMs, climb } = world;
    expect(stepWorld(world, 5000)).toEqual([]);
    expect(tapAt(world, 90, 150)).toEqual([]);
    expect(world.timeMs).toBe(timeMs);
    expect(world.climb).toBe(climb);
    expect(runSummary(world).durationMs).toBe(Math.round(timeMs));
  });

  it('a correct answer gives one heart back and play continues', () => {
    const world = startedWorld(3, preset);
    runFor(world, 60_000);
    expect(useRevival(world)).toBe(true);
    revive(world);
    expect(world.phase).toBe('playing');
    expect(world.hearts).toBe(1);
    expect(world.heartsGranted).toBe(1);
  });

  it('the revival is used at most once per run', () => {
    const world = startedWorld(3, preset);
    runFor(world, 60_000);
    useRevival(world);
    revive(world);
    runFor(world, 60_000);
    expect(world.phase).toBe('down');
    expect(canRevive(world)).toBe(false);
    expect(useRevival(world)).toBe(false);
    expect(world.revivalsUsed).toBe(1);
    endRun(world);
    expect(world.over).toBe('hearts');
    expect(heartsLost(runSummary(world))).toBe(preset.maxHearts + 1);
  });

  it('windows leaving right after a revival cost no heart (grace)', () => {
    const world = startedWorld(3, preset);
    runFor(world, 60_000);
    useRevival(world);
    revive(world);
    const lostBefore = heartsLost(runSummary(world));
    runFor(world, TUNING.reviveGraceMs - 100);
    expect(heartsLost(runSummary(world))).toBe(lostBefore);
    expect(world.hearts).toBe(1);
  });

  it('heartsLost = misTaps + missedWindows matches the hearts the server will check', () => {
    for (let i = 0; i < 20; i++) {
      for (const revived of [false, true]) {
        const r = playWithBot(500 + i * 31, preset, i % 2 ? NOVICE : SKILLED, revived);
        const lost = heartsLost(r);
        const granted = r.world.heartsGranted;
        expect(lost).toBe(preset.maxHearts + granted - r.world.hearts);
        if (r.world.over === 'hearts') expect(lost).toBe(preset.maxHearts + granted);
        expect(r.world.revivalsUsed).toBeLessThanOrEqual(preset.maxRevivals);
      }
    }
  });
});

describe('run', () => {
  it('is deterministic for the same seed', () => {
    const a = startedWorld(42, preset);
    const b = startedWorld(42, preset);
    runFor(a, 5000);
    runFor(b, 5000);
    expect(a.climb).toBe(b.climb);
    expect([...a.marks.keys()]).toEqual([...b.marks.keys()]);
  });

  it('a perfect player reaches the time limit, within the server limit', () => {
    const world = startedWorld(5, preset);
    const events: WorldEvent[] = [];
    while (world.phase === 'playing') {
      events.push(...stepWorld(world, STEP));
      for (let floor = 1; floor < floorsReached(world) + 12; floor++) {
        const { count } = planOf(world, floor);
        for (let index = 0; index < count; index++) {
          if (windowState(world, floor, index) === 'lit') tapWindow(world, { floor, index });
        }
      }
    }
    expect(world.over).toBe('time');
    expect(events.at(-1)).toEqual({ type: 'timeUp' });
    expect(world.timeMs).toBe(preset.maxRunMs);
    expect(world.hearts).toBe(preset.maxHearts);
    expect(floorsReached(world)).toBeLessThanOrEqual(maxPlausibleFloors(world.timeMs, preset));
  });
});
