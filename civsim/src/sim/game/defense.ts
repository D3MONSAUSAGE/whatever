import { TICKS_PER_HOUR } from '../core/constants';
import { Tile, type PresetId, type Resident, type SimState, type Zombie } from '../core/types';
import { applyOutbreakCommand, isAlive, isTrained, killZombie, spawnZombieAt, type OutbreakCtx } from '../outbreak/outbreak';
import { onStopped, townName } from '../events/stories';
import { conditions } from '../events/weather';
import { noteDanger } from '../agents/knowledge';

/**
 * Defend the Town: a tower-defence game layered on the simulation.
 * Waves of zombies march in from the edge of town; the player fortifies buildings
 * (boards, then a resident with a rifle on the roof), lays spike traps in the streets,
 * and uses emergency abilities. Everything here runs inside
 * tick()/dispatch(), so games are deterministic, saved, and replayable like the rest.
 */
export type Difficulty = 'easy' | 'normal' | 'hard';
export type StructureKind = 'house' | 'trap';
export type Ability = 'supplies' | 'alert' | 'arm' | 'strike' | 'research';

export interface Structure {
  id: number; kind: StructureKind; x: number; z: number; level: number;
  /** Fortified buildings: which building, and who is up on the roof right now. */
  building: number | null;
  shooter: number | null;
  nextShot: number; kills: number;
  /** Last shot (for tracers and sound): target position and tick. */
  shot: { tick: number; x: number; z: number; hit: boolean } | null;
}

export interface GameOutcome {
  won: boolean; tick: number; reason: string; survivors: number; population: number; kills: number; stars: number; score: number;
}

export interface GameState {
  difficulty: Difficulty;
  threat: PresetId;
  pathogen: number;
  startTick: number;
  points: number;
  /** Fraction of the town that must stay alive. */
  goal: number;
  wave: number;
  waves: number;
  nextWaveTick: number;
  waveSide: number;
  structures: Structure[];
  nextId: number;
  research: number;
  cooldowns: Partial<Record<Ability, number>>;
  /** Airstrike flashes for the renderer. */
  strikes: { tick: number; x: number; z: number }[];
  stats: { kills: number; built: number; spent: number; earned: number };
  outcome: GameOutcome | null;
}

export type GameCommand =
  | { type: 'gameStart'; difficulty: Difficulty; threat?: PresetId }
  | { type: 'gameFortify'; building: number }
  | { type: 'gameTrap'; x: number; z: number }
  | { type: 'gameUpgrade'; id: number }
  | { type: 'gameRepair'; id: number }
  | { type: 'gameSell'; id: number }
  | { type: 'gameAbility'; ability: Ability; building?: number; x?: number; z?: number }
  | { type: 'gameQuit' };

export const isGameCommand = (c: { type: string }): c is GameCommand => c.type.startsWith('game');

export const DIFFICULTY: Record<Difficulty, { label: string; points: number; income: number; prep: number; gap: number; waves: number; base: number; growth: number; hp: number; goal: number; research: number }> = {
  easy: { label: 'Easy', points: 200, income: 18, prep: 2, gap: 5, waves: 6, base: 6, growth: 2, hp: 1, goal: 0.6, research: 1.3 },
  normal: { label: 'Normal', points: 160, income: 14, prep: 1.5, gap: 4.5, waves: 8, base: 4, growth: 2, hp: 2, goal: 0.65, research: 1 },
  hard: { label: 'Hard', points: 130, income: 11, prep: 1, gap: 4, waves: 10, base: 5, growth: 3, hp: 2, goal: 0.7, research: 0.7 },
};

