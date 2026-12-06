import { seedRng, Rng, hashString } from './core/rng';
import type { SimConfig, SimEvent, SimState } from './core/types';
import { generateWorld } from './world/generate';
import { validateWorld, type ValidationReport } from './world/validate';
import { NavGrid } from './nav/navGrid';
import { createPopulation } from './agents/population';
import { stepResident, type BrainCtx } from './agents/brain';

export type Command =
  | { type: 'noop' };

const MAX_EVENTS = 400;

/**
 * Owns the canonical SimState. Everything that changes simulation state goes
 * through tick() (and commands applied at tick boundaries). Contains no
 * rendering, DOM or wall-clock code.
 */
export class Simulation {
  state: SimState;
  nav: NavGrid;
  validation: ValidationReport;
  private rng: Rng;
  private queue: Command[] = [];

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
    const state: SimState = { version: 1, config: { ...config }, tick: 0, rng: rng.state, world, residents, events: [] };
    const sim = new Simulation(state);
    sim.log('world', `${world.buildings.length} buildings and ${residents.length} residents in a town generated from seed "${config.seed}"`, []);
    return sim;
  }

  static fromJSON(json: string): Simulation {
    return new Simulation(JSON.parse(json) as SimState);
  }

  toJSON(): string {
    return JSON.stringify(this.state);
  }

  enqueue(cmd: Command) { this.queue.push(cmd); }

  log(kind: string, text: string, actors: number[]) {
    const ev: SimEvent = { tick: this.state.tick, kind, text, actors };
    this.state.events.push(ev);
    if (this.state.events.length > MAX_EVENTS) this.state.events.splice(0, this.state.events.length - MAX_EVENTS);
  }

  tick() {
    const cmds = this.queue; this.queue = [];
    for (const c of cmds) this.apply(c);
    const ctx: BrainCtx = { state: this.state, nav: this.nav, rng: this.rng, log: (k, t, a) => this.log(k, t, a) };
    for (const r of this.state.residents) stepResident(ctx, r);
    this.state.tick++;
  }

  private apply(cmd: Command) {
    switch (cmd.type) {
      case 'noop': break;
    }
  }

  /** Stable hash of the full state, for determinism tests. */
  hash(): number { return hashString(this.toJSON()); }
}
