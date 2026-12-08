import type { DaySummary, Resident, StoryState, WeatherKind, Zombie } from '../core/types';
import { dayOf } from '../core/clock';
import { hashString } from '../core/rng';
import type { OutbreakCtx } from '../outbreak/outbreak';
import { currentWeather } from './weather';

/**
 * Stories: turns raw simulation into moments worth telling. Milestones are
 * detected here and logged as 'story' events (each told once), and every
 * midnight the day is summarised for the newspaper. Reads state only; uses no
 * randomness, so it never changes how the simulation plays out.
 */

const TOWN_NAMES = ['Harbor', 'Millbrook', 'Ashford', 'Pinecrest', 'Fairhaven', 'Redwater', 'Oakvale', 'Stonebridge', 'Elmwood', 'Brightfield'];

/** A town name derived from the seed ("harbor-1" → "Harbor"). */
export function townName(seed: string): string {
  const word = seed.match(/[a-zA-Z]{3,}/)?.[0];
  if (word) return word[0].toUpperCase() + word.slice(1).toLowerCase();
  return TOWN_NAMES[hashString(seed) % TOWN_NAMES.length];
}

export function newStoryState(): StoryState {
  const totals = { deaths: 0, infections: 0, turned: 0, stopped: 0, breakins: 0, fires: 0, recoveries: 0 };
  return { flags: {}, feed: [], days: [], totals, dayStart: { ...totals }, today: { stories: [], lost: [], stoppedBy: {}, weather: [] }, outbreakActive: false };
}

export const fullName = (r: Resident) => `${r.firstName} ${r.lastName}`;
const alive = (r: Resident) => r.condition !== 'dead' && r.condition !== 'zombie';

/** Events worth keeping in the Stories feed. */
export function isHighlight(kind: string, text: string): boolean {
  if (kind === 'story' || kind === 'fire' || kind === 'god' || kind === 'world' || kind === 'mutation' || kind === 'family' || kind === 'game') return true;
  if (kind === 'barricade') return /is boarded up/.test(text);
  if (kind === 'door') return !/bangs on the door/.test(text);
  if (kind !== 'outbreak') return false;
  return /broke into|stopped a zombie|turned into a zombie|holds the door|died of/.test(text);
}

/** Tell a story once. Weight (1–10) decides newspaper prominence. */
export function tell(ctx: OutbreakCtx, key: string, text: string, weight: number, actors: number[] = [], x?: number, z?: number) {
  const s = ctx.state.story;
  if (s.flags[key] !== undefined) return;
  s.flags[key] = ctx.state.tick;
  ctx.log('story', text, actors, x, z);
  s.today.stories.push({ text, weight, actor: actors[0] });
  if (s.today.stories.length > 40) { s.today.stories.sort((a, b) => b.weight - a.weight); s.today.stories.length = 30; }
}

function streetOf(name: string): string | null {
  const m = name.match(/^\d+\s+(.+)$/);
  return m ? m[1] : null;
}

const MILESTONES = { stopped: [3, 6, 10, 15, 25], held: [4, 8, 15], spread: [4, 8, 15], bites: [4, 8, 15], deaths: [10, 25, 50, 100, 200] };
const SHARE = [[0.25, 'a quarter of'], [0.5, 'half of'], [0.75, 'three quarters of']] as const;

