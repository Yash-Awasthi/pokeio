// Deterministic PRNG for the simulation. Same seed → same stream → same game.
// The only host randomness in the code base is `randomSeed()`, used when a caller gives no seed.
export function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

export const randomSeed = () => (Math.random() * 2 ** 31) | 0;