/** Fortified building levels: 1 boarded up, 2 rooftop shooter, 3 sniper nest with a searchlight. */
export const HOUSE_LEVELS = [
  { name: 'Boarded up', icon: '🪵', desc: 'Planks over doors and windows: much harder to break into.' },
  { name: 'Rooftop shooter', icon: '🎯', desc: 'Someone who lives here climbs onto the roof and shoots zombies.' },
  { name: 'Sniper nest', icon: '🔦', desc: 'Faster, longer shots, and a searchlight that cuts through night and fog.' },
];
export const STRUCTURES: Record<StructureKind, { name: string; icon: string; cost: number; upgrade: number[]; desc: string }> = {
  house: { name: 'Fortify building', icon: '🏠', cost: 25, upgrade: [45, 70], desc: 'Board it up, then put a shooter on the roof.' },
  trap: { name: 'Spike trap', icon: '🪤', cost: 25, upgrade: [20, 30], desc: 'Slows zombies to a crawl and wounds them. Put them on the streets.' },
};
export const REPAIR_COST = 10;

export const ABILITIES: Record<Ability, { name: string; icon: string; cost: number; cooldownH: number; target: 'building' | 'ground' | 'none'; desc: string }> = {
  arm: { name: 'Arm residents', icon: '🔫', cost: 35, cooldownH: 2, target: 'building', desc: 'Adults inside get weapons: they fight like police and shoot better from the roof.' },
  supplies: { name: 'Supply drop', icon: '📦', cost: 20, cooldownH: 1, target: 'building', desc: 'Food, medicine and planks for a building.' },
  alert: { name: 'Emergency alert', icon: '📢', cost: 10, cooldownH: 3, target: 'none', desc: 'Everyone runs indoors (and up to the roofs).' },
  strike: { name: 'Airstrike', icon: '💥', cost: 80, cooldownH: 6, target: 'ground', desc: 'Wipes out every zombie in a wide circle.' },
  research: { name: 'Fund the cure', icon: '🧪', cost: 30, cooldownH: 0, target: 'none', desc: 'Speeds up the cure. At 100% the outbreak ends.' },
};

/** Tower stats by level (1–3). */
export const roofRange = (lvl: number) => (lvl >= 3 ? 12 : lvl === 2 ? 9 : 0);
const roofReload = (lvl: number) => (lvl >= 3 ? 6 : 10);
export const trapRadius = (lvl: number) => 1.2 + lvl * 0.4;
export const STRIKE_RADIUS = 6;
const BOUNTY = 4;

const blocked = new Set([Tile.Building, Tile.Water]);

/** Can a spike trap go on this tile? Returns the reason if not. */
export function canTrap(st: SimState, x: number, z: number): string | null {
  const g = st.game;
  if (!g || g.outcome) return 'No game in progress';
  const w = st.world;
  if (x < 0 || z < 0 || x >= w.width || z >= w.height) return 'Off the map';
  if (blocked.has(w.tiles[z * w.width + x])) return 'Not on buildings or water';
  if (g.structures.some((s) => s.kind === 'trap' && s.x === x && s.z === z)) return 'There is already a trap here';
  if (g.points < STRUCTURES.trap.cost) return 'Not enough points';
  return null;
}

export function fortification(st: SimState, building: number): Structure | undefined {
  return st.game?.structures.find((s) => s.kind === 'house' && s.building === building);
}

/** Who climbs onto the roof: the best fighter at home (armed, trained, then bravest). */
export function pickShooter(st: SimState, building: number): number | null {
  const b = st.world.buildings[building];
  let best: number | null = null, bs = -1;
  for (const id of b.occupants) {
    const r = st.residents[id];
    if (!isAlive(r) || r.condition === 'sick' || r.ageGroup === 'child') continue;
    const sc = (r.armed ? 2 : 0) + (isTrained(r) ? 1 : 0) + r.traits.bravery + (r.ageGroup === 'elder' ? -0.3 : 0);
    if (sc > bs) { bs = sc; best = r.id; }
  }
  return best;
}

export function upgradeCost(s: Structure): number | null {
  return s.level >= 3 ? null : STRUCTURES[s.kind].upgrade[s.level - 1];
}
export function sellValue(s: Structure): number {
  const spec = STRUCTURES[s.kind];
  let paid = spec.cost;
  for (let i = 0; i < s.level - 1; i++) paid += spec.upgrade[i];
  return Math.floor(paid / 2);
}

