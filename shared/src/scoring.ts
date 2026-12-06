// Pure scoring rules. The SERVER is the source of truth; the client may call
// these only to show a preview.

import type { DifficultyPreset, EventConfig, Run, ScoringWeights, Tier } from './types';
import { TIERS } from './types';

export type ScoreInput = Pick<Run, 'floors' | 'survivalMs' | 'revivalCorrect'>;

/**
 * Integer score, never negative: floors + whole seconds of active play, plus the revival bonus
 * only when the revival question was answered correctly (revivalCorrect === 1).
 */
export function computeScore(run: ScoreInput, config: { scoring: ScoringWeights }): number {
  const w = config.scoring;
  const seconds = Math.floor(run.survivalMs / 1000);
  const raw =
    run.floors * w.pointsPerFloor +
    seconds * w.pointsPerSecondSurvived +
    (run.revivalCorrect === 1 ? w.revivalBonus : 0);
  return Math.max(0, Math.round(raw));
}

/**
 * Highest tier whose minScore and minCorrect are both reached, or null.
 * `correct` is 0 or 1: whether the revival question was answered correctly.
 */
export function computeTier(
  score: number,
  correct: number,
  config: Pick<EventConfig, 'tiers'>,
): Tier | null {
  let best: Tier | null = null;
  for (const tier of TIERS) {
    const rule = config.tiers[tier];
    if (score >= rule.minScore && correct >= rule.minCorrect) best = tier;
  }
  return best;
}

/**
 * The most floors a perfect player can climb in `elapsedMs`:
 * speed starts at climbSpeedStart and grows by climbAcceleration each second,
 * so floors = v0 * t + a * t^2 / 2. Time is capped at the preset's maxRunMs.
 * The caller should add some network slack to elapsedMs before calling.
 */
export function maxPlausibleFloors(elapsedMs: number, preset: DifficultyPreset): number {
  const t = Math.max(0, Math.min(elapsedMs, preset.maxRunMs)) / 1000;
  const floors = preset.climbSpeedStart * t + (preset.climbAcceleration * t * t) / 2;
  return Math.ceil(floors);
}

/**
 * A run ends when hearts reach 0, so it lost at least maxHearts. It can lose one more
 * per heart granted by a correct revival answer (heartsGranted comes from the server's
 * own revival record, never from the client).
 */
export function heartsLostIsPlausible(
  heartsLost: number,
  maxHearts: number,
  heartsGranted: number,
): boolean {
  return heartsLost >= maxHearts && heartsLost <= maxHearts + heartsGranted;
}

/** Chance (0..1) that a window on `floor` is lit: grows per floor, capped at litChanceMax. */
export function litChanceForFloor(floor: number, preset: DifficultyPreset): number {
  const chance = preset.litChanceStart + preset.litChancePerFloor * Math.max(0, floor);
  return Math.min(preset.litChanceMax, chance);
}
