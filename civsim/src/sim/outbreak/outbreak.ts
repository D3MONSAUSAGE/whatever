import { TICKS_PER_HOUR, WALK_SPEED } from '../core/constants';
import { formatClock } from '../core/clock';
import type { Rng } from '../core/rng';
import type { Appearance, Building, Pathogen, PathogenTraits, PresetId, Resident, SimState, Zombie } from '../core/types';
import { findPath } from '../nav/astar';
import type { NavGrid } from '../nav/navGrid';
import { HAIR, PANTS, SHIRTS, SKIN } from '../agents/population';
import { PRESETS, TRAIT_RANGES, clampTraits } from './pathogens';
import { onInfected, onLost, onStopped } from '../events/stories';
import { conditions } from '../events/weather';
import { noteDanger } from '../agents/knowledge';
import { growStat, s01 } from '../agents/stats';

export interface Threat { x: number; z: number; d: number; zombieId: number }

export interface OutbreakCtx {
  state: SimState;
  nav: NavGrid;
  rng: Rng;
  log: (kind: string, text: string, actors: number[], x?: number, z?: number) => void;
  /** Get a resident out of whatever building they are in (fires, evacuations). */
  evacuate: (r: Resident) => void;
  /** Recomputed every tick, never saved: nearest zombie seen by each outdoor resident. */
  threats: Map<number, Threat>;
}

const PER_HOUR = 1 / TICKS_PER_HOUR;
const SEE_RADIUS = 7;
const name = (r: Resident) => `${r.firstName} ${r.lastName}`;
export const isAlive = (r: Resident) => r.condition !== 'dead' && r.condition !== 'zombie';
const susceptible = (r: Resident, pid: number) => (r.condition === 'healthy' || r.condition === 'recovered') && !r.immune.includes(pid);

// ------------------------------------------------------------------ spatial buckets

/** Uniform grid of outdoor living residents, rebuilt each tick. */
export class Buckets {
  private cells = new Map<number, number[]>();
  constructor(private size = 4) {}
  build(residents: Resident[]) {
    this.cells.clear();
    for (const r of residents) {
      if (!isAlive(r) || r.state === 'inside') continue;
      const k = this.key(r.x, r.z);
      const c = this.cells.get(k);
      if (c) c.push(r.id); else this.cells.set(k, [r.id]);
    }
  }
  private key(x: number, z: number) { return Math.floor(x / this.size) * 4096 + Math.floor(z / this.size); }
  /** Ids within radius of (x,z), in ascending id order (deterministic). */
  near(residents: Resident[], x: number, z: number, radius: number): Resident[] {
    const out: Resident[] = [];
    const c0x = Math.floor((x - radius) / this.size), c1x = Math.floor((x + radius) / this.size);
    const c0z = Math.floor((z - radius) / this.size), c1z = Math.floor((z + radius) / this.size);
    for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
      const c = this.cells.get(cx * 4096 + cz);
      if (!c) continue;
      for (const id of c) { const r = residents[id]; if (Math.hypot(r.x - x, r.z - z) <= radius) out.push(r); }
    }
    return out.sort((a, b) => a.id - b.id);
  }
}

// ------------------------------------------------------------------ infection lifecycle

export function infect(ctx: OutbreakCtx, r: Resident, pid: number, cause: string, source: { resident?: Resident; zombie?: Zombie } = {}): boolean {
  if (!susceptible(r, pid)) return false;
  const p = ctx.state.pathogens[pid];
  const t = ctx.state.tick;
  const inc = p.traits.incubationHours * TICKS_PER_HOUR * (0.7 + ctx.rng.next() * 0.6);
  r.condition = 'incubating';
  r.infection = { pathogen: pid, stage: 'incubating', since: t, stageEnds: t + Math.max(1, Math.round(inc)) };
  p.stats.infected++;
  onInfected(ctx, r, pid, source);
  if (cause) {
    r.memories.push({ tick: t, text: cause, importance: 0.9 });
    ctx.log('outbreak', `${name(r)}: ${cause.toLowerCase()}`, [r.id]);
  }
  return true;
}

function removeFromBuilding(ctx: OutbreakCtx, r: Resident) {
  if (r.insideId === null) return;
  const b = ctx.state.world.buildings[r.insideId];
  const i = b.occupants.indexOf(r.id);
  if (i >= 0) b.occupants.splice(i, 1);
}

/** Make everyone inside a building panic and run out. */
function panicBuilding(ctx: OutbreakCtx, b: Building, reason: string) {
  for (const oid of [...b.occupants]) {
    const o = ctx.state.residents[oid];
    if (!isAlive(o)) continue;
    o.needs.fear = 100;
    o.nextDecisionTick = ctx.state.tick;
    o.lastScareTick = ctx.state.tick;
    o.memories.push({ tick: ctx.state.tick, text: reason, importance: 1 });
  }
}

function grieve(ctx: OutbreakCtx, r: Resident, what: string) {
  for (const rel of r.relationships) {
    const o = ctx.state.residents[rel.id];
    if (!isAlive(o)) continue;
    if (rel.kind === 'coworker' && rel.affinity < 0.4) continue;
    o.needs.fear = Math.min(100, o.needs.fear + 25 + rel.affinity * 20);
    o.memories.push({ tick: ctx.state.tick, text: `Heard that ${rel.kind === 'coworker' ? 'coworker ' : ''}${r.firstName} ${what}`, importance: 0.8 + rel.affinity * 0.2 });
    if (rel.kind !== 'coworker' && rel.kind !== 'friend') growStat(ctx, o, 'nerve', -4, `lost ${r.firstName}`);
  }
}