export function aliveCount(st: SimState) { return st.residents.filter(isAlive).length; }

const center = (st: SimState) => ({ x: Math.floor((st.world.town.x0 + st.world.town.x1) / 2), z: Math.floor((st.world.town.z0 + st.world.town.z1) / 2) });
const SIDES = ['west', 'east', 'north', 'south'];
export const sideName = (s: number) => SIDES[s];

function edgeTile(ctx: OutbreakCtx, side: number): { x: number; z: number } | null {
  const { town, width, height } = ctx.state.world;
  for (let i = 0; i < 80; i++) {
    const pad = ctx.rng.int(2, 6);
    let x: number, z: number;
    if (side === 0) { x = town.x0 - pad; z = ctx.rng.int(town.z0, town.z1); }
    else if (side === 1) { x = town.x1 + pad; z = ctx.rng.int(town.z0, town.z1); }
    else if (side === 2) { z = town.z0 - pad; x = ctx.rng.int(town.x0, town.x1); }
    else { z = town.z1 + pad; x = ctx.rng.int(town.x0, town.x1); }
    x = Math.max(0, Math.min(width - 1, x)); z = Math.max(0, Math.min(height - 1, z));
    if (ctx.nav.walkable(x, z)) return { x, z };
  }
  return null;
}

function cost(ctx: OutbreakCtx, n: number): boolean {
  const g = ctx.state.game!;
  if (g.points < n) return false;
  g.points -= n; g.stats.spent += n;
  return true;
}

export function waveSize(g: GameState, wave: number) {
  const d = DIFFICULTY[g.difficulty];
  return d.base + (wave - 1) * d.growth;
}

