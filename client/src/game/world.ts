// The game world: pure state + step function. No DOM, no drawing, no real clock.
// The renderer reads it, the game screen feeds it time and taps, tests drive it with bots.

import type { DifficultyPreset } from '@allnighter/shared';
import { hitTestWindow, isScrolledOff, windowCount, windowKey, type WindowRef } from './layout';
import {
  climbSpeed,
  isBurnedOut,
  momentumAfterBoost,
  momentumAfterBurnout,
  momentumAfterDecay,
  nextSpawnDelayMs,
  pickSpawn,
  TUNING,
  type RunNumbers,
} from './logic';
import { createStream, STREAM, type Rng } from './rng';

export type WindowStatus = 'lit' | 'boosted' | 'burnt';

export interface LitWindow extends WindowRef {
  key: string;
  status: WindowStatus;
  litAtMs: number;
  /** When it was boosted or burnt out. */
  endedAtMs: number | null;
  /** Picks the student pose and direction. */
  variant: number;
}

export type GameOverReason = 'burnouts' | 'time';

export type WorldEvent =
  | { type: 'lit'; window: LitWindow }
  | { type: 'boost'; window: LitWindow }
  | { type: 'burnout'; window: LitWindow; cause: 'timeout' | 'scrolled' }
  | { type: 'gameOver'; reason: GameOverReason };

export interface World {
  readonly seed: number;
  readonly preset: DifficultyPreset;
  timeMs: number;
  /** Camera position in floors (fractional). */
  climb: number;
  momentum: number;
  boosts: number;
  burnouts: number;
  nextSpawnAtMs: number;
  /** Windows that are lit or recently ended, by windowKey(). Dark windows are not stored. */
  windows: Map<string, LitWindow>;
  over: GameOverReason | null;
  readonly spawnRng: Rng;
}

export function createWorld(seed: number, preset: DifficultyPreset): World {
  return {
    seed,
    preset,
    timeMs: 0,
    climb: 0,
    momentum: TUNING.momentumStart,
    boosts: 0,
    burnouts: 0,
    nextSpawnAtMs: TUNING.firstSpawnMs,
    windows: new Map(),
    over: null,
    spawnRng: createStream(seed, STREAM.spawn),
  };
}

/** Whole floors climbed: the number sent to the server. */
export function floorsReached(world: World): number {
  return Math.floor(world.climb);
}

export function runNumbers(world: World): RunNumbers {
  return {
    floors: floorsReached(world),
    burnouts: world.burnouts,
    survivalMs: Math.round(world.timeMs),
  };
}

export function currentSpeed(world: World): number {
  return climbSpeed(world.preset, world.timeMs, world.momentum);
}

export function litWindows(world: World): LitWindow[] {
  return [...world.windows.values()].filter((w) => w.status === 'lit');
}

/** Advances the world by dtMs. Returns what happened, for effects and sounds. */
export function stepWorld(world: World, dtMs: number): WorldEvent[] {
  if (world.over) return [];
  const dt = Math.min(dtMs, world.preset.maxRunMs - world.timeMs);
  const events: WorldEvent[] = [];

  // Speed at the START of the step: never overshoots the server's maxPlausibleFloors().
  world.climb += (currentSpeed(world) * dt) / 1000;
  world.timeMs += dt;
  world.momentum = momentumAfterDecay(world.momentum, dt);

  spawnDueWindows(world, events);
  burnOutExpiredWindows(world, events);
  pruneOldWindows(world);
  checkGameOver(world, events);
  return events;
}

function spawnDueWindows(world: World, events: WorldEvent[]): void {
  while (world.timeMs >= world.nextSpawnAtMs) {
    world.nextSpawnAtMs += nextSpawnDelayMs(world.preset, world.nextSpawnAtMs, world.spawnRng);
    if (litWindows(world).length >= TUNING.maxLitWindows) continue;
    const ref = pickSpawn(
      {
        climb: world.climb,
        speed: currentSpeed(world),
        burnoutMs: TUNING.legacyBurnoutMs,
        windowCount: (floor) => windowCount(world.seed, floor),
        isTaken: (r) => world.windows.has(windowKey(r.floor, r.index)),
      },
      world.spawnRng,
    );
    if (!ref) continue;
    const window: LitWindow = {
      ...ref,
      key: windowKey(ref.floor, ref.index),
      status: 'lit',
      litAtMs: world.timeMs,
      endedAtMs: null,
      variant: Math.floor(world.spawnRng() * 4),
    };
    world.windows.set(window.key, window);
    events.push({ type: 'lit', window });
  }
}

function burnOutExpiredWindows(world: World, events: WorldEvent[]): void {
  for (const window of world.windows.values()) {
    if (window.status !== 'lit') continue;
    const timedOut = isBurnedOut(window.litAtMs, world.timeMs, TUNING.legacyBurnoutMs);
    const scrolled = isScrolledOff(window.floor, world.climb);
    if (!timedOut && !scrolled) continue;
    window.status = 'burnt';
    window.endedAtMs = world.timeMs;
    world.burnouts += 1;
    world.momentum = momentumAfterBurnout(world.momentum);
    events.push({ type: 'burnout', window, cause: timedOut ? 'timeout' : 'scrolled' });
  }
}

/** Forgets ended windows that are far below the screen, so the map stays small. */
function pruneOldWindows(world: World): void {
  for (const [key, window] of world.windows) {
    if (window.status !== 'lit' && window.floor < world.climb - 3) world.windows.delete(key);
  }
}

function checkGameOver(world: World, events: WorldEvent[]): void {
  if (world.burnouts >= TUNING.legacyMaxBurnouts) world.over = 'burnouts';
  else if (world.timeMs >= world.preset.maxRunMs) world.over = 'time';
  if (world.over) events.push({ type: 'gameOver', reason: world.over });
}

/** Gives an Air boost to a lit window. Returns null if the window is not lit. */
export function boostWindow(world: World, key: string): WorldEvent | null {
  if (world.over) return null;
  const window = world.windows.get(key);
  if (!window || window.status !== 'lit') return null;
  window.status = 'boosted';
  window.endedAtMs = world.timeMs;
  world.boosts += 1;
  world.momentum = momentumAfterBoost(world.momentum);
  return { type: 'boost', window };
}

/** Handles a tap at internal coordinates. Returns the boost event, or null on a miss. */
export function tapAt(world: World, x: number, y: number): WorldEvent | null {
  if (world.over) return null;
  const isLit = (r: WindowRef): boolean =>
    world.windows.get(windowKey(r.floor, r.index))?.status === 'lit';
  const ref = hitTestWindow(world.seed, world.climb, x, y, isLit);
  if (!ref) return null;
  return boostWindow(world, windowKey(ref.floor, ref.index));
}
