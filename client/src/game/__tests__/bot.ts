// A simple simulated player for tuning tests. Not shipped in the game bundle.
// It notices a lit window some time after it scrolls into view, needs some time per tap,
// sometimes overlooks a window and sometimes taps a dark window by mistake.

import type { DifficultyPreset } from '@allnighter/shared';
import { createRng } from '@allnighter/shared';
import { GAME_HEIGHT } from '../../canvas';
import { HUD_HEIGHT, visibleFloors, windowKey, windowRect, type WindowRef } from '../layout';
import {
  canRevive,
  createWorld,
  endRun,
  planOf,
  revive,
  runSummary,
  stepWorld,
  tapWindow,
  useRevival,
  windowState,
  type World,
  type WorldEvent,
} from '../world';
import type { RunSummary } from '../logic';

export interface BotSkill {
  /** Mean time to notice a lit window after it scrolled into view. */
  reactionMs: number;
  /** +- random spread of the reaction time. */
  reactionSpreadMs: number;
  /** Minimum time between two taps (aim + move the finger). */
  tapCostMs: number;
  /** Chance to never notice a window. */
  overlookChance: number;
  /** Chance that a tap lands on a dark window instead. */
  misTapChance: number;
}

export const NOVICE: BotSkill = {
  reactionMs: 650,
  reactionSpreadMs: 300,
  tapCostMs: 420,
  overlookChance: 0.04,
  misTapChance: 0.02,
};

export const SKILLED: BotSkill = {
  reactionMs: 350,
  reactionSpreadMs: 120,
  tapCostMs: 250,
  overlookChance: 0.01,
  misTapChance: 0.005,
};

/** Never overlooks, never slips, reacts fast: it only loses when there is too much to tap. */
export const PERFECT: BotSkill = {
  reactionMs: 250,
  reactionSpreadMs: 50,
  tapCostMs: 200,
  overlookChance: 0,
  misTapChance: 0,
};

export interface BotResult extends RunSummary {
  world: World;
}

const STEP_MS = 1000 / 60;

/** Lit or dark windows the bot can see and reach (fully below the HUD, on the screen). */
function reachableWindows(world: World): Array<WindowRef & { y: number }> {
  const out: Array<WindowRef & { y: number }> = [];
  for (const floor of visibleFloors(world.climb)) {
    const { count } = planOf(world, floor);
    for (let index = 0; index < count; index++) {
      const r = windowRect(count, floor, index, world.climb);
      if (r.y >= HUD_HEIGHT && r.y + r.h / 2 < GAME_HEIGHT) out.push({ floor, index, y: r.y });
    }
  }
  return out;
}

/**
 * Plays one run. `reviveCorrect` decides the revival answer; the stub in
 * client/src/quiz/revival.ts always answers 'over', the real question is right about half the time.
 */
export function playWithBot(
  seed: number,
  preset: DifficultyPreset,
  skill: BotSkill,
  reviveCorrect = false,
): BotResult {
  const world = createWorld(seed, preset);
  const rng = createRng(seed ^ 0x5bd1e995);
  const noticeAt = new Map<string, number>();
  let freeAtMs = 0;

  const handle = (events: WorldEvent[]): void => {
    if (!events.some((e) => e.type === 'outOfHearts')) return;
    if (reviveCorrect && canRevive(world) && useRevival(world)) revive(world);
    else endRun(world);
  };

  while (world.phase !== 'over') {
    handle(stepWorld(world, STEP_MS));
    if (world.phase !== 'playing') continue;
    const reachable = reachableWindows(world);
    const lit = reachable.filter((w) => windowState(world, w.floor, w.index) === 'lit');
    for (const w of lit) {
      const key = windowKey(w.floor, w.index);
      if (noticeAt.has(key)) continue;
      const overlooked = rng() < skill.overlookChance;
      const delay = skill.reactionMs + (rng() * 2 - 1) * skill.reactionSpreadMs;
      noticeAt.set(key, overlooked ? Infinity : world.timeMs + delay);
    }
    if (!world.started) {
      // The building waits for the first tap, so the bot takes all the time it needs.
      const first = lit.sort((a, b) => b.y - a.y)[0];
      if (!first) throw new Error('no lit window on the start screen');
      handle(tapWindow(world, first));
      continue;
    }
    if (world.timeMs < freeAtMs) continue;
    // The most urgent noticed window: the lowest on the screen.
    const target = lit
      .filter((w) => (noticeAt.get(windowKey(w.floor, w.index)) ?? Infinity) <= world.timeMs)
      .sort((a, b) => b.y - a.y)[0];
    if (!target) continue;
    freeAtMs = world.timeMs + skill.tapCostMs;
    const dark = reachable.filter((w) => windowState(world, w.floor, w.index) === 'dark');
    const slip = rng() < skill.misTapChance && dark.length > 0;
    handle(tapWindow(world, slip ? dark[Math.floor(rng() * dark.length)]! : target));
  }
  return { ...runSummary(world), world };
}

export function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}
