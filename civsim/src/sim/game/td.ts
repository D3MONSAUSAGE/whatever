import { Tile, type SimState, type Zombie } from '../core/types';
import { WALK_SPEED } from '../core/constants';
import { applyOutbreakCommand, isAlive, killZombie, spawnZombieAt, type OutbreakCtx } from '../outbreak/outbreak';

/**
 * Classic tower defence on the town's streets. Zombies enter on one edge and
 * walk to the opposite edge along streets only; walls block street tiles so the
 * player can lengthen the route (it can never be sealed). Towers shoot from
 * anywhere off the route, or on it (then they block like a wall).
 * Deterministic: lives in SimState.td, changed only by td* commands and stepTd.
 */
export type TdDifficulty = 'easy' | 'normal' | 'hard';
export type TowerKind = 'rifle' | 'flame' | 'grenade' | 'sniper' | 'tesla';
export type PieceKind = 'wall' | TowerKind;
export type ZType = 'walker' | 'runner' | 'brute' | 'boss';

export interface Piece {
  id: number; kind: PieceKind; x: number; z: number; level: number;
  nextFire: number; kills: number; damage: number;
  /** Last time it fired, at what (renderer effects and sound). */
  fire: { tick: number; x: number; z: number; chain?: { x: number; z: number }[] } | null;
}
export interface Projectile { x0: number; z0: number; x1: number; z1: number; t0: number; t1: number; dmg: number; radius: number; from: number }
export interface TdOutcome { won: boolean; tick: number; lives: number; maxLives: number; kills: number; wave: number; waves: number; stars: number; score: number }

export interface TdState {
  difficulty: TdDifficulty;
  pathogen: number;
  lives: number; maxLives: number;
  money: number;
  wave: number; waves: number;
  /** When the next wave starts by itself (null while a wave is still running). */
  nextWaveTick: number | null;
  queue: { type: ZType; at: number }[];
  spawnSide: number;
  /** Zombies may only use streets (false on maps whose streets don't cross the town). */
  streetsOnly: boolean;
  pieces: Piece[];
  nextId: number;
  /** Bumps whenever walls/towers change, so derived routes are recomputed. */
  layout: number;
  projectiles: Projectile[];
  booms: { tick: number; x: number; z: number; r: number }[];
  stats: { kills: number; leaked: number; built: number; earned: number };
  outcome: TdOutcome | null;
}

export type TdCommand =
  | { type: 'tdStart'; difficulty: TdDifficulty }
  | { type: 'tdBuild'; kind: PieceKind; x: number; z: number }
  | { type: 'tdUpgrade'; id: number }
  | { type: 'tdSell'; id: number }
  | { type: 'tdNextWave' }
  | { type: 'tdQuit' };
export const isTdCommand = (c: { type: string }): c is TdCommand => c.type.startsWith('td');

export const TD_DIFFICULTY: Record<TdDifficulty, { label: string; money: number; lives: number; waves: number; hp: number; count: number }> = {
  easy: { label: 'Easy', money: 260, lives: 30, waves: 15, hp: 0.85, count: 0.85 },
  normal: { label: 'Normal', money: 210, lives: 20, waves: 20, hp: 1, count: 1 },
  hard: { label: 'Hard', money: 170, lives: 10, waves: 25, hp: 1.25, count: 1.15 },
};

export const ZTYPES: Record<ZType, { name: string; hp: number; speed: number; bounty: number; leak: number; size: number; shirt: number }> = {
  walker: { name: 'Walker', hp: 6, speed: 0.55, bounty: 3, leak: 1, size: 1, shirt: 0x5b6b4a },
  runner: { name: 'Runner', hp: 3.5, speed: 1.1, bounty: 3, leak: 1, size: 0.92, shirt: 0xb03a2e },
  brute: { name: 'Brute', hp: 24, speed: 0.38, bounty: 10, leak: 2, size: 1.38, shirt: 0x3d3d3d },
  boss: { name: 'Boss', hp: 130, speed: 0.3, bounty: 60, leak: 5, size: 1.85, shirt: 0x6b2d6b },
};