function die(ctx: OutbreakCtx, r: Resident, p: Pathogen) {
  removeFromBuilding(ctx, r);
  r.condition = 'dead';
  r.infection = null;
  r.path = []; r.running = false;
  r.needs.health = 0;
  p.stats.deaths++;
  ctx.log('outbreak', `${name(r)} died of ${p.name}`, [r.id]);
  onLost(ctx, r, 'died', p.name, p.stats.deaths === 1);
  grieve(ctx, r, `died of ${p.name}`);
}

function newZombie(ctx: OutbreakCtx, pid: number, x: number, z: number, appearance: Appearance, from: number | null): Zombie {
  const zb: Zombie = {
    id: ctx.state.nextZombieId++, fromResident: from, pathogen: pid, appearance,
    x, z, prevX: x, prevZ: z, heading: ctx.rng.range(-Math.PI, Math.PI), stride: 0,
    path: [], pathIndex: 0, targetId: null, siegeId: null,
    nextThink: ctx.state.tick + ctx.rng.int(0, 10), biteReadyTick: ctx.state.tick + 20, bites: 0,
  };
  ctx.state.zombies.push(zb);
  return zb;
}

function turn(ctx: OutbreakCtx, r: Resident, p: Pathogen) {
  const inside = r.insideId !== null && r.state === 'inside' ? ctx.state.world.buildings[r.insideId] : null;
  removeFromBuilding(ctx, r);
  const others = inside ? inside.occupants.length : 0;
  if (inside) { r.x = inside.door.x + 0.5; r.z = inside.door.z + 0.5; }
  r.prevX = r.x; r.prevZ = r.z;
  r.condition = 'zombie';
  r.infection = null;
  r.state = 'outside'; r.insideId = null; r.path = []; r.running = false;
  p.stats.turned++;
  const zb = newZombie(ctx, p.id, r.x, r.z, r.appearance, r.id);
  r.memories.push({ tick: ctx.state.tick, text: `Turned into a zombie (${p.name})`, importance: 1 });
  if (inside) {
    // It happens indoors: the zombie stays in there with whoever is still inside.
    zb.insideId = inside.id; zb.insideSince = ctx.state.tick;
    zb.biteReadyTick = ctx.state.tick + (ctx.state.survivor && ((ctx.state.survivor.playerId === r.id && ctx.state.survivor.told) || ctx.state.survivor.watching?.includes(r.id)) ? 40 : 1); // it goes for whoever is closest straight away (unless they were warned)
    noteDanger(ctx.state, inside.door.x + 0.5, inside.door.z + 0.5);
    const cx = inside.x + inside.w / 2, cz = inside.z + inside.d / 2;
    ctx.log('outbreak', `${name(r)} turned into a zombie inside ${inside.name}!${others ? ` ${others} ${others === 1 ? 'other person is' : 'others are'} in there.` : ''}`, [r.id], cx, cz);
  } else ctx.log('outbreak', `${name(r)} turned into a zombie!`, [r.id]);
  onLost(ctx, r, 'turned', p.name, p.stats.turned === 1);
  grieve(ctx, r, 'turned into a zombie');
  if (inside && inside.occupants.length) {
    panicBuilding(ctx, inside, `Saw ${r.firstName} turn into a zombie at ${inside.name}`);
    // Getting out takes a moment: waking up, finding the kids, getting to the door.
    for (const oid of inside.occupants) {
      const o = ctx.state.residents[oid];
      o.nextDecisionTick = ctx.state.tick + ctx.rng.int(6, 30) + (o.action === 'sleep' ? 20 : 0) + (o.ageGroup === 'child' ? 10 : 0);
    }
  }
}

/**
 * A zombie loose inside a building: it goes after whoever is in there. People
 * scream, run for the door, or the bravest fight it. Once there's nobody left
 * to go after it stumbles out into the street.
 */
