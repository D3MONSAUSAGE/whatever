import type { WeatherKind } from '../core/types';
import { TICKS_PER_HOUR } from '../core/constants';
import type { OutbreakCtx } from '../outbreak/outbreak';
import { startFire } from './fires';
import { townName } from './stories';
import { WEATHER_LABEL } from './weather';

/** God-mode world events (weather, blackouts, fires). Deterministic like every command. */
export type WorldCommand =
  | { type: 'weather'; kind: WeatherKind | 'auto'; hours?: number }
  | { type: 'power'; hours: number }
  | { type: 'fire'; building?: number };

export const isWorldCommand = (c: { type: string }): c is WorldCommand => c.type === 'weather' || c.type === 'power' || c.type === 'fire';

export function applyWorldCommand(ctx: OutbreakCtx, cmd: WorldCommand) {
  const st = ctx.state;
  const town = townName(st.config.seed);
  switch (cmd.type) {
    case 'weather':
      if (cmd.kind === 'auto') { st.weather.override = null; st.weather.until = 0; ctx.log('god', 'Weather returns to the forecast', []); }
      else {
        st.weather.override = cmd.kind;
        st.weather.until = st.tick + Math.round((cmd.hours ?? 6) * TICKS_PER_HOUR);
        ctx.log('god', `Weather set to ${WEATHER_LABEL[cmd.kind].toLowerCase()} for ${cmd.hours ?? 6} hours`, []);
      }
      break;
    case 'power':
      if (cmd.hours <= 0) { st.power.outUntil = st.tick; ctx.log('world', `Power is back on in ${town}`, []); }
      else {
        st.power.outUntil = st.tick + Math.round(cmd.hours * TICKS_PER_HOUR);
        ctx.log('world', `⚡ Blackout! ${town} loses power for ${cmd.hours} hours`, []);
      }
      break;
    case 'fire': {
      let b = cmd.building !== undefined ? st.world.buildings[cmd.building] : undefined;
      if (!b) {
        const homes = st.world.buildings.filter((x) => (x.kind === 'house' || x.kind === 'apartment') && x.occupants.length);
        const pool = homes.length ? homes : st.world.buildings.filter((x) => x.kind === 'house');
        b = pool.length ? ctx.rng.pick(pool) : undefined;
      }
      if (b) startFire(ctx, b, 'Fire breaks out at');
      break;
    }
  }
}
