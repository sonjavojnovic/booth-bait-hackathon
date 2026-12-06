import { describe, expect, it } from 'vitest';
import { ARM_MS, msUntilAnswerable, WARNING_STEP_MS, warningLabels } from './revivalTiming';

describe('revival warning timing', () => {
  it('counts down 3, 2, 1', () => {
    expect(warningLabels()).toEqual(['3', '2', '1']);
    expect(warningLabels(0)).toEqual([]);
  });

  it('blocks answer taps long enough to stop a reflex tap, but not forever', () => {
    expect(ARM_MS).toBeGreaterThanOrEqual(300);
    expect(msUntilAnswerable()).toBe(3 * WARNING_STEP_MS + ARM_MS);
    expect(msUntilAnswerable()).toBeGreaterThanOrEqual(2000);
    expect(msUntilAnswerable()).toBeLessThanOrEqual(4000);
  });
});