export function stepStories(ctx: OutbreakCtx) {
  const st = ctx.state;
  const s = st.story;
  if (st.tick > 0 && dayOf(st.tick) !== dayOf(st.tick - 1)) closeDay(ctx);
  weatherWatch(ctx);
  if (st.tick % 30 !== 0) return;
  const town = townName(st.config.seed);
  const pop = st.residents.length;
  const living = st.residents.filter(alive);
  const carriers = st.residents.filter((r) => r.infection).length;
  const active = carriers > 0 || st.zombies.length > 0;
  if (!st.pathogens.length) return;
  // Tower defence: zombies come in waves along the street; there's no "outbreak" to narrate.
  if (st.td && !st.td.outcome) { s.outbreakActive = false; return; }

  if (active) s.outbreakActive = true;
  else if (s.outbreakActive) {
    s.outbreakActive = false;
    tell(ctx, `over:${st.tick}`, `The outbreak is over. ${living.length} of ${pop} people in ${town} made it through.`, 7);
  }

  for (const p of st.pathogens) {
    const cur = st.residents.filter((r) => r.infection?.pathogen === p.id).length + st.zombies.filter((z) => z.pathogen === p.id).length;
    for (const [share, words] of SHARE) if (cur >= pop * share) tell(ctx, `share:${p.id}:${share}`, `${p.name} has now reached ${words} ${town}`, 3 + share * 6);
    for (const n of MILESTONES.deaths) if (p.stats.deaths >= n) tell(ctx, `deaths:${p.id}:${n}`, `${p.name} has now claimed ${n} lives`, Math.min(9, 3 + n / 15));
  }

  if (st.zombies.length >= 5 && st.zombies.length > living.length) tell(ctx, 'outnumbered', `Zombies now outnumber the living in ${town}`, 8);
  if (living.length === 1 && pop > 3) tell(ctx, 'lastone', `${fullName(living[0])} is the last person left alive in ${town}`, 10, [living[0].id]);
  if (living.length === 0 && pop > 0) tell(ctx, 'fallen', `${town} has fallen. No one survived.`, 10);

  // Heroes, super-spreaders and the worst zombies.
  for (const r of st.residents) {
    const f = r.feats;
    for (const n of MILESTONES.stopped) if (f.stopped >= n) tell(ctx, `stop:${r.id}:${n}`, `${fullName(r)} has stopped ${n} zombies`, Math.min(9, 3 + n * 0.6), [r.id]);
    for (const n of MILESTONES.held) if (f.held >= n) tell(ctx, `held:${r.id}:${n}`, `${fullName(r)} has held the door ${n} times`, 3 + n * 0.5, [r.id]);
    for (const n of MILESTONES.spread) if (f.spread >= n) tell(ctx, `spread:${r.id}:${n}`, `Super-spreader: ${fullName(r)} has passed a disease to ${n} people`, 3 + n * 0.3, [r.id]);
  }
  for (const z of st.zombies) {
    const was = z.fromResident !== null ? st.residents[z.fromResident] : null;
    for (const n of MILESTONES.bites) if (z.bites >= n) tell(ctx, `bites:${z.fromResident ?? `z${z.id}`}:${n}`, `${was ? `The zombie that was once ${fullName(was)}` : `Zombie #${z.id + 1}, from out of town,`} has bitten ${n} people`, 3 + n * 0.4, was ? [was.id] : [], z.x, z.z);
  }

  // Streets and families down to their last survivors.
  const streets = new Map<string, Resident[]>();
  const homes = new Map<number, Resident[]>();
  for (const r of st.residents) {
    const st2 = streetOf(st.world.buildings[r.homeId].name);
    if (st2) { if (!streets.has(st2)) streets.set(st2, []); streets.get(st2)!.push(r); }
    if (!homes.has(r.homeId)) homes.set(r.homeId, []);
    homes.get(r.homeId)!.push(r);
  }
  for (const [street, rs] of streets) {
    if (rs.length < 5) continue;
    const left = rs.filter(alive);
    if (left.length >= 1 && left.length <= 2) {
      const who = left.length === 1 ? fullName(left[0]) : left[0].lastName === left[1].lastName ? `${left[0].firstName} and ${left[1].firstName} ${left[0].lastName}` : `${fullName(left[0])} and ${fullName(left[1])}`;
      const h = st.world.buildings[left[0].homeId];
      tell(ctx, `street:${street}:last`, `${who} ${left.length === 1 ? 'is' : 'are'} the last survivor${left.length === 1 ? '' : 's'} on ${street}`, 6, left.map((r) => r.id), h.x + h.w / 2, h.z + h.d / 2);
    }
    if (left.length === 0) tell(ctx, `street:${street}:fallen`, `Silence on ${street}: none of its ${rs.length} residents survived`, 7);
  }
  for (const [hid, rs] of homes) {
    if (rs.length < 3) continue;
    const left = rs.filter(alive);
    if (left.length === 1) tell(ctx, `home:${hid}`, `${fullName(left[0])} is the only one left of the ${left[0].lastName} household`, 5, [left[0].id]);
  }
}

const WX_TEXT: Record<WeatherKind, string> = {
  clear: 'The skies clear', cloudy: 'Clouds roll in', rain: 'It starts to rain', storm: 'A thunderstorm breaks over', fog: 'A thick fog settles over',
};

function weatherWatch(ctx: OutbreakCtx) {
  const st = ctx.state;
  const w = currentWeather(st);
  const key = st.story.flags.wx;
  const prev = key === undefined ? null : (['clear', 'cloudy', 'rain', 'storm', 'fog'] as WeatherKind[])[key];
  if (prev === w) return;
  st.story.flags.wx = ['clear', 'cloudy', 'rain', 'storm', 'fog'].indexOf(w);
  if (!st.story.today.weather.includes(w)) st.story.today.weather.push(w);
  if (prev === null) return;
  const town = townName(st.config.seed);
  ctx.log('world', `${WX_TEXT[w]}${w === 'storm' || w === 'fog' ? ` ${town}` : ''}`, []);
}

function closeDay(ctx: OutbreakCtx) {
  const st = ctx.state;
  const s = st.story;
  const t = s.totals, d0 = s.dayStart;
  const living = st.residents.filter(alive).length;
  const heroId = Object.entries(s.today.stoppedBy).sort((a, b) => b[1] - a[1])[0];
  const hero = heroId ? st.residents[Number(heroId[0])] : null;
  const summary: DaySummary = {
    day: dayOf(st.tick - 1),
    alive: living,
    infected: st.residents.filter((r) => r.infection).length,
    zombies: st.zombies.length,
    dead: st.residents.filter((r) => r.condition === 'dead').length,
    recovered: st.residents.filter((r) => r.condition === 'recovered').length,
    population: st.residents.length,
    deaths: t.deaths - d0.deaths, infections: t.infections - d0.infections, turned: t.turned - d0.turned,
    stopped: t.stopped - d0.stopped, breakins: t.breakins - d0.breakins, fires: t.fires - d0.fires, recoveries: t.recoveries - d0.recoveries,
    weather: s.today.weather.length ? [...s.today.weather] : [currentWeather(st)],
    stories: [...s.today.stories].sort((a, b) => b.weight - a.weight).slice(0, 8),
    lost: s.today.lost.slice(0, 40),
    hero: hero ? { id: hero.id, name: fullName(hero), stopped: Number(heroId![1]) } : null,
  };
  s.days.push(summary);
  if (s.days.length > 60) s.days.shift();
  s.dayStart = { ...t };
  s.today = { stories: [], lost: [], stoppedBy: {}, weather: [currentWeather(st)] };
  ctx.log('paper', `📰 The ${townName(st.config.seed)} Gazette: Day ${summary.day} edition is out`, []);
}

// ---------------------------------------------------------------- hooks called from the outbreak code

export function onInfected(ctx: OutbreakCtx, r: Resident, pid: number, source: { resident?: Resident; zombie?: Zombie }) {
  const st = ctx.state;
  const p = st.pathogens[pid];
  st.story.totals.infections++;
  if (source.resident) source.resident.feats.spread++;
  if (source.zombie) source.zombie.bites++;
  if (p.patientZero === null) {
    p.patientZero = r.id;
    tell(ctx, `p0:${pid}`, `${fullName(r)} is patient zero of ${p.name}`, 6, [r.id]);
  }
}

export function onLost(ctx: OutbreakCtx, r: Resident, how: 'died' | 'turned', pathogenName: string, first: boolean) {
  const s = ctx.state.story;
  if (how === 'died') s.totals.deaths++; else s.totals.turned++;
  s.today.lost.push(`${fullName(r)}, ${r.age}${how === 'turned' ? ' (turned)' : ''}`);
  if (first) tell(ctx, `first:${how}:${pathogenName}`, how === 'died' ? `First death from ${pathogenName}: ${fullName(r)}, ${r.age}` : `The first zombie rises: ${fullName(r)} has turned`, how === 'died' ? 6 : 8, [r.id]);
}

export function onStopped(ctx: OutbreakCtx, r: Resident) {
  const s = ctx.state.story;
  r.feats.stopped++;
  s.totals.stopped++;
  s.today.stoppedBy[r.id] = (s.today.stoppedBy[r.id] ?? 0) + 1;
}
