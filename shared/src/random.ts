// Seeded random numbers, so the client and the server can replay the same run
// from the seed returned by POST /api/run/start.

/** Returns a function that gives numbers in [0, 1). Same seed, same sequence (mulberry32). */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random integer seed for a new run. */
export function randomSeed(): number {
  return Math.floor(Math.random() * 4294967296) >>> 0;
}
