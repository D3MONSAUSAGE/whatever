import { TICKS_PER_HOUR } from '../core/constants';
import type { Building, SimState } from '../core/types';

/** How long the town remembers where zombies were seen. */
export const DANGER_TICKS = TICKS_PER_HOUR * 3;
const MAX_SPOTS = 60;

/** Record (or refresh) a zombie sighting. No RNG: safe to call from anywhere. */
export function noteDanger(state: SimState, x: number, z: number) {
  const t = state.tick;
  if (state.danger.length && t - state.danger[0].tick > DANGER_TICKS) state.danger = state.danger.filter((d) => t - d.tick <= DANGER_TICKS);
  for (const d of state.danger) {
    if (Math.hypot(d.x - x, d.z - z) < 5) { d.tick = t; return; }
  }
  state.danger.push({ x: Math.round(x), z: Math.round(z), tick: t });
  if (state.danger.length > MAX_SPOTS) state.danger.shift();
}

/** Were zombies seen within `radius` tiles of (x, z) recently? */
export function dangerAt(state: SimState, x: number, z: number, radius = 9): boolean {
  const t = state.tick;
  for (const d of state.danger) if (t - d.tick <= DANGER_TICKS && Math.hypot(d.x - x, d.z - z) <= radius) return true;
  return false;
}

/** The building whose footprint (plus its doorstep) contains (x, z), if any. */
export function buildingAt(buildings: Building[], x: number, z: number): Building | null {
  for (const b of buildings) {
    if (x >= b.x - 0.6 && x <= b.x + b.w + 0.6 && z >= b.z - 0.6 && z <= b.z + b.d + 0.6) return b;
    if (Math.abs(b.door.x + 0.5 - x) < 0.9 && Math.abs(b.door.z + 0.5 - z) < 0.9) return b;
  }
  return null;
}
