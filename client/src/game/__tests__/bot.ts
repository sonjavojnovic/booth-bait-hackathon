// A simple simulated player for tuning tests. Not shipped in the game bundle.
// It notices a lit window after a reaction delay, needs some time per tap,
// and sometimes overlooks a window completely.

import type { DifficultyPreset } from '@allnighter/shared';
import { createRng } from '@allnighter/shared';
import { boostWindow, createWorld, litWindows, runNumbers, stepWorld, type World } from '../world';

export interface BotSkill {
  /** Mean time to notice a newly lit window. */
  reactionMs: number;
  /** +- random spread of the reaction time. */
  reactionSpreadMs: number;
  /** Minimum time between two taps (aim + move the finger). */
  tapCostMs: number;
  /** Chance to never notice a window. */
  overlookChance: number;
}

export const NOVICE: BotSkill = {
  reactionMs: 750,
  reactionSpreadMs: 350,
  tapCostMs: 480,
  overlookChance: 0.05,
};

export const SKILLED: BotSkill = {
  reactionMs: 380,
  reactionSpreadMs: 150,
  tapCostMs: 260,
  overlookChance: 0.01,
};

export interface BotResult {
  floors: number;
  burnouts: number;
  survivalMs: number;
  boosts: number;
  world: World;
}

const STEP_MS = 1000 / 60;

export function playWithBot(seed: number, preset: DifficultyPreset, skill: BotSkill): BotResult {
  const world = createWorld(seed, preset);
  const botRng = createRng(seed ^ 0x5bd1e995);
  const noticeAt = new Map<string, number>();
  let freeAtMs = 0;

  while (!world.over) {
    stepWorld(world, STEP_MS);
    for (const w of litWindows(world)) {
      if (noticeAt.has(w.key)) continue;
      const overlooked = botRng() < skill.overlookChance;
      const delay = skill.reactionMs + (botRng() * 2 - 1) * skill.reactionSpreadMs;
      noticeAt.set(w.key, overlooked ? Infinity : w.litAtMs + delay);
    }
    if (world.timeMs < freeAtMs) continue;
    const target = litWindows(world)
      .filter((w) => (noticeAt.get(w.key) ?? Infinity) <= world.timeMs)
      .sort((a, b) => a.litAtMs - b.litAtMs)[0];
    if (target && boostWindow(world, target.key)) freeAtMs = world.timeMs + skill.tapCostMs;
  }
  return { ...runNumbers(world), boosts: world.boosts, world };
}

export function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}
