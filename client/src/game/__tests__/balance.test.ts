// Balance tests: simulated players on the real presets from config/game.json.
// If you retune config/game.json or TUNING in logic.ts and these fail, check the numbers
// still make sense: first-timers should last roughly 40-60 s, skilled players climb higher.

import { maxPlausibleFloors } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import game from '../../../../config/game.json';
import { average, NOVICE, playWithBot, SKILLED, type BotResult } from './bot';

const RUNS = 40;

function playMany(presetName: keyof typeof game.presets, skill: typeof NOVICE): BotResult[] {
  const preset = game.presets[presetName];
  return Array.from({ length: RUNS }, (_, i) => playWithBot(1000 + i * 7919, preset, skill));
}

describe('balance on normal', () => {
  const novice = playMany('normal', NOVICE);
  const skilled = playMany('normal', SKILLED);

  it('a first-time player lasts about 40-60 seconds on average', () => {
    const seconds = average(novice.map((r) => r.survivalMs / 1000));
    expect(seconds).toBeGreaterThan(38);
    expect(seconds).toBeLessThan(58);
  });

  it('some first-timers burn out before the time limit', () => {
    expect(novice.filter((r) => r.world.over === 'burnouts').length).toBeGreaterThan(RUNS / 4);
  });

  it('a skilled player climbs noticeably higher', () => {
    const noviceFloors = average(novice.map((r) => r.floors));
    const skilledFloors = average(skilled.map((r) => r.floors));
    expect(skilledFloors).toBeGreaterThan(noviceFloors * 1.25);
  });
});

describe('plausibility', () => {
  it('no bot ever beats the server limit on any preset', () => {
    for (const name of ['easy', 'normal', 'hard'] as const) {
      for (const r of playMany(name, SKILLED)) {
        expect(r.floors).toBeLessThanOrEqual(maxPlausibleFloors(r.survivalMs, game.presets[name]));
        expect(r.survivalMs).toBeLessThanOrEqual(game.presets[name].maxRunMs);
      }
    }
  });
});
