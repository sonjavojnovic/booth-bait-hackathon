// The game world: pure state + step function. No DOM, no drawing, no real clock.
// The renderer reads it, the game screen feeds it time and taps, tests drive it with bots.
//
// Rules (contract v2): the player has hearts. Tapping a window that is not lit costs one;
// a lit window that leaves the frame untapped costs one. Windows have no timers. At 0 hearts
// the world stops ('down') and the game screen asks the revival question: revive() gives one
// heart back and play continues, endRun() ends it. timeMs only counts active play.
// The building waits at the street until the player taps the first lit window: before
// that nothing moves, no time passes and a tap on a dark window costs nothing.
// There is no time limit: the climb speeds up and more windows light up the higher you get,
// until the hearts run out. maxRunMs (15 min) is only a backstop ('time' end, "Sunrise!").

import type { DifficultyPreset } from '@allnighter/shared';
import { floorPlan, STAIRCASE_FLOORS, type FloorPlan } from './building';
import { hasLeftFrame, hitTestWindow, windowKey, type WindowRef } from './layout';
import {
  climbSpeed,
  momentumAfterBoost,
  momentumAfterDecay,
  momentumAfterHeartLost,
  speedLevel,
  TUNING,
  type RunSummary,
} from './logic';

export type WindowState = 'dark' | 'lit' | 'boosted' | 'missed';

/** What happened to a window during the run. Untouched windows have no mark. */
export interface WindowMark {
  boostedAtMs: number | null;
  /** Last tap that cost a heart on this window (for the red flash). */
  misTapAtMs: number | null;
  /** Left the frame lit and untapped. */
  missedAtMs: number | null;
  /** True when it left the frame lit during the revive grace: no heart lost. */
  spared: boolean;
}

/** playing -> down (0 hearts, waiting for the revival) -> playing or over. */
export type WorldPhase = 'playing' | 'down' | 'over';
export type GameOverReason = 'hearts' | 'time';

export type WorldEvent =
  | { type: 'boost'; ref: WindowRef }
  | { type: 'misTap'; ref: WindowRef }
  | { type: 'missed'; ref: WindowRef }
  | { type: 'speedUp'; level: number }
  | { type: 'outOfHearts' }
  | { type: 'timeUp' };

export interface World {
  readonly seed: number;
  readonly preset: DifficultyPreset;
  /** False until the first lit window is tapped. Until then the world does not move. */
  started: boolean;
  /** Active play time in ms. Does not move while the world is down or over. */
  timeMs: number;
  /** Camera position in floors (fractional). */
  climb: number;
  momentum: number;
  hearts: number;
  boosts: number;
  misTaps: number;
  missedWindows: number;
  revivalsUsed: number;
  /** Hearts won back with a correct revival answer. */
  heartsGranted: number;
  /** Set by revive(): until then a lit window leaving the frame costs no heart. */
  graceUntilMs: number;
  phase: WorldPhase;
  over: GameOverReason | null;
  /** The highest floor whose windows have all left the frame and been checked. */
  checkedFloor: number;
  marks: Map<string, WindowMark>;
  /** Cache of floorPlan() results. */
  plans: Map<number, FloorPlan>;
}

export function createWorld(seed: number, preset: DifficultyPreset): World {
  return {
    seed,
    preset,
    started: false,
    timeMs: 0,
    climb: 0,
    momentum: TUNING.momentumStart,
    hearts: preset.maxHearts,
    boosts: 0,
    misTaps: 0,
    missedWindows: 0,
    revivalsUsed: 0,
    heartsGranted: 0,
    graceUntilMs: -Infinity,
    phase: 'playing',
    over: null,
    checkedFloor: 0,
    marks: new Map(),
    plans: new Map(),
  };
}

// ---- Reading the world ----

export function planOf(world: World, floor: number): FloorPlan {
  let plan = world.plans.get(floor);
  if (!plan) {
    plan = floorPlan(world.seed, floor, world.preset);
    world.plans.set(floor, plan);
  }
  return plan;
}

export function windowState(world: World, floor: number, index: number): WindowState {
  const mark = world.marks.get(windowKey(floor, index));
  if (mark?.boostedAtMs != null) return 'boosted';
  if (mark?.missedAtMs != null) return 'missed';
  return planOf(world, floor).lit[index] ? 'lit' : 'dark';
}

export function markOf(world: World, floor: number, index: number): WindowMark | undefined {
  return world.marks.get(windowKey(floor, index));
}

/** Whole floors climbed: the number sent to the server. */
export function floorsReached(world: World): number {
  return Math.floor(world.climb);
}

export function runSummary(world: World): RunSummary {
  return {
    floors: floorsReached(world),
    boosts: world.boosts,
    misTaps: world.misTaps,
    missedWindows: world.missedWindows,
    durationMs: Math.round(world.timeMs),
  };
}

export function currentSpeed(world: World): number {
  return climbSpeed(world.preset, world.timeMs, world.momentum);
}

/** Hearts the HUD has room for: maxHearts, or more if a revival gave an extra one. */
export function heartSlots(world: World): number {
  return Math.max(world.preset.maxHearts, world.hearts);
}

// ---- Changing the world ----

function markFor(world: World, ref: WindowRef): WindowMark {
  const key = windowKey(ref.floor, ref.index);
  let mark = world.marks.get(key);
  if (!mark) {
    mark = { boostedAtMs: null, misTapAtMs: null, missedAtMs: null, spared: false };
    world.marks.set(key, mark);
  }
  return mark;
}

