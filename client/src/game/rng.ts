// Seeded random helpers built on the shared mulberry32 createRng().
// Separate "streams" (seed + salt) keep the floor layout independent of the spawn order,
// so the same seed always gives the same building and the same spawn pattern.

import { createRng } from '@allnighter/shared';

export type Rng = () => number;

/** Stream salts. Never reorder: changing them changes every run. */
export const STREAM = {
  spawn: 1,
  layout: 2,
  decor: 3,
} as const;

/** Mixes a seed and a salt into a new 32-bit seed (murmur3 finalizer). */
export function deriveSeed(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export function createStream(seed: number, salt: number): Rng {
  return createRng(deriveSeed(seed, salt));
}

/** Integer in [min, max], both inclusive. */
export function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Float in [min, max). */
export function randRange(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick() from an empty list');
  return items[Math.floor(rng() * items.length)]!;
}