export interface TowerSpec { name: string; icon: string; cost: number; upgrade: number[]; desc: string; range: number[]; dmg: number[]; reload: number[]; extra: number[] }
/** extra: flame = burn damage/tick, grenade = splash radius, tesla = chain targets. */
export const TOWERS: Record<TowerKind, TowerSpec> = {
  rifle: { name: 'Rifleman', icon: '🎯', cost: 40, upgrade: [35, 60], desc: 'Cheap and reliable. Shoots one zombie at a time.', range: [6, 7, 8], dmg: [2, 3, 5], reload: [10, 9, 7], extra: [0, 0, 0] },
  flame: { name: 'Flamethrower', icon: '🔥', cost: 60, upgrade: [50, 80], desc: 'Short range. Burns every zombie near it and sets them on fire.', range: [2.6, 3, 3.4], dmg: [0.5, 0.8, 1.2], reload: [3, 3, 3], extra: [0.06, 0.1, 0.15] },
  grenade: { name: 'Grenadier', icon: '💣', cost: 75, upgrade: [60, 90], desc: 'Lobs grenades that blow up groups.', range: [7, 7.5, 8], dmg: [5, 8, 12], reload: [32, 28, 24], extra: [1.6, 1.9, 2.2] },
  sniper: { name: 'Sniper', icon: '🔭', cost: 90, upgrade: [70, 110], desc: 'Huge range and damage, slow to reload. Great against brutes.', range: [12, 14, 16], dmg: [12, 20, 32], reload: [45, 40, 32], extra: [0, 0, 0] },
  tesla: { name: 'Tesla coil', icon: '⚡', cost: 85, upgrade: [70, 100], desc: 'Lightning that jumps between several zombies.', range: [4.5, 5, 5.5], dmg: [3, 4.5, 6], reload: [18, 16, 14], extra: [3, 4, 5] },
};
export const WALL_COST = 5;
export const PIECE_INFO: Record<PieceKind, { name: string; icon: string; cost: number }> = {
  wall: { name: 'Wall', icon: '🧱', cost: WALL_COST },
  ...Object.fromEntries(Object.entries(TOWERS).map(([k, v]) => [k, { name: v.name, icon: v.icon, cost: v.cost }])) as Record<TowerKind, { name: string; icon: string; cost: number }>,
};
const FIRST_WAVE_DELAY = 300;
const WAVE_GAP = 200;
const GRENADE_FLIGHT = 12;

const STREET = new Set([Tile.Road, Tile.Sidewalk, Tile.Crosswalk, Tile.Plaza, Tile.Path, Tile.Parking]);

// ------------------------------------------------------------------ routes (derived, never saved)

interface Route { layout: number; dist: Float64Array; spawns: number[]; exits: number[] }
const routes = new WeakMap<SimState, Route>();

function baseWalkable(ctx: OutbreakCtx, td: TdState, i: number): boolean {
  if (ctx.nav.cost[i] <= 0) return false;
  return !td.streetsOnly || STREET.has(ctx.state.world.tiles[i]);
}

function edgeTiles(w: number, h: number, side: number): number[] {
  const out: number[] = [];
  if (side === 0) for (let z = 0; z < h; z++) out.push(z * w);
  else if (side === 1) for (let z = 0; z < h; z++) out.push(z * w + w - 1);
  else if (side === 2) for (let x = 0; x < w; x++) out.push(x);
  else for (let x = 0; x < w; x++) out.push((h - 1) * w + x);
  return out;
}
const opposite = (s: number) => (s === 0 ? 1 : s === 1 ? 0 : s === 2 ? 3 : 2);

