import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { findPath } from '../nav/astar';
import { TICKS_PER_DAY } from '../core/constants';

const cfg = { seed: 'test-town', population: 60, size: 96 };

describe('world generation', () => {
  it('produces a valid, fully connected town for many seeds', () => {
    for (const seed of ['a', 'b', 'harbor', 'zombie', '12345', 'oak', 'x9', 'maple', 'civ', 'z']) {
      for (const size of [80, 96, 112]) {
        const sim = Simulation.create({ seed, population: 40, size });
        expect(sim.validation.errors, `${seed}/${size}`).toEqual([]);
      }
    }
  });

  it('same seed gives an identical world', () => {
    const a = Simulation.create(cfg), b = Simulation.create(cfg);
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.create({ ...cfg, seed: 'other' });
    expect(c.hash()).not.toBe(a.hash());
  });

  it('every resident can reach their workplace from home', () => {
    const sim = Simulation.create(cfg);
    const { buildings } = sim.state.world;
    for (const r of sim.state.residents) {
      if (r.workId === null) continue;
      const h = buildings[r.homeId].door, w = buildings[r.workId].door;
      expect(findPath(sim.nav, h.x, h.z, w.x, w.z), `${r.firstName}`).not.toBeNull();
    }
  });
});

describe('simulation determinism', () => {
  it('identical state hash after 2000 ticks', () => {
    const a = Simulation.create(cfg), b = Simulation.create(cfg);
    for (let i = 0; i < 2000; i++) { a.tick(); b.tick(); }
    expect(a.hash()).toBe(b.hash());
  });

  it('save → load → continue matches an uninterrupted run', () => {
    const a = Simulation.create(cfg);
    for (let i = 0; i < 700; i++) a.tick();
    const b = Simulation.fromJSON(a.toJSON());
    for (let i = 0; i < 700; i++) { a.tick(); b.tick(); }
    expect(b.hash()).toBe(a.hash());
  });

  it('a full day runs with residents moving, sleeping and needs in bounds', () => {
    const sim = Simulation.create({ ...cfg, population: 120 });
    const seen = new Set<string>();
    let maxWalking = 0;
    for (let i = 0; i < TICKS_PER_DAY; i++) {
      sim.tick();
      let walking = 0;
      for (const r of sim.state.residents) { seen.add(r.action); if (r.state === 'walking') walking++; }
      maxWalking = Math.max(maxWalking, walking);
    }
    for (const r of sim.state.residents) {
      for (const v of Object.values(r.needs)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(100); }
    }
    expect(seen.has('sleep')).toBe(true);
    expect(seen.has('work')).toBe(true);
    expect(seen.has('eat')).toBe(true);
    expect(maxWalking).toBeGreaterThan(5);
    expect(sim.state.events.filter((e) => e.kind === 'stuck')).toEqual([]);
  });
});

describe('speed independence & performance', () => {
  it('1× and 8× produce the identical state after the same number of ticks', async () => {
    const { advance } = await import('../../app/SimController');
    const target = 1200;
    const run = (speed: number, dt: number) => {
      const sim = Simulation.create(cfg);
      let acc = 0;
      while (sim.state.tick < target) {
        const remaining = target - sim.state.tick;
        acc = advance(() => sim.tick(), acc, dt, speed, Math.min(60, remaining)).acc;
      }
      return sim.hash();
    };
    expect(run(8, 1 / 60)).toBe(run(1, 1 / 60));
    expect(run(32, 1 / 30)).toBe(run(1, 1 / 144));
  });

  it('200 residents tick in well under a frame budget', () => {
    const sim = Simulation.create({ seed: 'perf', population: 200, size: 112 });
    expect(sim.state.residents.length).toBe(200);
    for (let i = 0; i < 300; i++) sim.tick(); // warm-up (morning commute)
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) sim.tick();
    const ms = (performance.now() - t0) / 1000;
    console.log(`avg tick with 200 residents: ${ms.toFixed(3)} ms`);
    expect(ms).toBeLessThan(2);
  });
});
