import type { SimState, WeatherKind } from '../core/types';
import { TICKS_PER_HOUR } from '../core/constants';
import { hourOfDay } from '../core/clock';
import { hashString } from '../core/rng';

const BLOCK_HOURS = 3;

/**
 * Seeded forecast: weather changes in 3-hour blocks, chosen by hashing the seed
 * and block index (so it never consumes the simulation RNG). Weather tends to
 * persist from one block to the next. God mode can override it for a while.
 */
export function forecast(seed: string, block: number): WeatherKind {
  const roll = (b: number) => (hashString(`${seed}:wx:${b}`) % 1000) / 1000;
  const pick = (r: number, b: number): WeatherKind => {
    const h = ((b * BLOCK_HOURS) % 24 + 7) % 24; // rough hour of the block start (sim starts 07:00)
    if (r < 0.5) return 'clear';
    if (r < 0.68) return 'cloudy';
    if (r < 0.84) return 'rain';
    if (r < 0.92) return h < 11 || h > 20 ? 'fog' : 'cloudy';
    return 'storm';
  };
  // Persistence: 45% of blocks keep the previous block's weather.
  if (block > 0 && roll(block * 7 + 3) < 0.45) return pick(roll(block - 1), block - 1);
  return pick(roll(block), block);
}

export function currentWeather(state: SimState): WeatherKind {
  const w = state.weather;
  if (w.override && state.tick < w.until) return w.override;
  return forecast(state.config.seed, Math.floor(state.tick / (TICKS_PER_HOUR * BLOCK_HOURS)));
}

export const powerOut = (state: SimState) => state.tick < state.power.outUntil;

/** How weather, darkness and power cuts change what people (and zombies) can see and want to do. */
export function conditions(state: SimState) {
  const w = currentWeather(state);
  const h = hourOfDay(state.tick);
  const dark = h < 5.5 || h > 20;
  let sight = w === 'fog' ? 0.5 : w === 'storm' ? 0.7 : w === 'rain' ? 0.85 : 1;
  if (dark && powerOut(state)) sight *= 0.65;
  const outdoorPenalty = w === 'storm' ? 0.55 : w === 'rain' ? 0.3 : 0;
  return { weather: w, sight, outdoorPenalty, dark };
}

export const WEATHER_LABEL: Record<WeatherKind, string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', storm: 'Thunderstorm', fog: 'Fog' };
export const WEATHER_ICON: Record<WeatherKind, string> = { clear: '☀', cloudy: '☁', rain: '🌧', storm: '⛈', fog: '🌫' };