/** Dijkstra from the exit edge over walkable, unblocked tiles (8-neighbour, no corner cutting). */
function flow(ctx: OutbreakCtx, td: TdState, blocked: Set<number>, side: number, streetsOnly: boolean): { dist: Float64Array; spawns: number[]; exits: number[] } {
  const { w, h } = ctx.nav;
  const save = td.streetsOnly; td.streetsOnly = streetsOnly;
  const open = new Uint8Array(w * h);
  for (let i = 0; i < open.length; i++) open[i] = baseWalkable(ctx, td, i) && !blocked.has(i) ? 1 : 0;
  td.streetsOnly = save;
  const dist = new Float64Array(w * h).fill(Infinity);
  const exits = edgeTiles(w, h, opposite(side)).filter((i) => open[i]);
  // Binary heap of [dist, index].
  const heap: number[] = [];
  const push = (d: number, i: number) => {
    heap.push(d, i);
    let k = heap.length / 2 - 1;
    while (k > 0) { const p = ((k - 1) >> 1); if (heap[p * 2] <= heap[k * 2]) break; [heap[p * 2], heap[k * 2]] = [heap[k * 2], heap[p * 2]]; [heap[p * 2 + 1], heap[k * 2 + 1]] = [heap[k * 2 + 1], heap[p * 2 + 1]]; k = p; }
  };
  const pop = (): [number, number] => {
    const d = heap[0], i = heap[1];
    const li = heap.pop()!, ld = heap.pop()!;
    const n = heap.length / 2;
    if (n > 0) {
      heap[0] = ld; heap[1] = li;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1, r = l + 1; let m = k;
        if (l < n && heap[l * 2] < heap[m * 2]) m = l;
        if (r < n && heap[r * 2] < heap[m * 2]) m = r;
        if (m === k) break;
        [heap[m * 2], heap[k * 2]] = [heap[k * 2], heap[m * 2]]; [heap[m * 2 + 1], heap[k * 2 + 1]] = [heap[k * 2 + 1], heap[m * 2 + 1]]; k = m;
      }
    }
    return [d, i];
  };
  for (const e of exits) { dist[e] = 0; push(0, e); }
  while (heap.length) {
    const [d, i] = pop();
    if (d > dist[i]) continue;
    const x = i % w, z = (i / w) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      const n = nz * w + nx;
      if (!open[n]) continue;
      if (dx && dz && (!open[z * w + nx] || !open[nz * w + x])) continue;
      const nd = d + (dx && dz ? 1.4142 : 1);
      if (nd < dist[n]) { dist[n] = nd; push(nd, n); }
    }
  }
  const spawns = edgeTiles(w, h, side).filter((i) => dist[i] < Infinity);
  return { dist, spawns, exits };
}

const blockedSet = (td: TdState, w: number) => new Set(td.pieces.map((p) => p.z * w + p.x));

export function route(ctx: OutbreakCtx): Route {
  const td = ctx.state.td!;
  const r = routes.get(ctx.state);
  if (r && r.layout === td.layout) return r;
  const f = flow(ctx, td, blockedSet(td, ctx.nav.w), td.spawnSide, td.streetsOnly);
  const nr = { layout: td.layout, ...f };
  routes.set(ctx.state, nr);
  return nr;
}

/** Why a piece can't go here (null = OK). Checks money, terrain, and that the route stays open. */
export function canPlace(ctx: OutbreakCtx, kind: PieceKind, x: number, z: number): string | null {
  const st = ctx.state, td = st.td;
  if (!td || td.outcome) return 'No game in progress';
  const { w, h } = ctx.nav;
  if (x < 0 || z < 0 || x >= w || z >= h) return 'Off the map';
  const i = z * w + x;
  if (td.pieces.some((p) => p.x === x && p.z === z)) return 'Something is already built here';
  if (td.money < PIECE_INFO[kind].cost) return 'Not enough money';
  const tile = st.world.tiles[i];
  if (tile === Tile.Water) return 'Not on water';
  const onRoute = baseWalkable(ctx, td, i);
  if (kind === 'wall' && !onRoute) return 'Walls go on streets the zombies walk on';
  if (!onRoute) return null;
  if (edgeTiles(w, h, td.spawnSide).includes(i) || edgeTiles(w, h, opposite(td.spawnSide)).includes(i)) return 'Keep the entrance and exit clear';
  for (const zb of st.zombies) if (zb.td && Math.floor(zb.x) === x && Math.floor(zb.z) === z) return 'A zombie is standing there';
  const blocked = blockedSet(td, w); blocked.add(i);
  const f = flow(ctx, td, blocked, td.spawnSide, td.streetsOnly);
  if (!f.spawns.length) return 'That would block the only way through';
  for (const zb of st.zombies) if (zb.td && f.dist[Math.floor(zb.z) * w + Math.floor(zb.x)] === Infinity) return 'That would trap a zombie';
  return null;
}

