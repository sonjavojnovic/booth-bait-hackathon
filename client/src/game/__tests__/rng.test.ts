import { describe, expect, it } from 'vitest';
import { mixColor } from '../palette';
import { createStream, deriveSeed, pick, randInt } from '../rng';

describe('rng helpers', () => {
  it('streams with the same seed and salt repeat', () => {
    const a = createStream(123, 1);
    const b = createStream(123, 1);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('different salts give different streams', () => {
    expect(deriveSeed(123, 1)).not.toBe(deriveSeed(123, 2));
    expect(createStream(123, 1)()).not.toBe(createStream(123, 2)());
  });

  it('randInt stays in range, both ends inclusive', () => {
    const rng = createStream(9, 9);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) seen.add(randInt(rng, 4, 6));
    expect([...seen].sort()).toEqual([4, 5, 6]);
  });

  it('pick throws on an empty list', () => {
    expect(() => pick(() => 0.5, [])).toThrow();
  });
});

describe('mixColor', () => {
  it('blends two colors', () => {
    expect(mixColor('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixColor('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mixColor('#000000', '#ff0000', 0.5)).toBe('#800000');
  });
});
