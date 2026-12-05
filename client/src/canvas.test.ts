import { describe, expect, it } from 'vitest';
import { integerScale } from './canvas';

describe('integerScale', () => {
  it('picks the largest whole scale that fits', () => {
    // iPhone-ish: 390x844 CSS px at 3x -> 1170x2532 device px -> 6
    expect(integerScale(390, 844, 3)).toBe(6);
  });

  it('is limited by the shorter side ratio', () => {
    expect(integerScale(1920, 1080, 1)).toBe(3);
  });

  it('never goes below 1', () => {
    expect(integerScale(100, 100, 1)).toBe(1);
  });
});