export function applyGameCommand(ctx: OutbreakCtx, cmd: GameCommand) {
  const st = ctx.state;
  if (cmd.type === 'gameStart') {
    const d = DIFFICULTY[cmd.difficulty];
    const threat = cmd.threat ?? 'zombie';
    applyOutbreakCommand(ctx, {
      type: 'addPathogen', preset: threat,
      traits: { mutation: 0, aggression: cmd.difficulty === 'hard' ? 0.75 : cmd.difficulty === 'easy' ? 0.3 : 0.5, zombieSpeed: cmd.difficulty === 'hard' ? 0.95 : cmd.difficulty === 'easy' ? 0.7 : 0.8 },
    });
    st.td = null;
    st.game = {
      difficulty: cmd.difficulty, threat, pathogen: st.pathogens.length - 1, startTick: st.tick, points: d.points, goal: d.goal,
      wave: 0, waves: d.waves, nextWaveTick: st.tick + Math.round(d.prep * TICKS_PER_HOUR), waveSide: ctx.rng.int(0, 3),
      structures: [], nextId: 0, research: 0, cooldowns: {}, strikes: [], stats: { kills: 0, built: 0, spent: 0, earned: 0 }, outcome: null,
    };
    ctx.log('game', `🛡 Defend the town (${d.label})! The first wave comes from the ${sideName(st.game.waveSide)} in ${d.prep} hours. Build defences!`, []);
    return;
  }
  const g = st.game;
  if (!g) return;
  if (cmd.type === 'gameQuit') {
    if (!g.outcome) ctx.log('game', 'You gave up defending the town', []);
    st.game = null;
    return;
  }
  if (g.outcome) return;
  switch (cmd.type) {
    case 'gameTrap': {
      if (canTrap(st, cmd.x, cmd.z)) return;
      cost(ctx, STRUCTURES.trap.cost);
      g.structures.push({ id: g.nextId++, kind: 'trap', x: cmd.x, z: cmd.z, level: 1, building: null, shooter: null, nextShot: st.tick, kills: 0, shot: null });
      g.stats.built++;
      break;
    }
    case 'gameFortify': {
      const b = st.world.buildings[cmd.building];
      if (!b || fortification(st, b.id) || !cost(ctx, STRUCTURES.house.cost)) return;
      b.barricade = Math.min(100, (b.barricade ?? 0) + 70);
      g.structures.push({ id: g.nextId++, kind: 'house', x: b.x + b.w / 2, z: b.z + b.d / 2, level: 1, building: b.id, shooter: null, nextShot: st.tick, kills: 0, shot: null });
      g.stats.built++;
      ctx.log('game', `🪵 ${b.name} is boarded up`, [], b.x + b.w / 2, b.z + b.d / 2);
      break;
    }
    case 'gameUpgrade': {
      const s = g.structures.find((x) => x.id === cmd.id);
      const c = s ? upgradeCost(s) : null;
      if (!s || c === null || !cost(ctx, c)) return;
      s.level++;
      if (s.kind === 'house' && s.building !== null) {
        const b = st.world.buildings[s.building];
        b.barricade = Math.min(100, (b.barricade ?? 0) + 30);
        ctx.log('game', s.level === 2 ? `🎯 ${b.name} gets a rooftop shooter` : `🔦 ${b.name} becomes a sniper nest with a searchlight`, [], s.x, s.z);
      }
      break;
    }
    case 'gameRepair': {
      const s = g.structures.find((x) => x.id === cmd.id);
      if (!s || s.building === null) return;
      const b = st.world.buildings[s.building];
      if ((b.barricade ?? 0) >= 95 || !cost(ctx, REPAIR_COST)) return;
      b.barricade = 100;
      break;
    }
    case 'gameSell': {
      const i = g.structures.findIndex((x) => x.id === cmd.id);
      if (i < 0) return;
      g.points += sellValue(g.structures[i]);
      g.structures.splice(i, 1);
      break;
    }
    case 'gameAbility': {
      const a = ABILITIES[cmd.ability];
      if ((g.cooldowns[cmd.ability] ?? 0) > st.tick) return;
      const b = cmd.building !== undefined ? st.world.buildings[cmd.building] : undefined;
      if (a.target === 'building' && !b) return;
      if (a.target === 'ground' && (cmd.x === undefined || cmd.z === undefined)) return;
      if (!cost(ctx, a.cost)) return;
      if (a.cooldownH) g.cooldowns[cmd.ability] = st.tick + Math.round(a.cooldownH * TICKS_PER_HOUR);
      useAbility(ctx, cmd.ability, b?.id, cmd.x, cmd.z);
      break;
    }
  }
}

function useAbility(ctx: OutbreakCtx, ab: Ability, bid?: number, x?: number, z?: number) {
  const st = ctx.state, g = st.game!;
  const b = bid !== undefined ? st.world.buildings[bid] : null;
  switch (ab) {
    case 'supplies':
      b!.resources.food += 40; b!.resources.medicine += 10; b!.resources.supplies += 10;
      ctx.log('game', `📦 A supply drop lands at ${b!.name}`, [], b!.x + b!.w / 2, b!.z + b!.d / 2);
      break;
    case 'arm': {
      let n = 0;
      for (const id of b!.occupants) {
        const r = st.residents[id];
        if (isAlive(r) && r.ageGroup === 'adult' && !r.armed) { r.armed = true; r.traits.bravery = Math.max(r.traits.bravery, 0.7); n++; r.memories.push({ tick: st.tick, text: `Was handed a weapon at ${b!.name}`, importance: 0.9 }); }
      }
      ctx.log('game', n ? `🔫 ${n} ${n === 1 ? 'person' : 'people'} at ${b!.name} ${n === 1 ? 'is' : 'are'} armed` : `🔫 Nobody at ${b!.name} could take a weapon`, [], b!.x + b!.w / 2, b!.z + b!.d / 2);
      break;
    }
    case 'alert':
      for (const r of st.residents) {
        if (!isAlive(r)) continue;
        r.needs.fear = Math.max(r.needs.fear, 55);
        r.nextDecisionTick = Math.min(r.nextDecisionTick, st.tick + 2);
        r.memories.push({ tick: st.tick, text: 'Heard the emergency alert: get inside!', importance: 0.8 });
        if (r.memories.length > 30) r.memories.splice(0, r.memories.length - 30);
      }
      ctx.log('game', '📢 Emergency alert! Everyone is told to get indoors', []);
      break;
    case 'strike': {
      let n = 0;
      for (const zb of [...st.zombies]) {
        if (zb.insideId == null && Math.hypot(zb.x - x!, zb.z - z!) <= STRIKE_RADIUS) { killZombie(ctx, zb); n++; }
      }
      for (const r of st.residents) if (isAlive(r) && r.state !== 'inside' && Math.hypot(r.x - x!, r.z - z!) < STRIKE_RADIUS + 3) { r.needs.fear = 100; r.nextDecisionTick = st.tick; }
      g.stats.kills += n; st.story.totals.stopped += n; g.points += n * BOUNTY; g.stats.earned += n * BOUNTY;
      g.strikes.push({ tick: st.tick, x: x!, z: z! });
      if (g.strikes.length > 8) g.strikes.shift();
      ctx.log('game', `💥 Airstrike! ${n} zombie${n === 1 ? '' : 's'} wiped out`, [], x, z);
      break;
    }
    case 'research':
      g.research = Math.min(100, g.research + 12);
      ctx.log('game', `🧪 More money for the cure: research at ${Math.floor(g.research)}%`, []);
      break;
  }
}

