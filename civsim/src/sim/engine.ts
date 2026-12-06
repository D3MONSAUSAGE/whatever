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

export type Command = OutbreakCommand;

const MAX_EVENTS = 400;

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
    };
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
    return new Simulation(s);
  }

  toJSON(): string {
    return JSON.stringify(this.state);
  }

  private ctx(): OutbreakCtx {
    return { state: this.state, nav: this.nav, rng: this.rng, log: (k, t, a) => this.log(k, t, a), threats: this.threats };
  }

  /** Apply a god-mode command now (always between ticks) and record it. */
  dispatch(cmd: Command) {
    this.state.commandLog.push({ tick: this.state.tick, cmd });
    applyOutbreakCommand(this.ctx(), cmd);
  }

  log(kind: string, text: string, actors: number[]) {
    const ev: SimEvent = { tick: this.state.tick, kind, text, actors };
    this.state.events.push(ev);
    if (this.state.events.length > MAX_EVENTS) this.state.events.splice(0, this.state.events.length - MAX_EVENTS);
  }

  tick() {
    const ctx = this.ctx();
    const { residents } = this.state;
    this.buckets.build(residents);
    perceive(ctx, this.buckets);
    for (const r of residents) stepResident(ctx, r);
    if (this.state.zombies.length) { this.buckets.build(residents); stepZombies(ctx, this.buckets); }
    if (this.state.pathogens.length) {
      this.buckets.build(residents);
      stepDisease(ctx, this.buckets);
      stepMutation(ctx);
    }
    sampleHistory(this.state);
    this.state.tick++;
  }

  /** Stable hash of the full state, for determinism tests. */
  hash(): number { return hashString(this.toJSON()); }
}
