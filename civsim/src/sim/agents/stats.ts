import type { Resident, SimState } from '../core/types';

/**
 * Character stats (0–100). They start from each person's personality, age and
 * job, then change with what happens to them: stopping a zombie raises valor,
 * being let in by strangers raises cooperation, being turned away lowers it.
 */
export type StatId = 'cooperation' | 'valor' | 'physical' | 'wits' | 'nerve';
export type Stats = Record<StatId, number>;
export interface Growth { tick: number; stat: StatId; delta: number; reason: string }

export const STAT_IDS: StatId[] = ['cooperation', 'valor', 'physical', 'wits', 'nerve'];
export const STAT_INFO: Record<StatId, { name: string; icon: string; desc: string; color: string }> = {
  cooperation: { name: 'Cooperation', icon: '🤝', desc: 'Puts themselves at risk for others: opens the door, shares, helps.', color: '#5ad17a' },
  valor: { name: 'Valor', icon: '🦁', desc: 'Faces danger head on instead of running.', color: '#f4c84a' },
  physical: { name: 'Physical', icon: '💪', desc: 'Strength, speed and stamina. Outruns zombies, wins fights.', color: '#ef7b5b' },
  wits: { name: 'Wits', icon: '🧠', desc: 'Spots danger early and keeps a clear head.', color: '#6aa8ff' },
  nerve: { name: 'Nerve', icon: '🧊', desc: 'Stays calm. Low nerve means freezing in terror.', color: '#b58cff' },
};

/** Small deterministic hash → [0, 1). */
function unit(id: number, salt: number): number {
  let h = (id + 1) * 374761393 + salt * 668265263;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const clamp = (v: number) => Math.max(5, Math.min(99, Math.round(v)));

const TOUGH_JOBS = ['Police Officer', 'Firefighter', 'Warehouse Worker', 'Forklift Driver'];
const CALM_JOBS = ['Doctor', 'Nurse', 'Police Officer', 'Firefighter'];
const SHARP_JOBS = ['Doctor', 'Engineer', 'Lawyer', 'Analyst', 'Journalist', 'Teacher', 'Accountant'];

/** Starting stats: no RNG, so adding them never changes how a town plays out. */
export function baseStats(r: Pick<Resident, 'id' | 'traits' | 'age' | 'ageGroup' | 'occupation'>): Stats {
  const t = r.traits, u = (k: number) => unit(r.id, k);
  const job = r.occupation;
  const prime = r.ageGroup === 'adult' ? 1 - Math.abs(r.age - 30) / 40 : 0;
  return {
    cooperation: clamp(18 + t.empathy * 45 + t.sociability * 22 + u(1) * 15),
    valor: clamp(8 + t.bravery * 68 + (CALM_JOBS.includes(job) ? 12 : 0) + u(2) * 12 - (r.ageGroup === 'child' ? 12 : 0)),
    physical: clamp(r.ageGroup === 'child' ? 18 + r.age * 2 + u(3) * 15
      : r.ageGroup === 'elder' ? 42 - (r.age - 65) * 0.8 + u(3) * 15
      : 42 + prime * 22 + u(3) * 22 + (TOUGH_JOBS.includes(job) ? 14 : 0)),
    wits: clamp(15 + t.curiosity * 38 + t.diligence * 25 + u(4) * 15 + (SHARP_JOBS.includes(job) ? 8 : 0) - (r.ageGroup === 'child' ? 10 : 0)),
    nerve: clamp(12 + t.bravery * 32 + u(5) * 40 + (CALM_JOBS.includes(job) ? 12 : 0) - (r.ageGroup === 'child' ? 14 : 0)),
  };
}

/** A stat as it is right now (physical drops when hurt, tired or sick). */
export function stat(r: Resident, id: StatId): number {
  const v = (r.stats ?? baseStats(r))[id];
  if (id !== 'physical') return v;
  return v * (0.4 + 0.6 * r.needs.health / 100) * (r.needs.energy < 20 ? 0.8 : 1) * (r.condition === 'sick' ? 0.7 : 1);
}
/** 0..1 version for formulas. */
export const s01 = (r: Resident, id: StatId) => stat(r, id) / 100;

/** Change a stat because of something that happened; remembered and (if big) told. */
export function growStat(ctx: { state: SimState; log: (kind: string, text: string, actors: number[], x?: number, z?: number) => void }, r: Resident, id: StatId, delta: number, reason: string) {
  r.stats ??= baseStats(r);
  const before = r.stats[id];
  const after = clamp(before + delta);
  if (after === before) return;
  r.stats[id] = after;
  const g = (r.growth ??= []);
  g.push({ tick: ctx.state.tick, stat: id, delta: after - before, reason });
  if (g.length > 12) g.splice(0, g.length - 12);
  if (Math.abs(after - before) >= 4) ctx.log('growth', `${r.firstName} ${r.lastName}'s ${STAT_INFO[id].name.toLowerCase()} ${after > before ? 'rose' : 'fell'} (${reason})`, [r.id]);
}

/** One-line character summary from the stats. */
export function personality(r: Resident): string {
  const s = r.stats ?? baseStats(r);
  const hi = (k: StatId) => s[k] >= 62, lo = (k: StatId) => s[k] <= 35;
  if (r.ageGroup === 'child') return hi('nerve') ? 'A fearless kid' : hi('cooperation') ? 'A kind-hearted kid' : 'Just a kid';
  if (hi('valor') && hi('cooperation')) return hi('physical') ? 'A born protector' : 'Brave and selfless';
  if (hi('valor') && lo('cooperation')) return 'Brave, but looks out for number one';
  if (lo('valor') && hi('cooperation')) return 'Timid, with a big heart';
  if (lo('valor') && lo('cooperation')) return lo('nerve') ? 'Panics and saves themselves' : 'Keeps their head down';
  if (hi('wits') && hi('nerve')) return 'Cool-headed and sharp';
  if (lo('nerve')) return 'Jumpy and easily rattled';
  if (hi('physical')) return 'Strong and steady';
  if (hi('cooperation')) return 'A good neighbour';
  return 'An ordinary person';
}