function stepZombieInside(ctx: OutbreakCtx, zb: Zombie, b: Building) {
  const st = ctx.state, t = st.tick;
  const cx = b.x + b.w / 2, cz = b.z + b.d / 2;
  const was = zb.fromResident !== null ? st.residents[zb.fromResident] : null;
  const who = was ? `the zombie that was ${was.firstName}` : 'the zombie';
  const Who = who[0].toUpperCase() + who.slice(1);
  const prey = b.occupants.map((id) => st.residents[id]).filter((o) => o && isAlive(o) && !hiddenFromZombies(st, o));
  if (prey.length) zb.insideSince = t;
  else if (t - (zb.insideSince ?? t) > TICKS_PER_HOUR / 3) {
    zb.insideId = null; zb.insideSince = undefined;
    zb.x = zb.prevX = b.door.x + 0.5; zb.z = zb.prevZ = b.door.z + 0.5;
    zb.path = []; zb.pathIndex = 0; zb.nextThink = t;
    ctx.log('outbreak', `${Who} stumbles out of ${b.name} into the street`, [], cx, cz);
    return;
  }
  if (!prey.length || t < zb.biteReadyTick) return;
  zb.biteReadyTick = t + 10 + ctx.rng.int(0, 12);
  const T = st.pathogens[zb.pathogen].traits;
  for (const o of prey) { o.needs.fear = 100; o.lastScareTick = t; }
  // Someone brave tries to stop it.
  const fighter = prey.filter((o) => o.ageGroup === 'adult' && o.condition !== 'sick' && (isTrained(o) || s01(o, 'valor') > 0.55))
    .sort((a, c) => (isTrained(c) ? 1 : 0) + s01(c, 'valor') - ((isTrained(a) ? 1 : 0) + s01(a, 'valor')) || a.id - c.id)[0];
  if (fighter && ctx.rng.chance(0.4)) {
    ctx.log('outbreak', `${name(fighter)} fights ${who} inside ${b.name}`, [fighter.id], cx, cz);
    resolveFight(ctx, fighter, zb);
    return;
  }
  const victim = ctx.rng.pick(prey);
  if (susceptible(victim, zb.pathogen) && ctx.rng.chance(0.3 + T.aggression * 0.4)) {
    infect(ctx, victim, zb.pathogen, `Bitten by ${who} inside ${b.name}`, { zombie: zb });
    ctx.log('outbreak', `${Who} bites ${victim.firstName} ${victim.lastName} inside ${b.name}!`, [victim.id], cx, cz);
  } else if (ctx.rng.chance(0.5)) {
    ctx.log('outbreak', `${Who} lunges at ${victim.firstName} inside ${b.name}. ${victim.firstName} gets away.`, [victim.id], cx, cz);
  }
}

export function recover(ctx: OutbreakCtx, r: Resident, p: Pathogen | null, silent = false) {
  r.condition = 'recovered';
  if (p && !r.immune.includes(p.id)) r.immune.push(p.id);
  r.infection = null;
  r.needs.health = Math.max(r.needs.health, 35);
  if (p) { p.stats.recovered++; ctx.state.story.totals.recoveries++; }
  if (!silent && p) {
    r.memories.push({ tick: ctx.state.tick, text: `Recovered from ${p.name}`, importance: 0.7 });
    growStat(ctx, r, 'nerve', 3, `survived ${p.name}`);
    if (p.stats.recovered <= 12) ctx.log('outbreak', `${name(r)} recovered from ${p.name}`, [r.id]);
  }
}

function inHospital(ctx: OutbreakCtx, r: Resident): Building | null {
  if (r.state !== 'inside' || r.insideId === null) return null;
  const b = ctx.state.world.buildings[r.insideId];
  return b.kind === 'hospital' ? b : null;
}

// ------------------------------------------------------------------ per-tick systems

/** Who can see a zombie right now, and how scared that makes them. */
export function perceive(ctx: OutbreakCtx, buckets: Buckets) {
  ctx.threats.clear();
  const { residents } = ctx.state;
  const see = SEE_RADIUS * conditions(ctx.state).sight; // fog, storms and blackouts hide zombies
  const note = ctx.state.tick % 30 === 0;
  for (const zb of ctx.state.zombies) {
    if (zb.insideId != null) continue; // indoors: only the people in there know (stepZombieInside)
    const seenBy = buckets.near(residents, zb.x, zb.z, see * 1.2);
    for (const r of seenBy) {
      const d = Math.hypot(r.x - zb.x, r.z - zb.z);
      if (d > see * (0.8 + s01(r, 'wits') * 0.4)) continue;
      const cur = ctx.threats.get(r.id);
      if (!cur || d < cur.d) ctx.threats.set(r.id, { x: zb.x, z: zb.z, d, zombieId: zb.id });
    }
    // Word gets around: the whole town learns where zombies were seen.
    if (note && seenBy.length) noteDanger(ctx.state, zb.x, zb.z);
  }
  // Panic spreads: people who see someone running and screaming get scared too.
  for (const [id, th] of ctx.threats) {
    if (th.d > 4.5) continue;
    const r = residents[id];
    for (const o of buckets.near(residents, r.x, r.z, 4)) {
      if (ctx.threats.has(o.id) || o.needs.fear >= 55) continue;
      o.needs.fear = Math.min(55, o.needs.fear + 1.5);
      if (o.needs.fear >= 30 && ctx.state.tick - o.lastScareTick > TICKS_PER_HOUR) {
        o.lastScareTick = ctx.state.tick;
        o.nextDecisionTick = Math.min(o.nextDecisionTick, ctx.state.tick + 5);
        o.memories.push({ tick: ctx.state.tick, text: `Saw ${r.firstName} running and screaming`, importance: 0.7 });
        if (o.memories.length > 30) o.memories.splice(0, o.memories.length - 30);
      }
    }
  }
  for (const r of residents) {
    if (!isAlive(r)) continue;
    const th = ctx.threats.get(r.id);
    if (th) {
      r.needs.fear = Math.min(100, r.needs.fear + (SEE_RADIUS - th.d) * 0.9 * (1.2 - r.traits.bravery * 0.6));
      if (ctx.state.tick - r.lastScareTick > TICKS_PER_HOUR) {
        r.memories.push({ tick: ctx.state.tick, text: `Saw a zombie at ${formatClock(ctx.state.tick).split('· ')[1]}`, importance: 0.9 });
        if (r.memories.length > 30) r.memories.splice(0, r.memories.length - 30);
      }
      r.lastScareTick = ctx.state.tick;
    } else {
      r.needs.fear = Math.max(0, r.needs.fear - 7 * PER_HOUR);
    }
  }
}

