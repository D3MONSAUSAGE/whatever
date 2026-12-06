import { hourOfDay, inHours } from '../core/clock';
import { TICKS_PER_HOUR, WALK_SPEED } from '../core/constants';
import type { Rng } from '../core/rng';
import { Tile } from '../core/types';
import type { ActionId, Building, DecisionFactor, Resident, ScoredAction, SimState } from '../core/types';
import { findPath } from '../nav/astar';
import type { NavGrid } from '../nav/navGrid';

export interface BrainCtx { state: SimState; nav: NavGrid; rng: Rng; log: (kind: string, text: string, actors: number[]) => void }

const PER_HOUR = 1 / TICKS_PER_HOUR;
const clamp = (v: number, a = 0, b = 100) => (v < a ? a : v > b ? b : v);

const ACTION_LABEL: Record<ActionId, string> = {
  sleep: 'Sleep', work: 'Work shift', school: 'Go to school', eat: 'Eat a meal', leisure: 'Relax in the park', stayHome: 'Stay home', shop: 'Buy groceries',
};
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
  push('stayHome', home.id, [{ label: 'Comfort of home', value: 0.35 }]);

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

function consumeMeal(b: Building) { if (b.resources.food > 0) b.resources.food -= 1; }

function enterBuilding(ctx: BrainCtx, r: Resident, b: Building) {
  r.insideId = b.id;
  r.state = 'inside';
  r.path = []; r.pathIndex = 0;
  if (!b.occupants.includes(r.id)) b.occupants.push(r.id);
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

function startAction(ctx: BrainCtx, r: Resident, choice: ScoredAction) {
  const prev = r.action;
  r.action = choice.action;
  r.targetTile = null;
  const b = choice.target !== null ? ctx.state.world.buildings[choice.target] : null;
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
  const candidates = scoreActions(ctx, r);
  const best = candidates[0];
  r.lastDecision = { tick: ctx.state.tick, chosen: best.action, candidates };
  const sameTarget = best.action === r.action && (best.action === 'leisure' || best.target === r.targetBuilding);
  if (!sameTarget) startAction(ctx, r, best);
  r.nextDecisionTick = ctx.state.tick + 50 + ctx.rng.int(0, 30);
}

function move(ctx: BrainCtx, r: Resident) {
  let budget = WALK_SPEED * (r.ageGroup === 'elder' ? 0.75 : r.ageGroup === 'child' ? 0.95 : 1) * (r.needs.energy < 20 ? 0.8 : 1);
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
    if (r.targetBuilding !== null && r.action !== 'leisure') enterBuilding(ctx, r, ctx.state.world.buildings[r.targetBuilding]);
    else { r.state = 'outside'; r.activityUntil = ctx.state.tick + 40 + ctx.rng.int(0, 120); }
  }
}

function updateNeeds(ctx: BrainCtx, r: Resident) {
  const n = r.needs;
  const inside = r.state === 'inside' ? ctx.state.world.buildings[r.insideId!] : null;
  const asleep = r.action === 'sleep' && inside?.id === r.homeId;
  n.hunger = clamp(n.hunger + (asleep ? 2 : 5) * PER_HOUR);
  n.energy = clamp(n.energy + (asleep ? 13 : r.state === 'walking' ? -6 : -4) * PER_HOUR);
  const company = inside ? inside.occupants.length > 1 : r.action === 'leisure';
  n.social = clamp(n.social + (company && !asleep ? 8 : -3) * PER_HOUR);
  if (r.action === 'eat' && inside && inside.id === r.targetBuilding) {
    if (n.hunger > 5) {
      n.hunger = clamp(n.hunger - 120 * PER_HOUR);
      if (n.hunger <= 5) r.nextDecisionTick = ctx.state.tick; // meal finished → reconsider now
    }
  }
}

/** One deterministic tick for one resident. */
export function stepResident(ctx: BrainCtx, r: Resident) {
  r.prevX = r.x; r.prevZ = r.z;
  updateNeeds(ctx, r);
  if (ctx.state.tick >= r.nextDecisionTick) decide(ctx, r);
  if (r.state === 'walking') move(ctx, r);
  else if (r.state === 'outside' && r.action === 'leisure' && ctx.state.tick >= r.activityUntil) {
    const t = randomParkTile(ctx);
    if (t && walkTo(ctx, r, t.x, t.z)) r.targetTile = t;
    else r.activityUntil = ctx.state.tick + 60;
  }
}
