import { hash2 } from '../core/rng';

/** Smooth 2D value noise in [0,1], deterministic for a given seed number. */
export function valueNoise(x: number, z: number, scale: number, seed: number): number {
  const fx = x / scale, fz = z / scale;
  const x0 = Math.floor(fx), z0 = Math.floor(fz);
  const tx = fx - x0, tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hash2(x0, z0, seed), b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed), d = hash2(x0 + 1, z0 + 1, seed);
  return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}

export function fbm(x: number, z: number, scale: number, seed: number): number {
  return valueNoise(x, z, scale, seed) * 0.6 + valueNoise(x, z, scale / 2.3, seed + 17) * 0.3 + valueNoise(x, z, scale / 5, seed + 31) * 0.1;
}