export function stepDisease(ctx: OutbreakCtx, buckets: Buckets) {
  const { residents, pathogens, world } = ctx.state;
  const t = ctx.state.tick;
  for (const r of residents) {
    const inf = r.infection;
    if (!inf) continue;
    const p = pathogens[inf.pathogen];
    const T = p.traits;
    if (inf.stage === 'incubating' && t >= inf.stageEnds) {
      inf.stage = 'sick';
      inf.since = t;
      inf.stageEnds = t + Math.max(1, Math.round(T.illnessHours * TICKS_PER_HOUR * (0.75 + ctx.rng.next() * 0.5)));
      r.condition = 'sick';
      r.nextDecisionTick = t;
      r.memories.push({ tick: t, text: `Fell ill (${T.visibility > 0.6 ? p.name : 'feeling unwell'})`, importance: 0.7 });
      if (p.stats.infected <= 15) ctx.log('outbreak', `${name(r)} is showing symptoms of ${p.name}`, [r.id]);
      continue;
    }
    if (inf.stage !== 'sick') continue;
    const hosp = inHospital(ctx, r);
    const care = hosp && hosp.resources.medicine > 0 ? 0.5 : 1;
    // Severity 1 takes a healthy person to ~10 health over the illness; 0 health is fatal.
    r.needs.health = Math.max(0, r.needs.health - (T.severity * 90 / Math.max(0.25, T.illnessHours)) * care * PER_HOUR);
    r.needs.energy = Math.max(0, r.needs.energy - T.severity * 8 * PER_HOUR);
    if (r.needs.health <= 0 || t >= inf.stageEnds) {
      if (hosp && hosp.resources.medicine > 0) hosp.resources.medicine -= 1;
      const bad = r.needs.health <= 0 || ctx.rng.chance(T.lethality * care);
      if (bad) { if (T.zombify) turn(ctx, r, p); else die(ctx, r, p); }
      else recover(ctx, r, p);
    }
  }

  // Transmission between people (bite-only strains spread through zombies instead).
  for (const r of residents) {
    const inf = r.infection;
    if (!inf) continue;
    const p = pathogens[inf.pathogen];
    const T = p.traits;
    if (T.spread === 'bite') continue;
    const contagious = inf.stage === 'sick' || t - inf.since > (inf.stageEnds - inf.since) * 0.4;
    if (!contagious) continue;
    const strength = T.infectiousness * (inf.stage === 'sick' ? 1 : 0.5) * (T.spread === 'airborne' ? 1.3 : 1);
    if (r.state === 'inside' && r.insideId !== null) {
      const b = world.buildings[r.insideId];
      const crowd = Math.max(1, b.occupants.length / 12);
      for (const oid of b.occupants) {
        if (oid === r.id) continue;
        const o = residents[oid];
        if (inf.stage === 'sick' && T.visibility > 0.3 && isAlive(o)) o.needs.fear = Math.min(100, o.needs.fear + T.visibility * 0.02);
        if (susceptible(o, p.id) && ctx.rng.chance((strength * 0.0002) / crowd)) infect(ctx, o, p.id, '', { resident: r });
      }
    } else if (r.state !== 'inside') {
      const radius = T.spread === 'airborne' ? 2.6 : 1.2;
      for (const o of buckets.near(residents, r.x, r.z, radius)) {
        if (o.id === r.id) continue;
        if (inf.stage === 'sick' && T.visibility > 0.3) o.needs.fear = Math.min(100, o.needs.fear + T.visibility * 0.15);
        if (susceptible(o, p.id) && ctx.rng.chance(strength * 0.006)) infect(ctx, o, p.id, '', { resident: r });
      }
    }
  }
}

/** Move an entity straight toward a point, sliding along blocked tiles. Returns distance moved. */
export function steer(nav: NavGrid, e: { x: number; z: number; heading: number; stride: number }, tx: number, tz: number, speed: number): number {
  const dx = tx - e.x, dz = tz - e.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const s = Math.min(speed, d);
  const nx = e.x + (dx / d) * s, nz = e.z + (dz / d) * s;
  e.heading = Math.atan2(dx, dz);
  if (nav.walkable(Math.floor(nx), Math.floor(nz))) { e.x = nx; e.z = nz; }
  else if (nav.walkable(Math.floor(nx), Math.floor(e.z))) e.x = nx;
  else if (nav.walkable(Math.floor(e.x), Math.floor(nz))) e.z = nz;
  else return 0;
  e.stride += s;
  return s;
}

function followPath(zb: Zombie, speed: number) {
  let budget = speed;
  while (budget > 0 && zb.pathIndex < zb.path.length) {
    const wp = zb.path[zb.pathIndex];
    const tx = wp.x + 0.5, tz = wp.z + 0.5;
    const dx = tx - zb.x, dz = tz - zb.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-6) zb.heading = Math.atan2(dx, dz);
    if (d <= budget) { zb.x = tx; zb.z = tz; budget -= d; zb.stride += d; zb.pathIndex++; }
    else { zb.x += (dx / d) * budget; zb.z += (dz / d) * budget; zb.stride += budget; budget = 0; }
  }
}

