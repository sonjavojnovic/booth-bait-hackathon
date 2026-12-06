// A fixed preset for unit tests, so retuning config/game.json does not break them.

import type { DifficultyPreset } from '@allnighter/shared';

export const TEST_PRESET: DifficultyPreset = {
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
  scoring: { pointsPerFloor: 10, pointsPerSecondSurvived: 2, revivalBonus: 100 },
};
