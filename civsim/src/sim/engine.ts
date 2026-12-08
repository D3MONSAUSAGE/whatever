import { baseStats } from './agents/stats';
import { START_HOUR, TICKS_PER_DAY, TICKS_PER_HOUR } from './core/constants';
import { stepDeliveries, stepKnocks } from './agents/brain';
import { applySurvivorCommand, isSurvivorCommand, stepSurvivor, type SurvivorCommand } from './game/survivor';
import { seedRng, Rng, hashString } from './core/rng';
import type { SimConfig, SimEvent, SimState } from './core/types';
import { generateWorld } from './world/generate';
import { validateWorld, type ValidationReport } from './world/validate';
import { NavGrid } from './nav/navGrid';
import { createPopulation } from './agents/population';
import { stepResident } from './agents/brain';
import {
  Buckets, applyOutbreakCommand, perceive, sampleHistory, stepDisease, stepMutation, stepZombies,
  type OutbreakCommand, type OutbreakCtx, type Threat,
} from './outbreak/outbreak';

import { applyWorldCommand, isWorldCommand, type WorldCommand } from './events/commands';
import { stepFires } from './events/fires';
import { isHighlight, newStoryState, stepStories } from './events/stories';
import { evacuate } from './agents/brain';
import { buildingAt } from './agents/knowledge';
import { applyGameCommand, isGameCommand, stepGame, type GameCommand } from './game/defense';
import { applyTdCommand, canPlace, isTdCommand, previewPath, route, stepTd, type PieceKind, type TdCommand } from './game/td';

export type Command = OutbreakCommand | WorldCommand | GameCommand | TdCommand | SurvivorCommand;
const MAX_FEED = 250;

const MAX_EVENTS = 400;
const MAX_BUILDING_LOG = 12;

/**
 * Owns the canonical SimState. Everything that changes simulation state goes
 * through tick() or dispatch() (god-mode commands, applied between ticks and
 * recorded for replay). Contains no rendering, DOM or wall-clock code.
 */
export class Simulation {
  state: SimState;
  nav: NavGrid;
  validation: ValidationReport;
  private rng: Rng;
  private threats = new Map<number, Threat>();
  private buckets = new Buckets();

  private constructor(state: SimState) {
    this.state = state;
    this.rng = new Rng(state.rng);
    this.nav = new NavGrid(state.world);
    this.validation = validateWorld(state.world, this.nav);
  }

  static create(config: SimConfig): Simulation {
    const rngState = seedRng(config.seed);
    const rng = new Rng(rngState);
    const world = generateWorld(config.seed, config.size, rng);
    const residents = createPopulation(world, config.population, rng);
    const state: SimState = {
      version: 2, config: { ...config }, tick: 0, rng: rng.state, world, residents, events: [],
      pathogens: [], zombies: [], nextZombieId: 0, history: [], commandLog: [], breaches: {},
      weather: { override: null, until: 0 }, power: { outUntil: -1 }, fires: [], story: newStoryState(), danger: [], buildingLog: {}, game: null, td: null, knocks: [], survivor: null,
    };
    for (const r of residents) r.stats = baseStats(r);
    const sim = new Simulation(state);
    sim.log('world', `${world.buildings.length} buildings and ${residents.length} residents in a town generated from seed "${config.seed}"`, []);
    return sim;
  }

  static fromJSON(json: string): Simulation {
    const s = JSON.parse(json) as SimState;
    if (!s || typeof s !== 'object' || !s.world || !Array.isArray(s.residents) || typeof s.tick !== 'number' || !s.config) throw new Error('This is not a CivSim save file.');
    // Migrate v1 saves (pre-outbreak).
    if ((s.version as number) < 2) {
      Object.assign(s, { version: 2, pathogens: [], zombies: [], nextZombieId: 0, history: [], commandLog: [] });
      for (const r of s.residents) Object.assign(r, { condition: 'healthy', infection: null, immune: [], running: false, fightTarget: null, lastScareTick: -99999 });
    }
    s.breaches ??= {};
    s.weather ??= { override: null, until: 0 };
    s.power ??= { outUntil: -1 };
    s.fires ??= [];
    s.story ??= newStoryState();
    s.danger ??= [];
    s.buildingLog ??= {};
    s.game ??= null;
    s.td ??= null;
    s.knocks ??= [];
    s.survivor ??= null;
    for (const r of s.residents) r.stats ??= baseStats(r);
    for (const r of s.residents) r.feats ??= { stopped: 0, held: 0, spread: 0 };
    for (const z of s.zombies) z.bites ??= 0;
    for (const p of s.pathogens) p.patientZero ??= null;
    return new Simulation(s);
  }