/** Takes one heart. At 0 the world goes down and waits for the revival. */
function loseHeart(world: World, events: WorldEvent[]): void {
  world.hearts -= 1;
  world.momentum = momentumAfterHeartLost(world.momentum);
  if (world.hearts <= 0) {
    world.hearts = 0;
    world.phase = 'down';
    events.push({ type: 'outOfHearts' });
  }
}

/** Advances the world by dtMs of active play. Returns what happened, for effects and sounds. */
export function stepWorld(world: World, dtMs: number): WorldEvent[] {
  if (world.phase !== 'playing' || !world.started) return [];
  const dt = Math.max(0, Math.min(dtMs, world.preset.maxRunMs - world.timeMs));
  const events: WorldEvent[] = [];
  const levelBefore = speedLevel(world.preset, world.timeMs);

  // Speed at the START of the step: never overshoots the server's maxPlausibleFloors().
  world.climb += (currentSpeed(world) * dt) / 1000;
  world.timeMs += dt;
  world.momentum = momentumAfterDecay(world.momentum, dt);
  const level = speedLevel(world.preset, world.timeMs);
  if (level > levelBefore) events.push({ type: 'speedUp', level });

  checkWindowsLeavingFrame(world, events);
  if (world.phase === 'playing' && world.timeMs >= world.preset.maxRunMs) {
    world.phase = 'over';
    world.over = 'time';
    events.push({ type: 'timeUp' });
  }
  pruneOldFloors(world);
  return events;
}

/**
 * Every lit, untapped window that has fully left the frame costs one heart, exactly once.
 * Stops as soon as hearts reach 0: what is left is checked after the revival (inside the grace).
 * The ground floor and the staircase floors (1-2) never cost a heart: they start at the bottom
 * edge and leave the frame 2-3 s after the first tap, too soon for a first-timer to be blamed.
 * Their lit windows still give a boost when tapped. Checking starts at floor 1 (the ground floor
 * is never checked), and floors 1-2 are marked spared like windows inside the grace.
 */
function checkWindowsLeavingFrame(world: World, events: WorldEvent[]): void {
  while (hasLeftFrame(world.checkedFloor + 1, world.climb)) {
    const floor = world.checkedFloor + 1;
    const plan = planOf(world, floor);
    for (let index = 0; index < plan.count; index++) {
      if (windowState(world, floor, index) !== 'lit') continue;
      if (world.phase !== 'playing') return;
      const mark = markFor(world, { floor, index });
      mark.missedAtMs = world.timeMs;
      if (floor <= STAIRCASE_FLOORS || world.timeMs < world.graceUntilMs) {
        mark.spared = true;
        continue;
      }
      world.missedWindows += 1;
      events.push({ type: 'missed', ref: { floor, index } });
      loseHeart(world, events);
    }
    world.checkedFloor = floor;
  }
}

/** Forgets floors far below the screen, so the maps stay small. */
function pruneOldFloors(world: World): void {
  const below = world.checkedFloor - 3;
  for (const floor of world.plans.keys()) if (floor < below) world.plans.delete(floor);
  for (const key of world.marks.keys()) {
    if (Number(key.split(':')[0]) < below) world.marks.delete(key);
  }
}

/**
 * A tap on a window. Lit -> Air boost (the first one starts the climb). Dark or already boosted -> one heart lost.
 * A repeat tap on a window boosted moments ago is ignored (see TUNING.doubleTapGraceMs).
 */
export function tapWindow(world: World, ref: WindowRef): WorldEvent[] {
  if (world.phase !== 'playing') return [];
  const state = windowState(world, ref.floor, ref.index);
  if (!world.started && state !== 'lit') return []; // Not started yet: only a lit window counts.
  const mark = markFor(world, ref);
  if (state === 'lit') {
    if (!world.started) {
      world.started = true;
      world.graceUntilMs = world.timeMs + TUNING.startGraceMs;
    }
    mark.boostedAtMs = world.timeMs;
    world.boosts += 1;
    world.momentum = momentumAfterBoost(world.momentum);
    return [{ type: 'boost', ref }];
  }
  const boostedJustNow =
    mark.boostedAtMs != null && world.timeMs - mark.boostedAtMs < TUNING.doubleTapGraceMs;
  if (boostedJustNow) return [];
  mark.misTapAtMs = world.timeMs;
  world.misTaps += 1;
  const events: WorldEvent[] = [{ type: 'misTap', ref }];
  loseHeart(world, events);
  return events;
}

/** Handles a tap at internal coordinates. A tap on a wall or the sky does nothing. */
export function tapAt(world: World, x: number, y: number): WorldEvent[] {
  if (world.phase !== 'playing') return [];
  const isLit = (r: WindowRef): boolean => windowState(world, r.floor, r.index) === 'lit';
  const ref = hitTestWindow(world.climb, (f) => planOf(world, f).count, x, y, isLit);
  return ref ? tapWindow(world, ref) : [];
}

// ---- Revival ----

/** True when the world is down and the preset still allows a revival question. */
export function canRevive(world: World): boolean {
  return world.phase === 'down' && world.revivalsUsed < world.preset.maxRevivals;
}

/** Uses up one revival (call when the question is shown). False if none is left. */
export function useRevival(world: World): boolean {
  if (!canRevive(world)) return false;
  world.revivalsUsed += 1;
  return true;
}

/** Correct answer: one heart back, play continues with a short grace. */
export function revive(world: World): void {
  if (world.phase !== 'down') return;
  world.hearts = 1;
  world.heartsGranted += 1;
  world.phase = 'playing';
  world.graceUntilMs = world.timeMs + TUNING.reviveGraceMs;
}

/** Wrong answer, no revival left, or offline: the run is over. */
export function endRun(world: World): void {
  if (world.phase === 'over') return;
  world.phase = 'over';
  world.over = 'hearts';
}