/** Tiles along the current route from the middle spawn to the exit (for drawing the path). */
export function previewPath(ctx: OutbreakCtx): { x: number; z: number }[] {
  const r = route(ctx);
  if (!r.spawns.length) return [];
  const { w } = ctx.nav;
  let i = r.spawns[Math.floor(r.spawns.length / 2)];
  const out: { x: number; z: number }[] = [];
  for (let k = 0; k < 4000 && r.dist[i] > 0; k++) {
    out.push({ x: i % w, z: (i / w) | 0 });
    const n = nextTile(r.dist, w, ctx.nav.h, i);
    if (n === i) break;
    i = n;
  }
  out.push({ x: i % w, z: (i / w) | 0 });
  return out;
}

function nextTile(dist: Float64Array, w: number, h: number, i: number): number {
  const x = i % w, z = (i / w) | 0;
  let best = i, bd = dist[i];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dz) continue;
    const nx = x + dx, nz = z + dz;
    if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
    if (dx && dz && (dist[z * w + nx] === Infinity || dist[nz * w + x] === Infinity)) continue;
    const n = nz * w + nx;
    if (dist[n] < bd) { bd = dist[n]; best = n; }
  }
  return best;
}

// ------------------------------------------------------------------ waves

export function waveList(td: TdState, wave: number): ZType[] {
  const d = TD_DIFFICULTY[td.difficulty];
  const n = Math.round((6 + wave * 1.8) * d.count);
  const out: ZType[] = [];
  for (let i = 0; i < n; i++) {
    if (wave >= 4 && i % 6 === 5) out.push('brute');
    else if (wave >= 3 && i % 3 === 1) out.push('runner');
    else out.push('walker');
  }
  if (wave % 5 === 0) out.push('boss');
  return out;
}

function startWave(ctx: OutbreakCtx) {
  const td = ctx.state.td!;
  td.wave++;
  const list = waveList(td, td.wave);
  let at = ctx.state.tick;
  for (const type of list) { td.queue.push({ type, at }); at += type === 'runner' ? 6 : type === 'boss' ? 30 : 11; }
  td.nextWaveTick = null;
  const counts = list.reduce<Record<string, number>>((m, t) => ((m[t] = (m[t] ?? 0) + 1), m), {});
  const desc = Object.entries(counts).map(([t, n]) => `${n} ${ZTYPES[t as ZType].name.toLowerCase()}${n > 1 ? 's' : ''}`).join(', ');
  ctx.log('game', `🧟 Wave ${td.wave} of ${td.waves}: ${desc}${counts.boss ? '. A BOSS is coming!' : ''}`, []);
}

// ------------------------------------------------------------------ commands

