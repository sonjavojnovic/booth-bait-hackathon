// Pure scoring rules. The SERVER is the source of truth; the client may call
// these only to show a preview.

import type { DifficultyPreset, EventConfig, Run, ScoringWeights, Tier } from './types';
import { TIERS } from './types';

export type ScoreInput = Pick<Run, 'floors' | 'burnouts' | 'survivalMs' | 'correct'>;

/** Integer score, never negative. `correct: null` (quiz not answered) counts as 0. */
export function computeScore(run: ScoreInput, config: { scoring: ScoringWeights }): number {
  const w = config.scoring;
  const seconds = Math.floor(run.survivalMs / 1000);
  const raw =
    run.floors * w.pointsPerFloor +
    seconds * w.pointsPerSecondSurvived +
    (run.correct ?? 0) * w.pointsPerCorrectAnswer -
    run.burnouts * w.burnoutPenalty;
  return Math.max(0, Math.round(raw));
}

/** Highest tier whose minScore and minCorrect are both reached, or null. */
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