  toJSON(): string {
    return JSON.stringify(this.state);
  }

  private _ctx: OutbreakCtx | null = null;
  private ctx(): OutbreakCtx {
    if (this._ctx && this._ctx.state === this.state) return this._ctx;
    const ctx: OutbreakCtx = {
      state: this.state, nav: this.nav, rng: this.rng, threats: this.threats,
      log: (k, t, a, x, z) => this.log(k, t, a, x, z),
      evacuate: (r) => evacuate(ctx, r),
    };
    return (this._ctx = ctx);
  }

  /** Apply a god-mode command now (always between ticks) and record it. */
  dispatch(cmd: Command) {
    this.state.commandLog.push({ tick: this.state.tick, cmd });
    if (isSurvivorCommand(cmd)) applySurvivorCommand(this.ctx(), cmd);
    else if (isTdCommand(cmd)) applyTdCommand(this.ctx(), cmd);
    else if (isGameCommand(cmd)) applyGameCommand(this.ctx(), cmd);
    else if (isWorldCommand(cmd)) applyWorldCommand(this.ctx(), cmd);
    else applyOutbreakCommand(this.ctx(), cmd);
  }

  log(kind: string, text: string, actors: number[], x?: number, z?: number) {
    const ev: SimEvent = { tick: this.state.tick, kind, text, actors };
    let where: import('./core/types').Building | null = null;
    if (x === undefined && actors.length) {
      // Where it happened: the first actor's spot (or the building they're in).
      const r = this.state.residents[actors[0]];
      if (r) {
        where = r.state === 'inside' && r.insideId !== null ? this.state.world.buildings[r.insideId] : null;
        x = where ? where.x + where.w / 2 : r.x; z = where ? where.z + where.d / 2 : r.z;
      }
    }
    if (!where && x !== undefined && z !== undefined && kind !== 'world') where = buildingAt(this.state.world.buildings, x, z);
    if (where) {
      const bl = (this.state.buildingLog[where.id] ??= []);
      bl.push(ev);
      if (bl.length > MAX_BUILDING_LOG) bl.splice(0, bl.length - MAX_BUILDING_LOG);
    }
    if (x !== undefined && z !== undefined) { ev.x = Math.round(x * 10) / 10; ev.z = Math.round(z * 10) / 10; }
    if (isHighlight(kind, text)) {
      const feed = this.state.story.feed;
      feed.push(ev);
      if (feed.length > MAX_FEED) feed.splice(0, feed.length - MAX_FEED);
    }
    this.state.events.push(ev);
    if (this.state.events.length > MAX_EVENTS) this.state.events.splice(0, this.state.events.length - MAX_EVENTS);
  }

  tick() {
    if (this.state.survivor?.pending) return; // the world waits for the player's decision
    const ctx = this.ctx();
    const { residents } = this.state;
    this.buckets.build(residents);
    perceive(ctx, this.buckets);
    if (this.state.survivor) stepSurvivor(ctx);
    if (this.state.knocks.length) stepKnocks(ctx);
    if ((this.state.tick + START_HOUR * TICKS_PER_HOUR) % TICKS_PER_DAY === 5 * TICKS_PER_HOUR) stepDeliveries(ctx);
    for (const r of residents) stepResident(ctx, r);
    if (this.state.zombies.length) { this.buckets.build(residents); stepZombies(ctx, this.buckets); }
    if (this.state.pathogens.length) {
      this.buckets.build(residents);
      stepDisease(ctx, this.buckets);
      stepMutation(ctx);
    }
    stepFires(ctx);
    stepGame(ctx);
    stepTd(ctx);
    stepStories(ctx);
    sampleHistory(this.state);
    this.state.tick++;
  }

  /** Tower defence: why a piece can't be placed here (null = OK). */
  tdCanPlace(kind: PieceKind, x: number, z: number): string | null { return canPlace(this.ctx(), kind, x, z); }
  /** Tower defence: the route zombies will take, plus entrance and exit tiles (tile indices). */
  tdRoute(): { path: { x: number; z: number }[]; spawns: number[]; exits: number[]; layout: number } | null {
    if (!this.state.td) return null;
    const r = route(this.ctx());
    return { path: previewPath(this.ctx()), spawns: r.spawns, exits: r.exits, layout: this.state.td.layout };
  }

  /** Stable hash of the full state, for determinism tests. */
  hash(): number { return hashString(this.toJSON()); }
}