export function applyTdCommand(ctx: OutbreakCtx, cmd: TdCommand) {
  const st = ctx.state;
  if (cmd.type === 'tdStart') {
    const d = TD_DIFFICULTY[cmd.difficulty];
    applyOutbreakCommand(ctx, { type: 'addPathogen', preset: 'zombie', traits: { mutation: 0, spread: 'bite', infectiousness: 0 } });
    st.game = null;
    st.td = {
      difficulty: cmd.difficulty, pathogen: st.pathogens.length - 1, lives: d.lives, maxLives: d.lives, money: d.money,
      wave: 0, waves: d.waves, nextWaveTick: st.tick + FIRST_WAVE_DELAY, queue: [], spawnSide: 0, streetsOnly: true,
      pieces: [], nextId: 0, layout: 0, projectiles: [], booms: [], stats: { kills: 0, leaked: 0, built: 0, earned: 0 }, outcome: null,
    };
    // Pick a direction the streets connect (west→east first), else allow any walkable ground.
    const td = st.td;
    let found = false;
    for (const streets of [true, false]) {
      for (const side of [0, 1, 2, 3]) {
        const f = flow(ctx, td, new Set(), side, streets);
        if (f.spawns.length) { td.spawnSide = side; td.streetsOnly = streets; found = true; break; }
      }
      if (found) break;
    }
    // Lockdown: everyone goes home and stays there.
    for (const r of st.residents) {
      if (!isAlive(r)) continue;
      const home = st.world.buildings[r.homeId];
      if (r.insideId !== null) { const b = st.world.buildings[r.insideId]; const i = b.occupants.indexOf(r.id); if (i >= 0) b.occupants.splice(i, 1); }
      r.insideId = home.id; r.state = 'inside'; r.path = []; r.pathIndex = 0; r.targetBuilding = home.id; r.action = 'stayHome';
      r.x = r.prevX = home.door.x + 0.5; r.z = r.prevZ = home.door.z + 0.5;
      if (!home.occupants.includes(r.id)) home.occupants.push(r.id);
    }
    const sides = ['west', 'east', 'north', 'south'];
    ctx.log('game', `🧱 Tower defence (${d.label})! Zombies will come from the ${sides[td.spawnSide]} and head ${sides[opposite(td.spawnSide)]}. Everyone is locked indoors. Build walls and towers!`, []);
    return;
  }
  const td = st.td;
  if (!td) return;
  if (cmd.type === 'tdQuit') {
    for (const zb of [...st.zombies]) if (zb.td) killZombie(ctx, zb);
    if (!td.outcome) ctx.log('game', 'Tower defence abandoned', []);
    st.td = null;
    return;
  }
  if (td.outcome) return;
  switch (cmd.type) {
    case 'tdBuild': {
      if (canPlace(ctx, cmd.kind, cmd.x, cmd.z)) return;
      td.money -= PIECE_INFO[cmd.kind].cost;
      td.pieces.push({ id: td.nextId++, kind: cmd.kind, x: cmd.x, z: cmd.z, level: 1, nextFire: st.tick, kills: 0, damage: 0, fire: null });
      td.layout++; td.stats.built++;
      break;
    }
    case 'tdUpgrade': {
      const p = td.pieces.find((x) => x.id === cmd.id);
      if (!p || p.kind === 'wall' || p.level >= 3) return;
      const c = TOWERS[p.kind].upgrade[p.level - 1];
      if (td.money < c) return;
      td.money -= c; p.level++;
      break;
    }
    case 'tdSell': {
      const i = td.pieces.findIndex((x) => x.id === cmd.id);
      if (i < 0) return;
      td.money += sellValue(td.pieces[i]);
      td.pieces.splice(i, 1);
      td.layout++;
      break;
    }
    case 'tdNextWave': {
      if (td.nextWaveTick === null || td.wave >= td.waves) return;
      const early = Math.max(0, Math.floor((td.nextWaveTick - st.tick) / 10));
      td.money += early; td.stats.earned += early;
      startWave(ctx);
      break;
    }
  }
}

export function sellValue(p: Piece): number {
  if (p.kind === 'wall') return Math.floor(WALL_COST / 2);
  const t = TOWERS[p.kind];
  let paid = t.cost;
  for (let i = 0; i < p.level - 1; i++) paid += t.upgrade[i];
  return Math.floor(paid * 0.6);
}

// ------------------------------------------------------------------ simulation

function hurt(ctx: OutbreakCtx, zb: Zombie, dmg: number, by: Piece | null): boolean {
  if (!ctx.state.zombies.includes(zb)) return false;
  zb.hp = (zb.hp ?? 1) - dmg;
  if (by) by.damage += dmg;
  if (zb.hp > 0) return false;
  const td = ctx.state.td!;
  const spec = ZTYPES[zb.td!.type];
  killZombie(ctx, zb);
  td.money += spec.bounty; td.stats.earned += spec.bounty; td.stats.kills++;
  if (by) by.kills++;
  if (zb.td!.type === 'boss') ctx.log('game', '💀 The boss is down!', [], zb.x, zb.z);
  return true;
}

/** How far along the route a zombie is (lower = closer to the exit). */
const progress = (r: Route, w: number, zb: Zombie) => r.dist[Math.floor(zb.z) * w + Math.floor(zb.x)];