function setPath(ctx: OutbreakCtx, zb: Zombie, gx: number, gz: number, maxExpand = 1500) {
  const p = findPath(ctx.nav, Math.floor(zb.x), Math.floor(zb.z), gx, gz, maxExpand);
  zb.path = p ?? []; zb.pathIndex = p ? 1 : 0;
}

export function stepZombies(ctx: OutbreakCtx, buckets: Buckets) {
  const { residents, world, pathogens } = ctx.state;
  const t = ctx.state.tick;
  const sight = conditions(ctx.state).sight;
  for (const zb of [...ctx.state.zombies]) {
    if (!ctx.state.zombies.includes(zb)) continue; // stopped earlier this tick
    if (zb.td) continue; // tower-defence zombies are moved by stepTd
    if (zb.insideId !== undefined && zb.insideId !== null) { zb.prevX = zb.x; zb.prevZ = zb.z; stepZombieInside(ctx, zb, world.buildings[zb.insideId]); continue; }
    zb.prevX = zb.x; zb.prevZ = zb.z;
    const T = pathogens[zb.pathogen].traits;
    const speed = WALK_SPEED * T.zombieSpeed * (zb.slowUntil !== undefined && zb.slowUntil > t ? 0.35 : 1);
    let target = zb.targetId !== null ? residents[zb.targetId] : null;
    if (target && (!isAlive(target) || target.state === 'inside' || hiddenFromZombies(ctx.state, target))) { target = null; zb.targetId = null; }

    if (t >= zb.nextThink) {
      zb.nextThink = t + 12 + ctx.rng.int(0, 8);
      const sense = T.zombieSense * (0.6 + 0.4 * sight);
      const prey = buckets.near(residents, zb.x, zb.z, sense);
      let best: Resident | null = null, bd = Infinity;
      for (const r of prey) { if (hiddenFromZombies(ctx.state, r)) continue; const d = Math.hypot(r.x - zb.x, r.z - zb.z); if (d < bd) { bd = d; best = r; } }
      if (best) {
        zb.targetId = best.id; zb.siegeId = null; target = best;
        if (bd > 2) setPath(ctx, zb, Math.floor(best.x), Math.floor(best.z), 900);
      } else {
        zb.targetId = null; target = null;
        // Drawn to occupied buildings nearby (noise, light, smell).
        // Easy pickings first: boarded-up doors look less inviting than open ones.
        let siege: Building | null = null, sd = Infinity;
        for (const b of world.buildings) {
          if (!b.occupants.length) continue;
          if (zb.ignore && zb.ignore.building === b.id && zb.ignore.until > t) continue;
          const d = Math.hypot(b.door.x + 0.5 - zb.x, b.door.z + 0.5 - zb.z);
          const score = d + ((b.barricade ?? 0) / 100) * sense * 0.6;
          if (d < sense * 1.3 && score < sd) { sd = score; siege = b; }
        }
        if (siege && zb.siegeId !== siege.id) { zb.siegeId = siege.id; zb.siegeUntil = null; zb.goal = null; setPath(ctx, zb, siege.door.x, siege.door.z); }
        else if (!siege && zb.goal) {
          // Wave zombies march on the town centre until they find someone.
          if (Math.hypot(zb.goal.x - zb.x, zb.goal.z - zb.z) < 4) zb.goal = null;
          else if (zb.pathIndex >= zb.path.length) { setPath(ctx, zb, zb.goal.x, zb.goal.z, 8000); if (!zb.path.length) zb.goal = null; }
        } else if (!siege && (zb.pathIndex >= zb.path.length || zb.siegeId !== null)) {
          zb.siegeId = null;
          for (let i = 0; i < 6; i++) {
            const gx = Math.floor(zb.x) + ctx.rng.int(-14, 14), gz = Math.floor(zb.z) + ctx.rng.int(-14, 14);
            if (ctx.nav.walkable(gx, gz)) { setPath(ctx, zb, gx, gz, 1500); break; }
          }
        }
      }
    }

    if (target) {
      const d = Math.hypot(target.x - zb.x, target.z - zb.z);
      if (d < 2.2 || zb.pathIndex >= zb.path.length) steer(ctx.nav, zb, target.x, target.z, speed);
      else followPath(zb, speed);
      if (d < 0.65 && t >= zb.biteReadyTick) {
        zb.biteReadyTick = t + 40;
        target.needs.fear = 100; target.nextDecisionTick = t; target.lastScareTick = t;
        if (ctx.rng.chance(0.1 + T.aggression * 0.4)) {
          const where = nearestBuildingName(ctx, target.x, target.z);
          infect(ctx, target, zb.pathogen, `Bitten by a zombie near ${where}`, { zombie: zb });
        }
      }
    } else {
      followPath(zb, speed * (zb.siegeId !== null || zb.goal ? 1 : 0.6));
      if (zb.siegeId !== null) {
        const b = world.buildings[zb.siegeId];
        const atDoor = Math.hypot(b.door.x + 0.5 - zb.x, b.door.z + 0.5 - zb.z) < 0.9;
        const boards = b.barricade ?? 0;
        // Zombies claw at the boards; a boarded-up building is much harder to break into.
        if (atDoor && boards > 0) b.barricade = Math.max(0, boards - 4 * PER_HOUR);
        // Zombies get bored: after a while at a door that won't give, they shamble off to look elsewhere.
        if (atDoor && zb.siegeUntil == null) zb.siegeUntil = t + Math.round(TICKS_PER_HOUR * (0.25 + ctx.rng.next() * 0.5) * (1 - boards / 100 * 0.6) * (0.7 + T.aggression * 0.6));
        if (atDoor && zb.siegeUntil != null && t >= zb.siegeUntil) {
          zb.ignore = { building: b.id, until: t + TICKS_PER_HOUR * 6 };
          zb.siegeId = null; zb.siegeUntil = null;
          if (b.occupants.length) ctx.log('outbreak', `The zombie at the door of ${b.name} gives up and shambles away${boards >= 40 ? '. The boards held.' : ''}`, [], b.x + b.w / 2, b.z + b.d / 2);
          for (let i = 0; i < 8; i++) {
            const gx = Math.floor(zb.x) + ctx.rng.int(-22, 22), gz = Math.floor(zb.z) + ctx.rng.int(-22, 22);
            if (ctx.nav.walkable(gx, gz)) { setPath(ctx, zb, gx, gz, 3000); if (zb.path.length) break; }
          }
          zb.nextThink = t + 150; // wander a good while before being drawn to another door
          continue;
        }
        if (atDoor && b.occupants.length && ctx.rng.chance((0.00012 + T.aggression * 0.0004) * (STURDINESS[b.kind] ?? 0.8) * (1 - boards / 100 * 0.85))) {
          // The bravest adult inside tries to hold the door.
          const defender = b.occupants.map((id) => residents[id])
            .filter((o) => isAlive(o) && o.ageGroup === 'adult' && o.condition !== 'sick' && (isTrained(o) || s01(o, 'valor') > 0.5))
            .sort((a, c) => (isTrained(c) ? 1 : 0) + s01(c, 'valor') - ((isTrained(a) ? 1 : 0) + s01(a, 'valor')) || a.id - c.id)[0];
          if (defender) {
            ctx.log('outbreak', `${name(defender)} holds the door at ${b.name} against a zombie`, [defender.id]);
            defender.feats.held++;
            growStat(ctx, defender, 'valor', 3, `held the door at ${b.name}`);
            resolveFight(ctx, defender, zb);
            if (!ctx.state.zombies.includes(zb)) continue;
          }
          const victims = b.occupants.map((id) => residents[id]).filter((o) => susceptible(o, zb.pathogen));
          ctx.log('outbreak', `Zombies broke into ${b.name}!`, b.occupants.slice(0, 3));
          const br = ctx.state.breaches[b.id];
          ctx.state.breaches[b.id] = { tick: ctx.state.tick, count: (br?.count ?? 0) + 1 };
          ctx.state.story.totals.breakins++;
          b.barricade = Math.max(0, boards - 50);
          if (victims.length) infect(ctx, ctx.rng.pick(victims), zb.pathogen, `Bitten when zombies broke into ${b.name}`, { zombie: zb });
          panicBuilding(ctx, b, `Zombies broke into ${b.name}`);
          zb.siegeId = null;
        }
      }
    }
  }
}

