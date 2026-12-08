import { hourOfDay, inHours } from '../core/clock';
import { baseFood } from '../world/generate';
import { TICKS_PER_HOUR, WALK_SPEED } from '../core/constants';
import { Tile } from '../core/types';
import type { ActionId, Building, DecisionFactor, Resident, ScoredAction } from '../core/types';
import { findPath } from '../nav/astar';
import type { OutbreakCtx } from '../outbreak/outbreak';
import { resolveFight, steer } from '../outbreak/outbreak';
import { conditions } from '../events/weather';
import { isBurning } from '../events/fires';
import { dangerAt } from './knowledge';
import { isAlive } from '../outbreak/outbreak';
import { growStat, s01 } from './stats';
import type { Knock, KnockVoice } from '../core/types';

export type BrainCtx = OutbreakCtx;

const PER_HOUR = 1 / TICKS_PER_HOUR;
const clamp = (v: number, a = 0, b = 100) => (v < a ? a : v > b ? b : v);

const ACTION_LABEL: Record<ActionId, string> = {
  sleep: 'Sleep', work: 'Work shift', school: 'Go to school', eat: 'Eat a meal', leisure: 'Relax in the park', stayHome: 'Stay home', shop: 'Buy groceries',
  flee: 'Run for safety', shelter: 'Shelter indoors', seekCare: 'Go to the hospital', fight: 'Fight the zombie',
  barricade: 'Board up the doors and windows', fetchKids: 'Fetch the kids',
};
const OUTDOOR_ACTIONS: ActionId[] = ['work', 'school', 'leisure', 'shop', 'eat'];
export const describeAction = (a: ActionId) => ACTION_LABEL[a];

function dist(r: Resident, b: Building) { return Math.hypot(b.door.x + 0.5 - r.x, b.door.z + 0.5 - r.z); }

