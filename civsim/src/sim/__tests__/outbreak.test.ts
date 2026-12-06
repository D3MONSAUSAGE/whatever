import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../core/constants';

const cfg = { seed: 'outbreak-test', population: 100, size: 96 };
const count = (sim: Simulation, c: string) => sim.state.residents.filter((r) => r.condition === c).length;

function zombieRun(ticks: number) {
  const sim = Simulation.create(cfg);
  sim.dispatch({ type: 'addPathogen', preset: 'zombie' });
  sim.dispatch({ type: 'spawnZombies', pathogen: 0, count: 5 });
  for (let i = 0; i < ticks; i++) sim.tick();
  return sim;
}

describe('outbreak sandbox', () => {
  it('zombie outbreaks are deterministic and survive save/load', () => {
    const a = zombieRun(3000), b = zombieRun(3000);
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.fromJSON(a.toJSON());
    for (let i = 0; i < 1500; i++) { a.tick(); c.tick(); }
    expect(c.hash()).toBe(a.hash());
  });

  it('zombies cause fear, flight and infections; every number stays valid', () => {
    const sim = zombieRun(TICKS_PER_DAY);
    const kinds = new Set(sim.state.events.map((e) => e.kind));
    expect(kinds.has('outbreak')).toBe(true);
    expect(sim.state.pathogens[0].stats.infected).toBeGreaterThan(0);
    expect(sim.state.residents.some((r) => r.memories.some((m) => m.text.startsWith('Saw a zombie')))).toBe(true);
    for (const r of sim.state.residents) for (const v of Object.values(r.needs)) expect(Number.isFinite(v) && v >= 0 && v <= 100).toBe(true);
    for (const z of sim.state.zombies) expect(sim.nav.walkable(Math.floor(z.x), Math.floor(z.z))).toBe(true);
    expect(sim.state.history.length).toBeGreaterThan(10);
  });

  it('a mild flu spreads widely but kills few; a plague is deadlier', () => {
    const run = (preset: 'flu' | 'plague') => {
      const sim = Simulation.create(cfg);
      sim.dispatch({ type: 'addPathogen', preset });
      sim.dispatch({ type: 'infect', pathogen: 0, random: 3 });
      for (let i = 0; i < TICKS_PER_DAY * 6; i++) sim.tick();
      return sim;
    };
    const flu = run('flu'), plague = run('plague');
    expect(flu.state.pathogens[0].stats.infected).toBeGreaterThan(30);
    expect(count(flu, 'dead')).toBeLessThan(flu.state.pathogens[0].stats.infected * 0.25);
    const fatality = (s: Simulation) => s.state.pathogens[0].stats.deaths / Math.max(1, s.state.pathogens[0].stats.deaths + s.state.pathogens[0].stats.recovered);
    expect(fatality(plague)).toBeGreaterThan(fatality(flu));
    expect(count(flu, 'zombie')).toBe(0);
  }, 20000);

  it('sliders change behaviour: zero infectiousness stops person-to-person spread', () => {
    const sim = Simulation.create(cfg);
    sim.dispatch({ type: 'addPathogen', preset: 'flu', traits: { infectiousness: 0, mutation: 0 } });
    sim.dispatch({ type: 'infect', pathogen: 0, random: 3 });
    for (let i = 0; i < TICKS_PER_DAY * 3; i++) sim.tick();
    expect(sim.state.pathogens[0].stats.infected).toBe(3);
  });

  it('a cure heals the infected and turns zombies back into people', () => {
    const sim = zombieRun(TICKS_PER_HOUR * 20);
    const turned = sim.state.zombies.filter((z) => z.fromResident !== null).map((z) => z.fromResident!);
    sim.dispatch({ type: 'cure', pathogen: 0 });
    expect(sim.state.zombies.length).toBe(0);
    expect(sim.state.residents.some((r) => r.infection?.pathogen === 0)).toBe(false);
    for (const id of turned) expect(sim.state.residents[id].condition).toBe('recovered');
    for (let i = 0; i < 600; i++) sim.tick();
  });

  it('pathogens mutate over time when the mutation rate is high', () => {
    const sim = Simulation.create(cfg);
    sim.dispatch({ type: 'addPathogen', preset: 'plague', traits: { mutation: 1 } });
    sim.dispatch({ type: 'infect', pathogen: 0, random: 5 });
    for (let i = 0; i < TICKS_PER_DAY * 2; i++) sim.tick();
    expect(sim.state.pathogens[0].stats.mutations).toBeGreaterThan(0);
  });

  it('several diseases can run at once and commands are logged for replay', () => {
    const sim = Simulation.create(cfg);
    sim.dispatch({ type: 'addPathogen', preset: 'flu' });
    sim.dispatch({ type: 'addPathogen', preset: 'rage' });
    sim.dispatch({ type: 'infect', pathogen: 0, random: 4 });
    sim.dispatch({ type: 'spawnZombies', pathogen: 1, count: 2, x: 48, z: 48 });
    for (let i = 0; i < 2000; i++) sim.tick();
    expect(sim.state.pathogens.map((p) => p.name)).toEqual(['Swift Flu', 'Rage Virus']);
    expect(sim.state.commandLog.length).toBe(4);
  });
});
