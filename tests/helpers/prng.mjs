/**
 * Deterministic seeded PRNG utilities (Mulberry32 + Box-Muller).
 * Ensures bit-reproducible sampling across runs and Node 20/22 environments.
 */
export function createPrng(seed = 20261216) {
  let a = seed >>> 0;
  function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function uniform(lo = 0, hi = 1) {
    return lo + (hi - lo) * next();
  }
  function normal(mean = 0, std = 1) {
    const u1 = Math.max(next(), 1e-12);
    const u2 = next();
    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + std * z0;
  }
  function choice(arr) {
    return arr[Math.floor(next() * arr.length)];
  }
  return { seed: seed >>> 0, next, uniform, normal, choice };
}