function nearestOpen(ctx: BrainCtx, r: Resident, kinds: Building['kind'][], h: number): Building | null {
  let best: Building | null = null, bd = Infinity;
  for (const b of ctx.state.world.buildings) {
    if (!kinds.includes(b.kind) || !b.accessible || !inHours(h, b.hours)) continue;
    const d = dist(r, b);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

/** Most a building can be boarded up: planks need supplies, otherwise it's furniture against the door. */
export const barricadeCap = (b: Building) => (b.resources.supplies > 0 ? 100 : 45);

/** This resident's children who are alive and stuck in a building other than home (school, a shop…). */
function kidsAway(ctx: BrainCtx, r: Resident): Resident[] {
  const out: Resident[] = [];
  for (const rel of r.relationships) {
    if (rel.kind !== 'child') continue;
    const k = ctx.state.residents[rel.id];
    if (isAlive(k) && k.ageGroup === 'child' && k.state === 'inside' && k.insideId !== null && k.insideId !== k.homeId) out.push(k);
  }
  return out;
}

/** Is h within the resident's personal sleep window? */
function sleepWindow(r: Resident, h: number): boolean {
  if (r.shift && r.shift[0] > r.shift[1]) {
    const start = (r.shift[1] + 1) % 24; // night-shift workers sleep after their shift
    return inHours(h, [start, (start + 8) % 24]);
  }
  const bed = r.ageGroup === 'child' ? 20.5 : r.ageGroup === 'elder' ? 21.5 : 22.5 + (r.traits.curiosity - 0.5);
  const wake = r.ageGroup === 'child' ? 6.5 : r.ageGroup === 'elder' ? 6 : 6.5 + (0.5 - r.traits.diligence) * 1.5;
  return inHours(h, [bed % 24, wake]);
}

/**
 * Utility AI: score every candidate action from the resident's actual state.
 * The returned factors are exactly what produced each score, so the inspector's
 * "why" panel is a faithful readout rather than a story.
 */
export function scoreActions(ctx: BrainCtx, r: Resident): ScoredAction[] {
  const { world } = ctx.state;
  const h = hourOfDay(ctx.state.tick);
  const home = world.buildings[r.homeId];
  const out: ScoredAction[] = [];
  const push = (action: ActionId, target: number | null, factors: DecisionFactor[]) => {
    if (r.action === action) factors.push({ label: 'Already doing this', value: 0.15 });
    out.push({ action, target, factors, score: factors.reduce((s, f) => s + f.value, 0) });
  };

  // Sleep
  {
    const f: DecisionFactor[] = [{ label: 'Tiredness', value: ((100 - r.needs.energy) / 100) * 1.1 }];
    if (sleepWindow(r, h)) f.push({ label: 'Bedtime', value: 0.95 });
    push('sleep', home.id, f);
  }
  // Work / school
  if (r.workId !== null && r.shift) {
    const wb = world.buildings[r.workId];
    const isStudent = r.occupation === 'Student';
    const f: DecisionFactor[] = [];
    if (inHours(h, r.shift)) {
      f.push({ label: isStudent ? 'School hours' : 'Shift hours', value: 1.0 });
      f.push({ label: 'Diligence', value: r.traits.diligence * 0.4 });
      if (r.needs.energy < 15) f.push({ label: 'Exhausted', value: -0.6 });
      if (r.needs.hunger > 80) f.push({ label: 'Starving', value: -0.4 });
    } else f.push({ label: isStudent ? 'No school now' : 'Off shift', value: -1 });
    if (!wb.accessible) f.push({ label: 'Workplace closed', value: -2 });
    push(isStudent ? 'school' : 'work', wb.id, f);
  }
  // Eat
  {
    const f: DecisionFactor[] = [{ label: 'Hunger', value: (r.needs.hunger / 100) * 1.4 }];
    const meal = inHours(h, [7, 8.5]) || inHours(h, [12, 13.5]) || inHours(h, [18, 19.5]);
    if (meal) f.push({ label: 'Mealtime', value: 0.25 });
    let target: Building | null = null;
    const atWork = r.insideId !== null && r.insideId === r.workId;
    if (atWork || home.resources.food <= 0) {
      target = nearestOpen(ctx, r, ['diner', 'cafe'], h);
      if (target) f.push({ label: `Nearest open: ${target.name}`, value: -dist(r, target) / 200 });
    }
    if (!target && home.resources.food > 0) { target = home; f.push({ label: 'Food at home', value: 0.1 }); }
    if (!target) f.push({ label: 'Nowhere to eat', value: -2 });
    if (r.needs.hunger < 20) f.push({ label: 'Not hungry', value: -0.5 });
    if (r.needs.hunger >= STARVING) f.push({ label: 'Starving', value: 0.8 });
    push('eat', target?.id ?? null, f);
  }
  // Shop for groceries
  {
    const f: DecisionFactor[] = [];
    const market = nearestOpen(ctx, r, ['supermarket'], h);
    const low = home.resources.food < 12;
    if (low) f.push({ label: 'Pantry nearly empty', value: 0.75 });
    else f.push({ label: 'Pantry stocked', value: -0.5 });
    if (r.ageGroup === 'child') f.push({ label: 'Too young', value: -2 });
    if (!market) f.push({ label: 'Supermarket closed', value: -2 });
    // During an outbreak someone still has to fetch food: braver people make the supply run.
    if (r.needs.hunger >= STARVING && home.resources.food <= 0 && r.ageGroup !== 'child') f.push({ label: 'Starving at home', value: 0.9 });
    if (r.needs.fear > 15 && home.resources.food < 5 && r.ageGroup !== 'child') f.push({ label: 'Family needs food', value: 0.6 + r.traits.bravery * 0.8 });
    push('shop', market?.id ?? null, f);
  }
  // Leisure
  {
    const f: DecisionFactor[] = [
      { label: 'Sociability', value: r.traits.sociability * 0.4 },
      { label: 'Loneliness', value: ((100 - r.needs.social) / 100) * 0.5 },
      { label: 'Curiosity', value: r.traits.curiosity * 0.15 },
    ];
    if (!inHours(h, [8, 20.5])) f.push({ label: 'Too dark out', value: -1 });
    if (r.needs.energy < 25) f.push({ label: 'Low energy', value: -0.4 });
    push('leisure', null, f);
  }
  // Stay home (baseline)
  {
    const f: DecisionFactor[] = [{ label: 'Comfort of home', value: 0.35 }];
    if (r.condition === 'sick') f.push({ label: 'Feeling sick', value: 0.45 });
    push('stayHome', home.id, f);
  }

  // ---- weather and fires
  const cond = conditions(ctx.state);
  for (const c of out) {
    if (c.target !== null && isBurning(ctx.state, c.target)) { c.factors.push({ label: 'Building on fire!', value: -5 }); c.score -= 5; }
    if (cond.outdoorPenalty > 0 && OUTDOOR_ACTIONS.includes(c.action)) {
      const v = -(c.action === 'leisure' ? cond.outdoorPenalty * 1.6 : cond.outdoorPenalty * 0.4);
      c.factors.push({ label: cond.weather === 'storm' ? 'Thunderstorm outside' : 'Raining', value: v }); c.score += v;
    }
  }

  // ---- tower-defence lockdown: everyone stays home
  const tdGame = ctx.state.td;
  if (tdGame && !tdGame.outcome) {
    for (const c of out) if (c.target !== r.homeId || c.action === 'leisure') { c.factors.push({ label: 'Lockdown: stay indoors', value: -6 }); c.score -= 6; }
  }

  // ---- defend mode: a fortified home is the safest place, and someone has to man the roof
  const game = ctx.state.game;
  if (game && !game.outcome && (ctx.state.zombies.length || game.wave > 0)) {
    const fort = game.structures.find((x) => x.kind === 'house' && x.building === r.homeId);
    if (fort) {
      for (const c of out) {
        if ((c.action === 'stayHome' || c.action === 'sleep' || c.action === 'shelter') && c.target === r.homeId) {
          const v = fort.level >= 2 ? 0.9 : 0.5;
          c.factors.push({ label: fort.level >= 2 ? 'Guarding the fortified home' : 'Home is boarded up', value: v }); c.score += v;
        }
      }
    }
  }

  // ---- what the town knows: avoid places where zombies were seen
  if (ctx.state.danger.length) {
    for (const c of out) {
      if (!OUTDOOR_ACTIONS.includes(c.action) || c.target === null || c.target === r.insideId) continue;
      const tb = world.buildings[c.target];
      if (dangerAt(ctx.state, tb.door.x, tb.door.z)) { c.factors.push({ label: `Zombies seen near ${tb.name}`, value: -0.8 }); c.score -= 0.8; }
    }
  }

  // ---- outbreak responses
  const fear = r.needs.fear / 100;
  const threat = ctx.threats.get(r.id);
  for (const c of out) {
    if (!OUTDOOR_ACTIONS.includes(c.action)) continue;
    if (c.action === 'eat' && c.target === r.insideId) continue;
    const extra: DecisionFactor[] = [];
    if (fear > 0.15) extra.push({ label: 'Afraid to go out', value: -fear * 1.3 });
    if (r.condition === 'sick') extra.push({ label: 'Feeling sick', value: -0.8 });
    c.factors.push(...extra);
    c.score += extra.reduce((s2, f2) => s2 + f2.value, 0);
  }
  if (r.condition === 'sick') {
    const sleep = out.find((c) => c.action === 'sleep')!;
    sleep.factors.push({ label: 'Feeling sick', value: 0.35 }); sleep.score += 0.35;
    const hosp = nearestOpen(ctx, r, ['hospital'], h);
    if (hosp) push('seekCare', hosp.id, [
      { label: 'Feeling sick', value: 0.55 },
      { label: 'Poor health', value: ((100 - r.needs.health) / 100) * 1.1 },
      { label: 'Distance to hospital', value: -dist(r, hosp) / 120 },
      ...(fear > 0.5 && r.insideId === null ? [] : fear > 0.5 ? [{ label: 'Too scared to go out', value: -fear * 0.8 }] : []),
    ]);
  }
  if (fear > 0.15) {
    let shelterAt = r.insideId !== null ? world.buildings[r.insideId] : home;
    const unsafe = (b: typeof shelterAt) => isBurning(ctx.state, b.id) || zombieInside(ctx.state, b.id);
    const loose = r.insideId !== null && zombieInside(ctx.state, r.insideId);
    if (unsafe(shelterAt)) {
      const alt = safeBuilding(ctx, r, { x: shelterAt.door.x, z: shelterAt.door.z });
      shelterAt = alt && !unsafe(alt) ? alt : shelterAt;
    }
    push('shelter', shelterAt.id, [
      { label: 'Fear', value: fear * 1.6 },
      ...(loose ? [{ label: 'A zombie is loose in here!', value: 1.2 }] : r.insideId !== null ? [{ label: 'Already indoors', value: 0.2 }] : []),
    ]);
  }
  // Board up the building they're hiding in.
  if (r.insideId !== null && r.state === 'inside' && r.ageGroup !== 'child' && r.condition !== 'sick' && fear > 0.25 && !zombieInside(ctx.state, r.insideId)) {
    const b = world.buildings[r.insideId];
    const lvl = b.barricade ?? 0;
    const cap = barricadeCap(b);
    if (lvl < cap - 1 && !isBurning(ctx.state, b.id)) {
      push('barricade', b.id, [
        { label: 'Fear', value: fear * 1.5 },
        { label: 'Keep the zombies out', value: 0.35 },
        { label: 'Diligence', value: r.traits.diligence * 0.4 },
        lvl < 1 ? { label: 'Doors and windows unprotected', value: 0.2 } : { label: `Already ${Math.round(lvl)}% boarded up`, value: -(lvl / 100) * 1.6 },
        ...(dangerAt(ctx.state, b.door.x, b.door.z, 10) ? [{ label: 'Zombies spotted nearby', value: 0.5 }] : []),
        ...(cap < 100 ? [{ label: 'No planks, only furniture', value: -0.2 }] : []),
      ]);
    }
  }
  // Parents go and get their children.
  if (r.ageGroup === 'adult' && fear > 0.3 && r.condition !== 'sick' && !threat) {
    const kid = kidsAway(ctx, r)[0];
    if (kid) {
      const kb = world.buildings[kid.insideId!];
      push('fetchKids', kb.id, [
        { label: `${kid.firstName} is at ${kb.name}`, value: 0.9 + r.traits.empathy * 0.5 },
        { label: 'Worry', value: fear * 0.6 },
        { label: 'Distance', value: -dist(r, kb) / 150 },
        ...(dangerAt(ctx.state, kb.door.x, kb.door.z) ? [{ label: 'Zombies seen near there', value: -0.3 }] : []),
      ]);
    }
  }
  if (threat && r.state !== 'inside') {
    const safe = safeBuilding(ctx, r, threat);
    push('flee', safe?.id ?? null, [
      { label: `Zombie ${threat.d.toFixed(1)} tiles away`, value: ((7 - threat.d) / 7) * 2.2 },
      { label: 'Fear', value: fear * 0.6 },
      { label: 'Valor', value: -s01(r, 'valor') * 0.5 },
    ]);
    const trained = r.occupation === 'Police Officer' || r.occupation === 'Firefighter';
    if (r.ageGroup === 'adult' && threat.d < 5 && (trained || s01(r, 'valor') > 0.55) && r.condition !== 'sick') {
      push('fight', null, [
        { label: 'Valor', value: s01(r, 'valor') * 1.4 },
        { label: 'Physical', value: (s01(r, 'physical') - 0.5) * 0.6 },
        ...(trained ? [{ label: `Trained (${r.occupation})`, value: 0.8 }] : []),
        { label: 'Fear', value: -fear * 1.1 * (1.3 - s01(r, 'nerve') * 0.6) },
      ]);
    }
  }

  return out.sort((a, b) => b.score - a.score);
}

function exitBuilding(ctx: BrainCtx, r: Resident) {
  if (r.insideId === null) return;
  const b = ctx.state.world.buildings[r.insideId];
  const i = b.occupants.indexOf(r.id);
  if (i >= 0) b.occupants.splice(i, 1);
  r.insideId = null;
  r.x = r.prevX = b.door.x + 0.5;
  r.z = r.prevZ = b.door.z + 0.5;
  r.state = 'outside';
}

/** Get someone out of their building and make them rethink right away (fires). */
export function evacuate(ctx: BrainCtx, r: Resident) {
  if (r.insideId === null) return;
  exitBuilding(ctx, r);
  r.action = 'flee';
  r.targetBuilding = null;
  r.path = []; r.pathIndex = 0;
  r.nextDecisionTick = ctx.state.tick;
  // Step away from the door.
  for (let i = 0; i < 8; i++) {
    const gx = Math.floor(r.x) + ctx.rng.int(-4, 4), gz = Math.floor(r.z) + ctx.rng.int(-4, 4);
    if (ctx.nav.walkable(gx, gz) && walkTo(ctx, r, gx, gz)) { r.running = true; break; }
  }
}

function consumeMeal(b: Building) { if (b.resources.food > 0) b.resources.food -= 1; }

function enterBuilding(ctx: BrainCtx, r: Resident, b: Building) {
  r.insideId = b.id;
  r.state = 'inside';
  r.path = []; r.pathIndex = 0;
  if (!b.occupants.includes(r.id)) b.occupants.push(r.id);
  // Someone bursting in terrified warns everyone inside.
  if (r.needs.fear > 60 && b.occupants.length > 1) {
    let warned = 0;
    for (const oid of b.occupants) {
      const o = ctx.state.residents[oid];
      if (o === r || !isAlive(o) || o.needs.fear >= 50) continue;
      o.needs.fear = Math.min(100, o.needs.fear + 30);
      o.nextDecisionTick = Math.min(o.nextDecisionTick, ctx.state.tick + 3);
      o.memories.push({ tick: ctx.state.tick, text: `${r.firstName} burst into ${b.name} warning about zombies`, importance: 0.85 });
      warned++;
    }
    if (warned >= 2) ctx.log('warn', `${r.firstName} ${r.lastName} bursts into ${b.name} and warns ${warned} people about the zombies`, [r.id]);
  }
  if (r.action === 'eat') consumeMeal(b);
  if (r.action === 'shop') {
    const home = ctx.state.world.buildings[r.homeId];
    const bought = Math.min(b.resources.food, 25);
    b.resources.food -= bought; home.resources.food += bought;
    r.activityUntil = ctx.state.tick + 120;
    ctx.log('shop', `${r.firstName} ${r.lastName} bought groceries at ${b.name}`, [r.id]);
  }
}

function randomParkTile(ctx: BrainCtx): { x: number; z: number } | null {
  const { world } = ctx.state;
  if (!world.parks.length) return null;
  for (let tries = 0; tries < 20; tries++) {
    const p = ctx.rng.pick(world.parks);
    const x = p.x + ctx.rng.int(0, p.w - 1), z = p.z + ctx.rng.int(0, p.d - 1);
    const t = world.tiles[z * world.width + x];
    if ((t === Tile.Park || t === Tile.Path || t === Tile.Plaza) && ctx.nav.walkable(x, z)) return { x, z };
  }
  return null;
}

function walkTo(ctx: BrainCtx, r: Resident, gx: number, gz: number): boolean {
  const sx = Math.floor(r.x), sz = Math.floor(r.z);
  const path = findPath(ctx.nav, sx, sz, gx, gz);
  if (!path) return false;
  r.path = path; r.pathIndex = 1; r.state = 'walking';
  return true;
}

/** Nearest accessible building whose door leads away from the threat. */
function safeBuilding(ctx: BrainCtx, r: Resident, threat: { x: number; z: number }): Building | null {
  let best: Building | null = null, bs = Infinity;
  for (const b of ctx.state.world.buildings) {
    if (!b.accessible || zombieInside(ctx.state, b.id)) continue;
    if (r.refused && r.refused.building === b.id && r.refused.until > ctx.state.tick) continue;
    const dx = b.door.x + 0.5, dz = b.door.z + 0.5;
    const me = Math.hypot(dx - r.x, dz - r.z);
    if (me > 30) continue;
    const them = Math.hypot(dx - threat.x, dz - threat.z);
    if (them < 2) continue;
    const s = me - them * 0.8 - (b.id === r.homeId ? 4 : 0);
    if (s < bs) { bs = s; best = b; }
  }
  return best;
}

function startAction(ctx: BrainCtx, r: Resident, choice: ScoredAction) {
  const prev = r.action;
  r.action = choice.action;
  r.targetTile = null;
  r.running = choice.action === 'flee' || choice.action === 'fight';
  r.fightTarget = null;
  const b = choice.target !== null ? ctx.state.world.buildings[choice.target] : null;
  if (choice.action === 'fight') {
    const th = ctx.threats.get(r.id);
    if (th) { r.fightTarget = th.zombieId; r.state = 'outside'; r.path = []; r.targetBuilding = null; }
    if (prev !== 'fight') ctx.log('outbreak', `${r.firstName} ${r.lastName} confronts a zombie`, [r.id]);
    return;
  }
  if (choice.action === 'flee' && prev !== 'flee') ctx.log('panic', `${r.firstName} ${r.lastName} runs from a zombie${b ? ` toward ${b.name}` : ''}`, [r.id]);
  if (choice.action === 'seekCare' && prev !== 'seekCare' && b) ctx.log('care', `${r.firstName} ${r.lastName} goes to ${b.name} for help`, [r.id]);
  if (choice.action === 'leisure') {
    const t = randomParkTile(ctx);
    if (!t) return;
    exitBuilding(ctx, r);
    r.targetBuilding = null; r.targetTile = t;
    if (!walkTo(ctx, r, t.x, t.z)) r.state = 'outside';
  } else if (b) {
    r.targetBuilding = b.id;
    if (r.insideId === b.id) { if (choice.action === 'eat') consumeMeal(b); return; }
    exitBuilding(ctx, r);
    if (!walkTo(ctx, r, b.door.x, b.door.z)) {
      r.state = 'outside';
      ctx.log('stuck', `${r.firstName} ${r.lastName} could not find a route to ${b.name}`, [r.id]);
    }
  }
  if (prev !== choice.action && (choice.action === 'work' || choice.action === 'school') && b) {
    ctx.log('commute', `${r.firstName} ${r.lastName} heads to ${b.name}`, [r.id]);
  }
}

function decide(ctx: BrainCtx, r: Resident) {
  let candidates = scoreActions(ctx, r);
  const sv = ctx.state.survivor;
  if (sv?.playerId === r.id) {
    // Fighting is the player's call; once they know what's happening, no more ordinary days out.
    candidates = candidates.filter((c) => c.action !== 'fight' && !(sv.alarmed && (c.action === 'work' || c.action === 'school' || c.action === 'leisure')));
    if (!candidates.length) candidates = [{ action: 'stayHome', target: r.homeId, score: 0, factors: [{ label: 'Staying put', value: 0 }] }];
  }
  const best = candidates[0];
  r.lastDecision = { tick: ctx.state.tick, chosen: best.action, candidates };
  const sameTarget = best.action === r.action && (best.action === 'leisure' || best.target === r.targetBuilding) && best.action !== 'fight';
  if (!sameTarget) startAction(ctx, r, best);
  const urgent = r.needs.fear > 40 || ctx.threats.has(r.id);
  r.nextDecisionTick = ctx.state.tick + (urgent ? 15 + ctx.rng.int(0, 10) : 50 + ctx.rng.int(0, 30));
}

function move(ctx: BrainCtx, r: Resident) {
  let budget = WALK_SPEED * (r.ageGroup === 'elder' ? 0.75 : r.ageGroup === 'child' ? 0.95 : 1) * (r.needs.energy < 20 ? 0.8 : 1)
    * (r.running ? (r.ageGroup === 'elder' ? 1.3 : 1.75) * (0.85 + s01(r, 'physical') * 0.3) : 1) * (r.condition === 'sick' ? 0.75 : 1) * playerPace(ctx, r);
  while (budget > 0 && r.pathIndex < r.path.length) {
    const wp = r.path[r.pathIndex];
    const last = r.pathIndex === r.path.length - 1;
    const tx = wp.x + 0.5 + (last ? 0 : r.lane), tz = wp.z + 0.5 + (last ? 0 : r.lane);
    const dx = tx - r.x, dz = tz - r.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-6) r.heading = Math.atan2(dx, dz);
    if (d <= budget) { r.x = tx; r.z = tz; budget -= d; r.stride += d; r.pathIndex++; }
    else { r.x += (dx / d) * budget; r.z += (dz / d) * budget; r.stride += budget; budget = 0; }
  }
  if (r.pathIndex >= r.path.length) {
    r.path = []; r.pathIndex = 0;
    r.running = false;
    if (r.action === 'fetchKids' && r.targetBuilding !== null) { pickUpKids(ctx, r, ctx.state.world.buildings[r.targetBuilding]); return; }
    if (r.targetBuilding !== null && r.action !== 'leisure' && isBurning(ctx.state, r.targetBuilding)) {
      r.state = 'outside'; r.nextDecisionTick = ctx.state.tick; // can't go in: it's on fire
    } else if (r.targetBuilding !== null && r.action !== 'leisure') {
      const b = ctx.state.world.buildings[r.targetBuilding];
      if (needsToKnock(ctx, r, b)) startKnock(ctx, r, b);
      else enterBuilding(ctx, r, b);
    }
    else { r.state = 'outside'; r.activityUntil = ctx.state.tick + 40 + ctx.rng.int(0, 120); }
  }
}

/** Arrived where the kids are: take every one of them home together. */
function pickUpKids(ctx: BrainCtx, r: Resident, b: Building) {
  const home = ctx.state.world.buildings[r.homeId];
  const kids = kidsAway(ctx, r).filter((k) => k.insideId === b.id);
  const goHome = (p: Resident) => {
    exitBuilding(ctx, p);
    p.action = 'shelter'; p.targetBuilding = home.id; p.targetTile = null; p.running = true;
    p.x = p.prevX = b.door.x + 0.5; p.z = p.prevZ = b.door.z + 0.5;
    if (!walkTo(ctx, p, home.door.x, home.door.z)) p.state = 'outside';
    p.nextDecisionTick = ctx.state.tick + 150;
  };
  goHome(r);
  if (!kids.length) { r.nextDecisionTick = ctx.state.tick; return; }
  for (const k of kids) {
    goHome(k);
    k.needs.fear = Math.max(0, k.needs.fear - 25);
    k.memories.push({ tick: ctx.state.tick, text: `${r.firstName} came to ${b.name} to take me home`, importance: 0.9 });
  }
  const names = kids.map((k) => k.firstName).join(' and ');
  r.memories.push({ tick: ctx.state.tick, text: `Picked up ${names} from ${b.name}`, importance: 0.9 });
  ctx.log('family', `${r.firstName} ${r.lastName} picks up ${names} from ${b.name} and heads home`, [r.id, ...kids.map((k) => k.id)]);
}

const STARVING = 85;

function playerPace(ctx: BrainCtx, r: Resident): number {
  const sv = ctx.state.survivor;
  if (!sv || sv.playerId !== r.id || !r.running) return 1;
  return (sv.setup.background === 'runner' ? 1.15 : 1) * (sv.setup.flaw === 'asthma' ? 0.88 : 1);
}

function updateNeeds(ctx: BrainCtx, r: Resident) {
  const n = r.needs;
  const inside = r.state === 'inside' ? ctx.state.world.buildings[r.insideId!] : null;
  const asleep = r.action === 'sleep' && inside?.id === r.homeId;
  const wasHungry = n.hunger >= STARVING;
  n.hunger = clamp(n.hunger + (asleep ? 2 : 5) * PER_HOUR);
  const starving = n.hunger >= STARVING;
  // An empty stomach stops you healing, then slowly wears you down (never below 15 on its own).
  if (starving) { if (n.health > 15) n.health = Math.max(15, n.health - 3 * PER_HOUR); }
  else if (r.condition !== 'sick') n.health = clamp(n.health + (asleep ? 6 : 3) * PER_HOUR);
  n.energy = clamp(n.energy + ((asleep ? 13 : r.state === 'walking' ? -6 : -4) - (starving ? 3 : 0)) * PER_HOUR);
  if (starving && !wasHungry) {
    const home = ctx.state.world.buildings[r.homeId];
    // Only worth a line in the log when it's a real shortage, not a late dinner.
    if (home.resources.food <= 0 && r.ageGroup !== 'child') ctx.log('hunger', `${r.firstName} ${r.lastName} is going hungry — there is no food left at ${home.name}`, [r.id]);
    r.memories.push({ tick: ctx.state.tick, text: 'Went hungry', importance: 0.6 });
  }
  const company = inside ? inside.occupants.length > 1 : r.action === 'leisure';
  n.social = clamp(n.social + (company && !asleep ? 8 : -3) * PER_HOUR);
  if (r.action === 'eat' && inside && inside.id === r.targetBuilding) {
    if (inside.resources.food <= 0 && n.hunger > 25) { r.nextDecisionTick = ctx.state.tick; return; } // the cupboard is bare
    if (n.hunger > 5) {
      n.hunger = clamp(n.hunger - 120 * PER_HOUR);
      if (n.hunger <= 5) r.nextDecisionTick = ctx.state.tick; // meal finished → reconsider now
    }
  }
}

function barricadeStep(ctx: BrainCtx, r: Resident, b: Building) {
  const before = b.barricade ?? 0;
  const cap = barricadeCap(b);
  if (before === 0 && !(ctx.state.buildingLog[b.id] ?? []).some((e) => e.kind === 'barricade' && ctx.state.tick - e.tick < TICKS_PER_HOUR * 2)) ctx.log('barricade', `${r.firstName} ${r.lastName} starts boarding up ${b.name}`, [r.id]);
  const handy = ctx.state.survivor?.playerId === r.id && ctx.state.survivor.setup.background === 'handy';
  const after = Math.min(cap, before + (18 + r.traits.diligence * 14) * (handy ? 2 : 1) * PER_HOUR);
  b.barricade = after;
  if (Math.floor(after / 10) > Math.floor(before / 10) && b.resources.supplies > 0) b.resources.supplies--;
  if (before < 60 && after >= 60) {
    ctx.log('barricade', `${b.name} is boarded up`, [r.id]);
    r.memories.push({ tick: ctx.state.tick, text: `Boarded up ${b.name}`, importance: 0.8 });
  }
  if (after >= cap) r.nextDecisionTick = ctx.state.tick;
}

function fightStep(ctx: BrainCtx, r: Resident) {
  const zb = ctx.state.zombies.find((z) => z.id === r.fightTarget);
  if (!zb) { r.fightTarget = null; r.running = false; r.nextDecisionTick = ctx.state.tick; return; }
  const d = Math.hypot(zb.x - r.x, zb.z - r.z);
  if (d > 7) { r.fightTarget = null; r.running = false; r.nextDecisionTick = ctx.state.tick; return; }
  if (d > 0.7) steer(ctx.nav, r, zb.x, zb.z, WALK_SPEED * 1.5);
  else if (ctx.state.tick % 10 === 0) resolveFight(ctx, r, zb);
}

/** One deterministic tick for one resident. */
export function stepResident(ctx: BrainCtx, r: Resident) {
  r.prevX = r.x; r.prevZ = r.z;
  if (r.condition === 'dead' || r.condition === 'zombie') return;
  updateNeeds(ctx, r);
  const t = ctx.state.tick;
  if (ctx.state.knocks.some((k) => k.resident === r.id)) { r.needs.fear = 100; r.running = false; return; } // at the door, waiting
  const th = ctx.threats.get(r.id);
  // Seeing a zombie up close: low nerve can mean freezing on the spot (once per scare).
  const isPlayer = ctx.state.survivor?.playerId === r.id;
  if (!isPlayer && th && th.d < 6 && r.state !== 'inside' && r.action !== 'fight' && (r.frozenUntil ?? -1e9) < t - TICKS_PER_HOUR) {
    const froze = ctx.rng.chance((1 - s01(r, 'nerve')) * 0.45);
    r.frozenUntil = froze ? t + 6 + ctx.rng.int(0, 10) : t;
    if (froze) {
      ctx.log('panic', `${r.firstName} ${r.lastName} freezes in terror at the sight of a zombie`, [r.id]);
      r.memories.push({ tick: t, text: 'Froze in terror when a zombie came at me', importance: 0.8 });
      growStat(ctx, r, 'nerve', 2, 'froze once, won\'t again');
    }
  }
  if ((r.frozenUntil ?? -1) > t) { r.running = false; return; }
  if (th && th.d < 5 && r.action !== 'flee' && r.action !== 'fight' && (r.lastDecision?.tick ?? -99) < ctx.state.tick - 10) r.nextDecisionTick = ctx.state.tick;
  if (ctx.state.tick >= r.nextDecisionTick) decide(ctx, r);
  if (r.action === 'fight' && r.fightTarget !== null) { fightStep(ctx, r); return; }
  if (r.action === 'barricade' && r.state === 'inside' && r.insideId !== null && r.insideId === r.targetBuilding) barricadeStep(ctx, r, ctx.state.world.buildings[r.insideId]);
  if (r.state === 'walking') move(ctx, r);
  else if (r.state === 'outside' && r.action === 'leisure' && ctx.state.tick >= r.activityUntil) {
    const t = randomParkTile(ctx);
    if (t && walkTo(ctx, r, t.x, t.z)) r.targetTile = t;
    else r.activityUntil = ctx.state.tick + 60;
  }
}

/** A zombie is loose inside this building (someone turned in there). */
export function zombieInside(st: { zombies: { insideId?: number | null }[] }, buildingId: number): boolean {
  return st.zombies.some((z) => z.insideId === buildingId);
}

// ------------------------------------------------------------------ the door dilemma

const FAMILY = new Set(['spouse', 'parent', 'child', 'sibling']);

/** Someone being chased reaching a building with people inside has to knock. */
function needsToKnock(ctx: BrainCtx, r: Resident, b: Building): boolean {
  const th = ctx.threats.get(r.id);
  if (!th || th.d > 7) return false;
  if (zombieInside(ctx.state, b.id)) return false;
  return b.occupants.some((id) => { const o = ctx.state.residents[id]; return o && o !== r && isAlive(o); });
}

function startKnock(ctx: BrainCtx, r: Resident, b: Building) {
  const st = ctx.state, t = st.tick;
  const door = { x: b.door.x + 0.5, z: b.door.z + 0.5 };
  r.x = door.x; r.z = door.z; r.path = []; r.pathIndex = 0; r.running = false; r.state = 'outside';
  let zNear = Infinity;
  for (const z of st.zombies) if (z.insideId == null && !z.td) zNear = Math.min(zNear, Math.hypot(z.x - door.x, z.z - door.z));
  const bitten = !!r.infection && !!st.pathogens[r.infection.pathogen]?.traits.zombify;
  const n = r.firstName;
  let tally = 0, family = false;
  const voices: (KnockVoice & { w: number })[] = [];
  for (const id of b.occupants) {
    const o = st.residents[id];
    if (!o || o === r || !isAlive(o)) continue;
    const rel = o.relationships.find((x) => x.id === r.id);
    const fam = (rel && FAMILY.has(rel.kind)) || o.homeId === r.homeId;
    // Most people want to help; low cooperation or frayed nerves push the other way.
    let sc = 0.55 + (s01(o, 'cooperation') - 0.5) * 2.6 + (s01(o, 'nerve') - 0.5) * 1.2 + ctx.rng.range(-0.4, 0.4);
    if (fam) sc += 4; else if (rel) sc += rel.affinity * 1.5;
    if (zNear < 2.5) sc -= 0.6;
    if (bitten) sc -= 1.2;
    if (st.survivor?.playerId === r.id && st.survivor.setup.background === 'talker') sc += 1;
    if ((b.barricade ?? 0) > 50) sc -= 0.4;
    const open = sc > 0;
    const why = open
      ? fam ? `It's ${n}! Open the door!` : rel ? `That's ${n}, I know them. Let them in!` : s01(o, 'cooperation') > 0.65 ? `We can't leave ${n} out there!` : 'Quick, let them in!'
      : bitten ? `${n} has been bitten! Keep it shut!` : zNear < 2.5 ? "It's right behind them, it'll get in too!" : !rel ? "We don't even know them!" : 'Keep the door shut!';
    const w = (o.ageGroup === 'child' ? 0.3 : 1) * (0.6 + s01(o, 'valor') * 0.6 + s01(o, 'wits') * 0.3) * Math.min(1.5, Math.abs(sc) + 0.3);
    tally += open ? w : -w;
    if (fam && open) family = true;
    voices.push({ id: o.id, open, why, w });
  }
  voices.sort((a, c) => c.w - a.w || a.id - c.id);
  const open = tally > 0;
  const split = voices.some((v) => v.open) && voices.some((v) => !v.open);
  const knock: Knock = {
    resident: r.id, building: b.id, start: t, open,
    decideAt: t + (family ? 2 : 4) + (split ? 8 : 0) + ctx.rng.int(0, 5),
    voices: voices.slice(0, 4).map(({ id, open: o, why }) => ({ id, open: o, why })),
  };
  st.knocks.push(knock);
  ctx.log('door', `🚪 ${r.firstName} ${r.lastName} bangs on the door of ${b.name}, begging to be let in`, [r.id], b.x + b.w / 2, b.z + b.d / 2);
}

/** Doors opening (or not) once the people inside have argued it out. */
export function stepKnocks(ctx: BrainCtx) {
  const st = ctx.state, t = st.tick;
  for (const k of [...st.knocks]) {
    const r = st.residents[k.resident], b = st.world.buildings[k.building];
    const done = () => st.knocks.splice(st.knocks.indexOf(k), 1);
    if (!r || !isAlive(r)) { done(); continue; }
    if (t < k.decideAt) continue;
    done();
    const cx = b.x + b.w / 2, cz = b.z + b.d / 2;
    const who = (id: number) => { const o = st.residents[id]; return `${o.firstName} ${o.lastName}`; };
    const openers = k.voices.filter((v) => v.open), refusers = k.voices.filter((v) => !v.open);
    const inside = b.occupants.map((id) => st.residents[id]).filter((o) => o && isAlive(o));
    if (k.open && inside.length) {
      const lead = openers[0] ? st.residents[openers[0].id] : inside[0];
      ctx.log('door', `🚪 ${who(lead.id)} opens the door of ${b.name} and pulls ${r.firstName} inside${refusers.length ? `, even though ${st.residents[refusers[0].id].firstName} wanted it shut` : ''}`, [lead.id, r.id], cx, cz);
      enterBuilding(ctx, r, b);
      r.action = 'shelter'; r.targetBuilding = b.id; r.nextDecisionTick = t + 30;
      r.refused = null;
      const lr = r.relationships.find((x) => x.id === lead.id);
      const family = r.homeId === lead.homeId || (!!lr && FAMILY.has(lr.kind));
      r.memories.push({ tick: t, text: `${lead.firstName} opened the door of ${b.name} for me`, importance: 0.95 });
      lead.memories.push({ tick: t, text: `Opened the door for ${r.firstName} with a zombie right behind them`, importance: 0.9 });
      if (!family) {
        growStat(ctx, lead, 'cooperation', 3, `opened the door for ${r.firstName}`);
        growStat(ctx, r, 'cooperation', 4, lr ? `${lead.firstName} opened the door to save them` : 'strangers opened the door to save them');
        const rel = r.relationships.find((x) => x.id === lead.id);
        if (rel) rel.affinity = Math.min(1, rel.affinity + 0.3); else r.relationships.push({ id: lead.id, kind: 'friend', affinity: 0.7 });
      }
      // A zombie right on their heels can force its way in.
      const zb = st.zombies.find((z) => z.insideId == null && !z.td && Math.hypot(z.x - (b.door.x + 0.5), z.z - (b.door.z + 0.5)) < 1.4);
      if (zb && !k.safe && (k.forced || ctx.rng.chance(0.4))) {
        zb.insideId = b.id; zb.insideSince = t; zb.biteReadyTick = t + 3; zb.targetId = null; zb.siegeId = null; zb.path = [];
        for (const o of b.occupants.map((id) => st.residents[id])) if (o && isAlive(o)) { o.needs.fear = 100; o.lastScareTick = t; o.nextDecisionTick = t + ctx.rng.int(4, 20); }
        ctx.log('outbreak', `🧟 A zombie forces its way into ${b.name} behind ${r.firstName}!`, [r.id], cx, cz);
      }
    } else {
      const lead = refusers[0] ? st.residents[refusers[0].id] : null;
      const pleader = openers[0] ? st.residents[openers[0].id] : null;
      ctx.log('door', lead
        ? `🚪 ${who(lead.id)} keeps the door of ${b.name} shut on ${r.firstName}${pleader ? `, while ${pleader.firstName} begs them to open it` : ''}. ${r.firstName} has to keep running.`
        : `🚪 Nobody at ${b.name} opens the door. ${r.firstName} has to keep running.`, lead ? [lead.id, r.id] : [r.id], cx, cz);
      r.refused = { building: b.id, until: t + TICKS_PER_HOUR };
      r.action = 'flee'; r.running = true; r.nextDecisionTick = t;
      r.memories.push({ tick: t, text: `The people in ${b.name} wouldn't open the door for me`, importance: 0.95 });
      growStat(ctx, r, 'cooperation', -4, `turned away at ${b.name}`);
      for (const v of refusers) {
        const o = st.residents[v.id];
        o.memories.push({ tick: t, text: `Kept the door shut on ${r.firstName} with a zombie outside`, importance: 0.85 });
        const rel = r.relationships.find((x) => x.id === o.id);
        if (rel) rel.affinity = Math.max(-1, rel.affinity - 0.4);
      }
      if (pleader) pleader.memories.push({ tick: t, text: `Begged them to open the door for ${r.firstName}, but they wouldn't`, importance: 0.8 });
    }
  }
}

/** 05:00 every day: delivery trucks restock food places, unless zombies are prowling at the door. */
export function stepDeliveries(ctx: BrainCtx) {
  const { state } = ctx;
  for (const b of state.world.buildings) {
    const cap = baseFood(b.kind);
    if (b.kind === 'house' || b.kind === 'apartment' || cap < 100 || b.resources.food >= cap) continue;
    if (isBurning(state, b.id)) continue;
    const dx = b.door.x + 0.5, dz = b.door.z + 0.5;
    if (state.zombies.some((z) => z.insideId == null && Math.hypot(z.x - dx, z.z - dz) < 14)) {
      ctx.log('hunger', `No delivery reached ${b.name} today — the driver saw zombies at the door and turned back`, [], dx, dz);
      continue;
    }
    b.resources.food = Math.min(cap, b.resources.food + Math.ceil(cap * 0.5));
  }
}

/** Send someone off to do something right now (Survivor mode orders and choices). Holds the plan a while. */
export function orderResident(ctx: BrainCtx, r: Resident, action: ActionId, target: number | null, holdTicks = TICKS_PER_HOUR) {
  r.frozenUntil = ctx.state.tick;
  startAction(ctx, r, { action, target, score: 9, factors: [{ label: 'Your decision', value: 9 }] });
  if (action === 'flee' && target === null) { r.running = true; r.nextDecisionTick = ctx.state.tick; return; }
  r.lastDecision = { tick: ctx.state.tick, chosen: action, candidates: [{ action, target, score: 9, factors: [{ label: 'Your decision', value: 9 }] }] };
  r.nextDecisionTick = ctx.state.tick + holdTicks;
}
export { nearestOpen, safeBuilding };
