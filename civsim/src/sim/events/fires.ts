import type { Building, SimState } from '../core/types';
import { TICKS_PER_HOUR } from '../core/constants';
import type { OutbreakCtx } from '../outbreak/outbreak';
import { currentWeather } from './weather';

export const isBurning = (state: SimState, id: number) => state.fires.some((f) => f.building === id && !f.out);

const center = (b: Building) => ({ x: b.x + b.w / 2, z: b.z + b.d / 2 });

/** Set a building on fire: everyone inside gets out (with some smoke damage). */
export function startFire(ctx: OutbreakCtx, b: Building, cause: string): boolean {
  const st = ctx.state;
  if (isBurning(st, b.id)) return false;
  const rain = currentWeather(st) === 'rain' || currentWeather(st) === 'storm';
  const hours = (3 + ctx.rng.next() * 3) * (rain ? 0.6 : 1);
  st.fires.push({ building: b.id, started: st.tick, ends: st.tick + Math.round(hours * TICKS_PER_HOUR), out: false, wasAccessible: b.accessible });
  b.accessible = false;
  st.story.totals.fires++;
  const c = center(b);
  ctx.log('fire', `🔥 ${cause} ${b.name}!`, b.occupants.slice(0, 3), c.x, c.z);
  for (const id of [...b.occupants]) {
    const r = st.residents[id];
    if (!r || r.condition === 'dead' || r.condition === 'zombie') continue;
    ctx.evacuate(r);
    r.needs.health = Math.max(5, r.needs.health - ctx.rng.range(5, 25));
    r.needs.fear = Math.max(r.needs.fear, 80);
    r.memories.push({ tick: st.tick, text: `Escaped a fire at ${b.name}`, importance: 1 });
  }
  return true;
}

export function stepFires(ctx: OutbreakCtx) {
  const st = ctx.state;
  if (!st.fires.length) return;
  const wx = currentWeather(st);
  const wet = wx === 'rain' || wx === 'storm';
  for (const f of [...st.fires]) {
    const b = st.world.buildings[f.building];
    if (f.out) {
      if (st.tick > f.ends + TICKS_PER_HOUR * 2) st.fires.splice(st.fires.indexOf(f), 1); // smoke has cleared
      continue;
    }
    if (st.tick >= f.ends) {
      f.out = true; f.ends = st.tick;
      b.accessible = f.wasAccessible;
      const c = center(b);
      ctx.log('fire', `The fire at ${b.name} is out${wet ? ' (the rain helped)' : ''}`, [], c.x, c.z);
      continue;
    }
    if ((st.tick - f.started) % TICKS_PER_HOUR !== TICKS_PER_HOUR - 1) continue;
    // Hourly: rain shortens fires; dry weather lets them jump to close neighbours.
    if (wet) f.ends -= Math.round(TICKS_PER_HOUR * 0.5);
    if (!ctx.rng.chance(wet ? 0.04 : wx === 'clear' ? 0.16 : 0.1)) continue;
    const near = st.world.buildings.filter((o) => o.id !== b.id && !isBurning(st, o.id)
      && o.x <= b.x + b.w + 2 && o.x + o.w >= b.x - 2 && o.z <= b.z + b.d + 2 && o.z + o.d >= b.z - 2);
    if (near.length) startFire(ctx, ctx.rng.pick(near), `Fire spreads from ${b.name} to`);
  }
}
