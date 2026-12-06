import { describe, expect, it } from 'vitest';
import { barHeights, percent, presetDetails, replayMessage, revivalLabel } from './format';

describe('admin format helpers', () => {
  it('formats shares as percent', () => {
    expect(percent(0)).toBe('0%');
    expect(percent(0.333)).toBe('33%');
    expect(percent(1)).toBe('100%');
  });

  it('labels the revival result', () => {
    expect(revivalLabel(1)).toBe('revived');
    expect(revivalLabel(0)).toBe('wrong');
    expect(revivalLabel(null)).toBe('-');
  });

  it('describes a preset with its hearts', () => {
    const text = presetDetails({
      name: 'normal',
      maxHearts: 3,
      maxRevivals: 1,
      litChanceStart: 0.3,
      litChancePerFloor: 0.01,
      litChanceMax: 0.6,
    });
    expect(text).toBe('3 hearts, 1 revival, 30%-60% lit');
  });

  it('scales bars to the tallest one', () => {
    expect(
      barHeights([
        { start: 0, count: 2 },
        { start: 1, count: 4 },
      ]),
    ).toEqual([50, 100]);
    expect(barHeights([{ start: 0, count: 0 }])).toEqual([0]);
    expect(barHeights([])).toEqual([]);
  });

  it('explains the allow-replay result', () => {
    expect(replayMessage('Owl', true, true)).toBe('Owl: released, they can play again');
    expect(replayMessage('Owl', false, true)).toBe("Owl: already finished, can't release");
    expect(replayMessage('Owl', false, false)).toBe('Owl: no email stored, nothing to release');
  });
});