const STURDINESS: Partial<Record<Building['kind'], number>> = {
  house: 1, apartment: 0.6, police: 0.2, firestation: 0.25, warehouse: 0.45, hospital: 0.7, school: 0.6, supermarket: 0.7, office: 0.5,
};
/** Survivor mode: the player is hiding and zombies pass them by. */
export function hiddenFromZombies(st: SimState, r: Resident): boolean {
  const sv = st.survivor;
  return !!sv && sv.playerId === r.id && sv.hiddenUntil > st.tick;
}

/** Odds of putting a zombie down in a straight fight (what resolveFight rolls). */
export function fightChance(r: Resident): number {
  return 0.12 + s01(r, 'valor') * 0.25 + s01(r, 'physical') * 0.3 + (isTrained(r) ? 0.25 : 0);
}

export const isTrained = (r: Resident) => r.occupation === 'Police Officer' || r.occupation === 'Firefighter' || !!r.armed;

function nearestBuildingName(ctx: OutbreakCtx, x: number, z: number): string {
  let best = '', bd = Infinity;
  for (const b of ctx.state.world.buildings) {
    const d = Math.hypot(b.door.x + 0.5 - x, b.door.z + 0.5 - z);
    if (d < bd) { bd = d; best = b.name; }
  }
  return best;
}

