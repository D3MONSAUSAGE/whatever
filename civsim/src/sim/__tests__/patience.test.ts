import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_HOUR } from '../core/constants';

const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };

describe('zombie patience at boarded doors', () => {
  it('a zombie camped at a boarded-up house eventually gives up and wanders off', () => {
    const s = Simulation.create({ seed: 'patience', population: 60, size: 96 });
    run(s, 16 * TICKS_PER_HOUR); // night: everyone home
    const st = s.state;
    const b = st.world.buildings.filter((x) => x.kind === 'house' && x.occupants.length >= 2)[0];
    b.barricade = 100;
    s.dispatch({ type: 'addPathogen', preset: 'zombie', traits: { mutation: 0 } });
    s.dispatch({ type: 'spawnZombies', pathogen: 0, count: 1, x: b.door.x, z: b.door.z });
    const zb = st.zombies[0];
    let gaveUp = false;
    for (let i = 0; i < 6 * TICKS_PER_HOUR && !gaveUp; i++) { s.tick(); if (zb.ignore?.building === b.id) gaveUp = true; }
    expect(gaveUp).toBe(true);
    expect(st.events.some((e) => e.text.includes(`gives up`) && e.text.includes(b.name))).toBe(true);
    // ...and doesn't come straight back to the same door.
    run(s, TICKS_PER_HOUR);
    expect(zb.siegeId === b.id).toBe(false);
  });
});

describe('food and hunger', () => {
  it('shops are restocked by morning deliveries', () => {
    const s = Simulation.create({ seed: 'deliv', population: 60, size: 96 });
    const m = s.state.world.buildings.find((b) => b.kind === 'supermarket')!;
    m.resources.food = 0;
    run(s, 24 * TICKS_PER_HOUR);
    expect(m.resources.food).toBeGreaterThan(0);
  });

  it('going hungry stops healing and wears people down', () => {
    const s = Simulation.create({ seed: 'hungry', population: 40, size: 96 });
    const st = s.state;
    for (const b of st.world.buildings) b.resources.food = 0; // a town with nothing to eat
    for (const r of st.residents) { r.needs.hunger = 90; r.needs.health = 80; }
    run(s, 4 * TICKS_PER_HOUR);
    const avg = st.residents.reduce((a, r) => a + r.needs.health, 0) / st.residents.length;
    expect(avg).toBeLessThan(80);
    expect(st.residents.every((r) => r.needs.health >= 15)).toBe(true);
  });
});
