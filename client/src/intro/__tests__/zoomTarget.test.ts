import { describe, expect, it } from 'vitest';
import { zoomTarget } from '../zoomTarget';

describe('zoomTarget', () => {
  for (const [width, height] of [
    [360, 640],
    [390, 844],
    [430, 932],
  ] as const) {
    it(`${width}x${height}: the tower is inside the viewport and centred`, () => {
      const p = zoomTarget({ width, height });
      expect(Math.abs(p.x - width / 2)).toBeLessThanOrEqual(3);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(height);
      // Portrait cover crop fills the height: the tower sits at 45% of it.
      expect(p.y).toBeCloseTo(height * 0.45, 0);
    });
  }

  it('follows object-position when the image is cropped vertically (landscape)', () => {
    const p = zoomTarget({ width: 768, height: 384 });
    // Drawn 768x768, 384 px cropped, 60% of that above: top = -230.4.
    expect(p.x).toBeCloseTo(384);
    expect(p.y).toBeCloseTo(-230.4 + 0.45 * 768);
  });
});