/** Brave residents can stop a zombie (resolved here so both sides stay consistent). */
export function resolveFight(ctx: OutbreakCtx, r: Resident, zb: Zombie) {
  const trained = isTrained(r);
  const win = fightChance(r); void trained;
  if (ctx.rng.chance(win)) {
    removeZombie(ctx, zb);
    const victim = zb.fromResident !== null ? ctx.state.residents[zb.fromResident] : null;
    if (victim) { victim.condition = 'dead'; victim.x = victim.prevX = zb.x; victim.z = victim.prevZ = zb.z; victim.state = 'outside'; }
    r.memories.push({ tick: ctx.state.tick, text: `Stopped a zombie${victim ? ` that used to be ${victim.firstName}` : ''}`, importance: 1 });
    ctx.log('outbreak', `${name(r)} stopped a zombie${victim ? ` (formerly ${victim.firstName} ${victim.lastName})` : ''}`, [r.id]);
    onStopped(ctx, r);
    growStat(ctx, r, 'valor', 5, 'stopped a zombie');
    growStat(ctx, r, 'nerve', 3, 'stared one down and won');
    r.fightTarget = null;
    r.nextDecisionTick = ctx.state.tick;
  } else if (ctx.rng.chance(0.12 + ctx.state.pathogens[zb.pathogen].traits.aggression * 0.2)) {
    infect(ctx, r, zb.pathogen, 'Bitten while fighting a zombie', { zombie: zb });
  }
}

/** A zombie is put down (towers, traps, airstrikes): the body of whoever it was stays behind. */
export function killZombie(ctx: OutbreakCtx, zb: Zombie) {
  removeZombie(ctx, zb);
  const victim = zb.fromResident !== null ? ctx.state.residents[zb.fromResident] : null;
  if (victim) { victim.condition = 'dead'; victim.x = victim.prevX = zb.x; victim.z = victim.prevZ = zb.z; victim.state = 'outside'; }
}

/** Spawn one zombie with a random look at a tile (wave arrivals). */
export function spawnZombieAt(ctx: OutbreakCtx, pid: number, x: number, z: number): Zombie {
  const ap: Appearance = {
    skin: ctx.rng.pick(SKIN), hair: ctx.rng.pick(HAIR), shirt: ctx.rng.pick(SHIRTS), pants: ctx.rng.pick(PANTS),
    shoes: 0x222222, hairStyle: ctx.rng.int(0, 3), height: ctx.rng.range(0.92, 1.05),
  };
  return newZombie(ctx, pid, x + 0.5 + ctx.rng.range(-0.3, 0.3), z + 0.5 + ctx.rng.range(-0.3, 0.3), ap, null);
}

function removeZombie(ctx: OutbreakCtx, zb: Zombie) {
  const i = ctx.state.zombies.indexOf(zb);
  if (i >= 0) ctx.state.zombies.splice(i, 1);
}

export function stepMutation(ctx: OutbreakCtx) {
  const t = ctx.state.tick;
  if (t === 0 || t % (TICKS_PER_HOUR * 6) !== 0) return;
  for (const p of ctx.state.pathogens) {
    const carriers = ctx.state.residents.some((r) => r.infection?.pathogen === p.id) || ctx.state.zombies.some((z) => z.pathogen === p.id);
    if (!carriers || !ctx.rng.chance(p.traits.mutation)) continue;
    const keys = (Object.keys(TRAIT_RANGES) as (keyof typeof TRAIT_RANGES)[]).filter((k) => k !== 'mutation' && (p.traits.zombify || !k.startsWith('zombie')) && (p.traits.zombify || k !== 'aggression'));
    const k = ctx.rng.pick(keys);
    const range = TRAIT_RANGES[k];
    const up = ctx.rng.chance(0.55);
    const delta = (range.max - range.min) * ctx.rng.range(0.05, 0.15) * (up ? 1 : -1);
    const before = p.traits[k];
    p.traits = clampTraits({ ...p.traits, [k]: before + delta });
    if (p.traits[k] === before) continue;
    p.stats.mutations++;
    ctx.log('mutation', `${p.name} mutated: ${range.label.toLowerCase()} ${up ? '↑' : '↓'}`, []);
  }
}

export function sampleHistory(state: SimState) {
  if (state.tick % 150 !== 0) return;
  if (!state.pathogens.length && !state.history.length) return;
  const h = { tick: state.tick, healthy: 0, infected: 0, sick: 0, zombies: state.zombies.length, dead: 0, recovered: 0 };
  for (const r of state.residents) {
    if (r.condition === 'healthy') h.healthy++;
    else if (r.condition === 'incubating') h.infected++;
    else if (r.condition === 'sick') h.sick++;
    else if (r.condition === 'dead') h.dead++;
    else if (r.condition === 'recovered') h.recovered++;
  }
  state.history.push(h);
  if (state.history.length > 1500) state.history.splice(0, state.history.length - 1500);
}

// ------------------------------------------------------------------ god-mode commands

export type OutbreakCommand =
  | { type: 'addPathogen'; preset: PresetId; name?: string; traits?: Partial<PathogenTraits> }
  | { type: 'updatePathogen'; id: number; traits?: Partial<PathogenTraits>; name?: string }
  | { type: 'infect'; pathogen: number; ids?: number[]; random?: number }
  | { type: 'spawnZombies'; pathogen: number; count: number; x?: number; z?: number }
  | { type: 'cure'; pathogen: number };

const PALETTE_EXTRA = [0x3fb7c9, 0xff8c42, 0xd65db1, 0x00a6a6, 0xc3e88d];

