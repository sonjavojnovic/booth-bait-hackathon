// STUB: the quiz session replaces this.
// Revival overlay: when hearts reach 0, one question pops up. Correct = +1 heart, wrong = over.

import type { RevivalOutcome } from '@allnighter/shared';

/** Loads the run's revival question at run start, so it can show even offline. */
export function prefetchRevival(_runId: string): void {}

/** Shows the revival question and resolves when the player answered (or it timed out). */
export function showRevival(_runId: string): Promise<RevivalOutcome> {
  return Promise.resolve('over');
}
