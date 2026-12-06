import { START_HOUR, TICKS_PER_DAY, TICKS_PER_HOUR } from './constants';

/** Absolute game time in hours since day 1 00:00 for a given tick. */
export function hoursAt(tick: number): number {
  return START_HOUR + tick / TICKS_PER_HOUR;
}
export function hourOfDay(tick: number): number {
  return hoursAt(tick) % 24;
}
export function dayOf(tick: number): number {
  return Math.floor((tick + START_HOUR * TICKS_PER_HOUR) / TICKS_PER_DAY) + 1;
}
export function formatClock(tick: number): string {
  const h = hourOfDay(tick);
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `Day ${dayOf(tick)} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
/** True if hour h is within [open, close), handling ranges across midnight. */
export function inHours(h: number, range: [number, number] | null): boolean {
  if (!range) return true;
  const [a, b] = range;
  return a <= b ? h >= a && h < b : h >= a || h < b;
}
