// Timing of the revival overlay before the question can be answered (pure, tested).
// The game is about tapping fast, so a reflex tap must never pick an answer by accident.

/** Countdown shown before the question appears. */
export const WARNING_FROM = 3;
/** How long each countdown number shows. */
export const WARNING_STEP_MS = 800;
/** After the question appears, the buttons stay disabled this long before they take taps. */
export const ARM_MS = 600;

/** ['3', '2', '1'] for WARNING_FROM = 3. */
export function warningLabels(from: number = WARNING_FROM): string[] {
  return Array.from({ length: Math.max(0, from) }, (_, i) => String(from - i));
}

/** Time from 0 hearts until the first answer tap can count. */
export function msUntilAnswerable(from: number = WARNING_FROM): number {
  return warningLabels(from).length * WARNING_STEP_MS + ARM_MS;
}