function hurt(ctx: OutbreakCtx, zb: Zombie, dmg: number, by: Resident | null = null): boolean {
  zb.hp = (zb.hp ?? 2) - dmg;
  if (zb.hp > 0) return false;
  killZombie(ctx, zb);
  if (by) onStopped(ctx, by); else ctx.state.story.totals.stopped++;
  const g = ctx.state.game!;
  g.stats.kills++; g.points += BOUNTY; g.stats.earned += BOUNTY;
  return true;
}

/** One tick of the defence game: waves, towers, traps, income, research, win/lose. */
export function stepGame(ctx: OutbreakCtx) {
  const st = ctx.state, g = st.game;
  if (!g || g.outcome) return;
  const t = st.tick;
  const d = DIFFICULTY[g.difficulty];

  // Waves.
  if (g.wave < g.waves && t >= g.nextWaveTick) {
    g.wave++;
    const n = waveSize(g, g.wave);
    const side = g.waveSide;
    const sides = g.wave >= 4 ? [side, (side + 1 + (g.wave % 3)) % 4] : [side];
    const goal = center(st);
    let made = 0;
    for (let i = 0; i < n; i++) {
      const spot = edgeTile(ctx, sides[i % sides.length]);
      if (!spot) continue;
      const zb = spawnZombieAt(ctx, g.pathogen, spot.x, spot.z);
      zb.hp = d.hp + Math.floor(g.wave / 4);
      zb.goal = { x: goal.x, z: goal.z };
      made++;
    }
    const from = sides.map(sideName).join(' and ');
    ctx.log('game', `🧟 Wave ${g.wave} of ${g.waves}: ${made} zombies coming from the ${from}!`, [], undefined, undefined);
    g.waveSide = ctx.rng.int(0, 3);
    // After the last wave, nextWaveTick is when the army arrives.
    g.nextWaveTick = t + Math.round(d.gap * TICKS_PER_HOUR);
    if (g.wave === g.waves) ctx.log('game', `🚁 That was the last wave! The army arrives in ${d.gap} hours. Hold on!`, []);
  }

  // Structures.
  const sight = conditions(st).sight;
  for (const s of g.structures) {
    if (s.kind === 'trap') {
      const sx = s.x + 0.5, sz = s.z + 0.5;
      const rad = trapRadius(s.level);
      for (const zb of [...st.zombies]) {
        if (zb.insideId != null || Math.hypot(zb.x - sx, zb.z - sz) > rad) continue;
        zb.slowUntil = t + 15;
        if (t % 30 === s.id % 30 && hurt(ctx, zb, 1)) s.kills++;
      }
      continue;
    }
    // Fortified building: the shooter on the roof.
    s.shooter = s.level >= 2 && s.building !== null ? pickShooter(st, s.building) : null;
    if (s.shooter === null || t < s.nextShot) continue;
    const shooter = st.residents[s.shooter];
    const range = roofRange(s.level) * (s.level >= 3 ? 1 : 0.5 + 0.5 * sight);
    let best: Zombie | null = null, bd = Infinity;
    for (const zb of st.zombies) {
      if (zb.insideId != null) continue;
      const dd = Math.hypot(zb.x - s.x, zb.z - s.z);
      if (dd <= range && dd < bd) { bd = dd; best = zb; }
    }
    if (!best) continue;
    s.nextShot = t + roofReload(s.level);
    const skill = (shooter.armed ? 0.12 : 0) + (isTrained(shooter) ? 0.08 : 0) + shooter.traits.bravery * 0.1;
    const hit = ctx.rng.chance(Math.min(0.95, 0.5 + s.level * 0.07 + skill));
    s.shot = { tick: t, x: best.x, z: best.z, hit };
    noteDanger(st, best.x, best.z);
    if (hit && hurt(ctx, best, 1, shooter)) {
      s.kills++;
      if (s.kills === 1) shooter.memories.push({ tick: t, text: `Shot a zombie from the roof of ${st.world.buildings[s.building!].name}`, importance: 1 });
    }
  }

  // Income every game hour, scaled by how many people are still alive.
  const alive = aliveCount(st);
  const pop = st.residents.length;
  if ((t - g.startTick) % TICKS_PER_HOUR === 0 && t > g.startTick) {
    const inc = Math.round(d.income * alive / pop);
    g.points += inc; g.stats.earned += inc;
  }

  // Cure research: hospital staff who are still alive and well do the work.
  const docs = st.residents.filter((r) => r.workId !== null && st.world.buildings[r.workId].kind === 'hospital' && isAlive(r) && r.condition !== 'sick').length;
  g.research = Math.min(100, g.research + (0.3 + docs * 0.15) * d.research / TICKS_PER_HOUR);

  // Win / lose.
  const share = alive / pop;
  if (share < g.goal) return finish(ctx, false, `Too many people were lost. Fewer than ${Math.round(g.goal * 100)}% of the town is left.`);
  if (g.research >= 100) {
    applyOutbreakCommand(ctx, { type: 'cure', pathogen: g.pathogen });
    return finish(ctx, true, 'The cure is ready! Zombies turn back into people.');
  }
  if (g.wave >= g.waves && !st.zombies.length && !st.residents.some((r) => r.infection)) return finish(ctx, true, `All ${g.waves} waves beaten and not a zombie left. The town is safe!`);
  if (g.wave >= g.waves && t >= g.nextWaveTick) {
    const left = st.zombies.length;
    for (const zb of [...st.zombies]) killZombie(ctx, zb);
    return finish(ctx, true, `You held out until the army arrived${left ? ` and cleared out the last ${left} zombie${left === 1 ? '' : 's'}` : ''}. ${townName(st.config.seed)} is saved!`);
  }
}

function finish(ctx: OutbreakCtx, won: boolean, reason: string) {
  const st = ctx.state, g = st.game!;
  const survivors = aliveCount(st), population = st.residents.length;
  const share = survivors / population;
  const stars = won ? (share >= 0.9 ? 3 : share >= 0.75 ? 2 : 1) : 0;
  const score = won ? survivors * 10 + g.stats.kills * 2 + g.points + stars * 250 + (g.difficulty === 'hard' ? 500 : g.difficulty === 'normal' ? 250 : 0) : g.stats.kills * 2 + g.wave * 20;
  g.outcome = { won, tick: st.tick, reason, survivors, population, kills: g.stats.kills, stars, score };
  ctx.log('game', won ? `🏆 Victory! ${reason}` : `☠ Defeat. ${reason}`, []);
}
