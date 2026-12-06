// Balance tests: simulated players on the real presets from config/game.json.
// If you retune config/game.json or TUNING in logic.ts and these fail, check the numbers
// still make sense: a first-timer lasts roughly 40-70 s with one revival, skilled players
// climb clearly higher, a lit window stays on screen long enough to tap, and even a perfect
// player loses within about 3 minutes (there is no time limit, the booth queue must move).

import { maxPlausibleFloors } from '@allnighter/shared';
import { describe, expect, it } from 'vitest';
import game from '../../../../config/game.json';
import { HUD_HEIGHT, FLOOR_HEIGHT, WINDOW_TOP_OFFSET } from '../layout';
import { GAME_HEIGHT } from '../../canvas';
import { climbSpeed } from '../logic';
import { average, NOVICE, PERFECT, playWithBot, SKILLED, type BotResult } from './bot';

const RUNS = 30;
type PresetName = keyof typeof game.presets;
const NAMES: PresetName[] = ['easy', 'normal', 'hard'];

function playMany(name: PresetName, skill: typeof NOVICE, revived: boolean): BotResult[] {
  const preset = game.presets[name];
  return Array.from({ length: RUNS }, (_, i) =>
    playWithBot(1000 + i * 7919, preset, skill, revived),
  );
}

describe('balance on normal', () => {
  const novice = playMany('normal', NOVICE, true);
  const skilled = playMany('normal', SKILLED, true);

  it('a first-time player lasts about 40-70 seconds, including one revival', () => {
    const seconds = average(novice.map((r) => r.durationMs / 1000));
    expect(seconds).toBeGreaterThan(40);
    expect(seconds).toBeLessThan(70);
  });

  it('most first-timers run out of hearts before the time limit', () => {
    expect(novice.filter((r) => r.world.over === 'hearts').length).toBeGreaterThan(RUNS / 2);
  });

  it('a skilled player climbs noticeably higher', () => {
    const noviceFloors = average(novice.map((r) => r.floors));
    const skilledFloors = average(skilled.map((r) => r.floors));
    expect(skilledFloors).toBeGreaterThan(noviceFloors * 1.3);
  });
});

describe('fairness', () => {
  it('at top speed a lit window stays tappable for at least 1.5 s', () => {
    // From fully below the HUD until it has left the bottom of the screen.
    const travelPx = GAME_HEIGHT - (HUD_HEIGHT - WINDOW_TOP_OFFSET);
    for (const name of NAMES) {
      const preset = game.presets[name];
      const topSpeed = climbSpeed(preset, preset.maxRunMs, 1);
      expect(travelPx / FLOOR_HEIGHT / topSpeed).toBeGreaterThan(1.5);
    }
  });
});

describe('endless', () => {
  it(
    'even a perfect player runs out of hearts within about 3 minutes',
    { timeout: 120_000 },
    () => {
      for (const name of NAMES) {
        const runs = Array.from({ length: 10 }, (_, i) =>
          playWithBot(1000 + i * 7919, game.presets[name], PERFECT, true),
        );
        for (const r of runs) {
          expect(r.world.over).toBe('hearts');
          expect(r.durationMs).toBeLessThan(180_000);
        }
      }
    },
  );
});

describe('plausibility', () => {
  it('no bot ever beats the server limit on any preset', { timeout: 60_000 }, () => {
    for (const name of NAMES) {
      const preset = game.presets[name];
      for (const r of playMany(name, SKILLED, true)) {
        expect(r.floors).toBeLessThanOrEqual(maxPlausibleFloors(r.durationMs, preset));
        expect(r.durationMs).toBeLessThanOrEqual(preset.maxRunMs);
      }
    }
  });
});