export function applyOutbreakCommand(ctx: OutbreakCtx, cmd: OutbreakCommand) {
  const st = ctx.state;
  switch (cmd.type) {
    case 'addPathogen': {
      const pre = PRESETS[cmd.preset];
      const sameName = st.pathogens.filter((p) => p.preset === cmd.preset).length;
      const color = sameName ? PALETTE_EXTRA[(st.pathogens.length) % PALETTE_EXTRA.length] : pre.color;
      const p: Pathogen = {
        id: st.pathogens.length, name: cmd.name ?? (sameName ? `${pre.name} ${sameName + 1}` : pre.name), preset: cmd.preset, color,
        traits: clampTraits({ ...pre.traits, ...cmd.traits }), createdTick: st.tick,
        stats: { infected: 0, deaths: 0, turned: 0, recovered: 0, mutations: 0 }, patientZero: null,
      };
      st.pathogens.push(p);
      ctx.log('god', `A new disease appeared: ${p.name}`, []);
      break;
    }
    case 'updatePathogen': {
      const p = st.pathogens[cmd.id];
      if (!p) return;
      if (cmd.traits) p.traits = clampTraits({ ...p.traits, ...cmd.traits });
      if (cmd.name) p.name = cmd.name.slice(0, 40);
      break;
    }
    case 'infect': {
      const p = st.pathogens[cmd.pathogen];
      if (!p) return;
      let targets = (cmd.ids ?? []).map((id) => st.residents[id]).filter(Boolean);
      if (cmd.random) {
        const pool = st.residents.filter((r) => susceptible(r, p.id));
        ctx.rng.shuffle(pool);
        targets = targets.concat(pool.slice(0, cmd.random));
      }
      let n = 0;
      for (const r of targets) if (infect(ctx, r, p.id, '')) { n++; r.memories.push({ tick: st.tick, text: `Caught ${p.name} (patient zero)`, importance: 0.9 }); }
      if (n) ctx.log('god', `${n} ${n === 1 ? 'person' : 'people'} infected with ${p.name}${n === 1 ? ` (${name(targets[0])})` : ''}`, targets.slice(0, 3).map((r) => r.id));
      break;
    }
    case 'spawnZombies': {
      const p = st.pathogens[cmd.pathogen];
      if (!p) return;
      let made = 0;
      for (let i = 0; i < cmd.count; i++) {
        const spot = cmd.x !== undefined && cmd.z !== undefined ? nearWalkable(ctx, cmd.x, cmd.z) : edgeSpot(ctx);
        if (!spot) continue;
        const ap: Appearance = {
          skin: ctx.rng.pick(SKIN), hair: ctx.rng.pick(HAIR), shirt: ctx.rng.pick(SHIRTS), pants: ctx.rng.pick(PANTS),
          shoes: 0x222222, hairStyle: ctx.rng.int(0, 3), height: ctx.rng.range(0.92, 1.05),
        };
        newZombie(ctx, p.id, spot.x + 0.5 + ctx.rng.range(-0.2, 0.2), spot.z + 0.5 + ctx.rng.range(-0.2, 0.2), ap, null);
        made++;
      }
      if (made) ctx.log('god', `${made} zombie${made > 1 ? 's' : ''} (${p.name}) appeared${cmd.x === undefined ? ' at the edge of town' : ''}`, []);
      break;
    }
    case 'cure': {
      const p = st.pathogens[cmd.pathogen];
      if (!p) return;
      let cured = 0, restored = 0;
      for (const r of st.residents) if (r.infection?.pathogen === p.id) { recover(ctx, r, p, true); cured++; }
      for (const zb of [...st.zombies]) {
        if (zb.pathogen !== p.id) continue;
        removeZombie(ctx, zb);
        if (zb.fromResident !== null) {
          const r = st.residents[zb.fromResident];
          r.x = r.prevX = zb.x; r.z = r.prevZ = zb.z;
          r.state = 'outside'; r.needs.health = 30; r.needs.fear = 80; r.nextDecisionTick = st.tick;
          recover(ctx, r, p, true);
          r.memories.push({ tick: st.tick, text: `Woke up human again after the ${p.name} cure`, importance: 1 });
          restored++;
        }
      }
      ctx.log('god', `A cure for ${p.name} was released: ${cured} cured, ${restored} zombies turned back into people`, []);
      break;
    }
  }
}

function nearWalkable(ctx: OutbreakCtx, x: number, z: number): { x: number; z: number } | null {
  for (let r = 0; r < 4; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (ctx.nav.walkable(x + dx, z + dz)) return { x: x + dx, z: z + dz };
  }
  return null;
}

function edgeSpot(ctx: OutbreakCtx): { x: number; z: number } | null {
  const { town, width, height } = ctx.state.world;
  for (let i = 0; i < 60; i++) {
    const side = ctx.rng.int(0, 3);
    const pad = ctx.rng.int(2, 6);
    let x: number, z: number;
    if (side === 0) { x = town.x0 - pad; z = ctx.rng.int(town.z0, town.z1); }
    else if (side === 1) { x = town.x1 + pad; z = ctx.rng.int(town.z0, town.z1); }
    else if (side === 2) { z = town.z0 - pad; x = ctx.rng.int(town.x0, town.x1); }
    else { z = town.z1 + pad; x = ctx.rng.int(town.x0, town.x1); }
    if (x < 0 || z < 0 || x >= width || z >= height) continue;
    if (ctx.nav.walkable(x, z)) return { x, z };
  }
  return null;
}