export function stepTd(ctx: OutbreakCtx) {
  const st = ctx.state, td = st.td;
  if (!td || td.outcome) return;
  const t = st.tick;
  const { w, h } = ctx.nav;
  const r = route(ctx);

  // Waves and spawning.
  if (td.nextWaveTick !== null && t >= td.nextWaveTick && td.wave < td.waves) startWave(ctx);
  while (td.queue.length && td.queue[0].at <= t && r.spawns.length) {
    const q = td.queue.shift()!;
    const spec = ZTYPES[q.type];
    const s = r.spawns[ctx.rng.int(0, r.spawns.length - 1)];
    const zb = spawnZombieAt(ctx, td.pathogen, s % w, (s / w) | 0);
    const wv = td.wave - 1;
    const hp = spec.hp * TD_DIFFICULTY[td.difficulty].hp * (1 + wv * 0.3 + wv * wv * 0.03);
    zb.hp = hp; zb.goal = null;
    zb.td = { type: q.type, maxHp: hp, burn: 0, burnUntil: 0 };
    zb.appearance = { ...zb.appearance, height: spec.size * (0.95 + ctx.rng.next() * 0.1), shirt: spec.shirt };
    zb.path = []; zb.pathIndex = 0;
  }

  // Zombies walk the route.
  const mine = st.zombies.filter((z) => z.td);
  for (const zb of mine) {
    zb.prevX = zb.x; zb.prevZ = zb.z;
    const spec = ZTYPES[zb.td!.type];
    if (zb.td!.burnUntil > t && hurt(ctx, zb, zb.td!.burn, null)) continue;
    let budget = WALK_SPEED * spec.speed * (zb.slowUntil !== undefined && zb.slowUntil > t ? 0.5 : 1);
    for (let guard = 0; guard < 4 && budget > 0; guard++) {
      const cur = Math.floor(zb.z) * w + Math.floor(zb.x);
      if (r.dist[cur] === 0) break;
      let tgt = zb.path[0];
      const ti = tgt ? tgt.z * w + tgt.x : -1;
      if (!tgt || r.dist[ti] === Infinity || r.dist[ti] >= r.dist[cur] && ti !== cur) {
        let n = nextTile(r.dist, w, h, cur);
        if (n === cur && r.dist[cur] === Infinity) {
          // Stranded (shouldn't happen): step to any reachable neighbour.
          for (const d of [1, -1, w, -w]) if (cur + d >= 0 && cur + d < r.dist.length && r.dist[cur + d] < Infinity) { n = cur + d; break; }
        }
        tgt = { x: n % w, z: (n / w) | 0 };
        zb.path = [tgt];
      }
      const tx = tgt.x + 0.5, tz = tgt.z + 0.5;
      const dx = tx - zb.x, dz = tz - zb.z, d = Math.hypot(dx, dz);
      if (d > 1e-6) zb.heading = Math.atan2(dx, dz);
      if (d <= budget) { zb.x = tx; zb.z = tz; budget -= d; zb.stride += d; zb.path = []; }
      else { zb.x += (dx / d) * budget; zb.z += (dz / d) * budget; zb.stride += budget; budget = 0; }
    }
    if (r.dist[Math.floor(zb.z) * w + Math.floor(zb.x)] === 0) {
      // Made it through.
      td.lives = Math.max(0, td.lives - spec.leak); td.stats.leaked++;
      const i = st.zombies.indexOf(zb); if (i >= 0) st.zombies.splice(i, 1);
      ctx.log('game', `💔 A ${spec.name.toLowerCase()} got through! ${td.lives} ${td.lives === 1 ? 'life' : 'lives'} left`, [], zb.x, zb.z);
    }
  }

  // Grenades in flight.
  for (const p of [...td.projectiles]) {
    if (t < p.t1) continue;
    td.projectiles.splice(td.projectiles.indexOf(p), 1);
    td.booms.push({ tick: t, x: p.x1, z: p.z1, r: p.radius });
    if (td.booms.length > 16) td.booms.shift();
    const by = td.pieces.find((x) => x.id === p.from) ?? null;
    for (const zb of st.zombies.filter((z) => z.td && Math.hypot(z.x - p.x1, z.z - p.z1) <= p.radius)) hurt(ctx, zb, p.dmg, by);
  }

  // Towers.
  const live = () => st.zombies.filter((z) => z.td);
  for (const p of td.pieces) {
    if (p.kind === 'wall' || t < p.nextFire) continue;
    const spec = TOWERS[p.kind], L = p.level - 1;
    const px = p.x + 0.5, pz = p.z + 0.5, range = spec.range[L];
    const inRange = live().filter((z) => Math.hypot(z.x - px, z.z - pz) <= range);
    if (!inRange.length) continue;
    // Target the zombie closest to the exit (classic "first").
    inRange.sort((a, b) => progress(r, w, a) - progress(r, w, b) || a.id - b.id);
    const first = inRange[0];
    p.nextFire = t + spec.reload[L];
    if (p.kind === 'flame') {
      for (const zb of inRange) { zb.td!.burn = spec.extra[L]; zb.td!.burnUntil = t + 30; hurt(ctx, zb, spec.dmg[L], p); }
      p.fire = { tick: t, x: first.x, z: first.z };
    } else if (p.kind === 'grenade') {
      const lead = GRENADE_FLIGHT;
      const tx = first.x + (first.x - first.prevX) * lead, tz = first.z + (first.z - first.prevZ) * lead;
      td.projectiles.push({ x0: px, z0: pz, x1: tx, z1: tz, t0: t, t1: t + GRENADE_FLIGHT, dmg: spec.dmg[L], radius: spec.extra[L], from: p.id });
      p.fire = { tick: t, x: tx, z: tz };
    } else if (p.kind === 'tesla') {
      const chain: Zombie[] = [first];
      while (chain.length < spec.extra[L]) {
        const last = chain[chain.length - 1];
        const next = live().filter((z) => !chain.includes(z) && Math.hypot(z.x - last.x, z.z - last.z) <= 3).sort((a, b) => Math.hypot(a.x - last.x, a.z - last.z) - Math.hypot(b.x - last.x, b.z - last.z) || a.id - b.id)[0];
        if (!next) break;
        chain.push(next);
      }
      p.fire = { tick: t, x: first.x, z: first.z, chain: chain.map((z) => ({ x: z.x, z: z.z })) };
      chain.forEach((zb, k) => hurt(ctx, zb, spec.dmg[L] * (1 - k * 0.12), p));
    } else {
      p.fire = { tick: t, x: first.x, z: first.z };
      hurt(ctx, first, spec.dmg[L], p);
    }
  }

  // End of a wave → countdown to the next; win / lose.
  if (td.lives <= 0) return finish(ctx, false);
  if (td.nextWaveTick === null && !td.queue.length && !live().length) {
    if (td.wave >= td.waves) return finish(ctx, true);
    const bonus = 15 + td.wave * 3;
    td.money += bonus; td.stats.earned += bonus;
    td.nextWaveTick = t + WAVE_GAP;
    ctx.log('game', `✅ Wave ${td.wave} cleared! +${bonus} bonus`, []);
  }
}

function finish(ctx: OutbreakCtx, won: boolean) {
  const st = ctx.state, td = st.td!;
  const share = td.lives / td.maxLives;
  const stars = won ? (share >= 0.9 ? 3 : share >= 0.5 ? 2 : 1) : 0;
  const score = td.stats.kills * 5 + td.wave * 50 + (won ? td.lives * 40 + td.money + stars * 300 + (td.difficulty === 'hard' ? 1000 : td.difficulty === 'normal' ? 500 : 0) : 0);
  td.outcome = { won, tick: st.tick, lives: td.lives, maxLives: td.maxLives, kills: td.stats.kills, wave: td.wave, waves: td.waves, stars, score };
  for (const zb of [...st.zombies]) if (zb.td) killZombie(ctx, zb);
  ctx.log('game', won ? `🏆 Victory! All ${td.waves} waves held off with ${td.lives} ${td.lives === 1 ? 'life' : 'lives'} left` : `☠ Defeat on wave ${td.wave}. Too many zombies got through.`, []);
}
