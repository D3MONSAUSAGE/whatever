import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_HOUR } from '../core/constants';
import { STAT_IDS, baseStats } from '../agents/stats';
import { buildingStory } from '../events/houseStory';
import type { Building, Resident } from '../core/types';

const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };

describe('character stats', () => {
  it('everyone gets stats in range, children are weaker than adults', () => {
    const s = Simulation.create({ seed: 'stats', population: 120, size: 96 });
    const avg = (g: string) => { const xs = s.state.residents.filter((r) => r.ageGroup === g); return xs.reduce((a, r) => a + r.stats!.physical, 0) / xs.length; };
    for (const r of s.state.residents) for (const k of STAT_IDS) { expect(r.stats![k]).toBeGreaterThanOrEqual(5); expect(r.stats![k]).toBeLessThanOrEqual(99); }
    expect(avg('adult')).toBeGreaterThan(avg('child'));
    expect(new Set(s.state.residents.map((r) => r.stats!.cooperation)).size).toBeGreaterThan(20);
    // Same seed, same people.
    const t = Simulation.create({ seed: 'stats', population: 120, size: 96 });
    expect(t.state.residents.map((r) => r.stats)).toEqual(s.state.residents.map((r) => r.stats));
  });

  it('old saves get stats when loaded', () => {
    const s = Simulation.create({ seed: 'stats', population: 40, size: 80 });
    const old = JSON.parse(s.toJSON());
    for (const r of old.residents) delete r.stats;
    delete old.knocks;
    const l = Simulation.fromJSON(JSON.stringify(old));
    expect(l.state.residents[3].stats).toEqual(baseStats(l.state.residents[3]));
    expect(l.state.knocks).toEqual([]);
  });
});

/** Put someone at a building's door with a zombie chasing them. */
function chaseToDoor(s: Simulation, pick: (b: Building, st: Simulation['state']) => Resident | undefined) {
  const st = s.state;
  s.dispatch({ type: 'addPathogen', preset: 'zombie', traits: { mutation: 0, infectiousness: 0 } });
  for (const b of st.world.buildings) {
    if (!b.occupants.some((id) => st.residents[id].ageGroup === 'adult')) continue;
    const r = pick(b, st);
    if (!r) continue;
    if (r.insideId !== null) { const ob = st.world.buildings[r.insideId]; ob.occupants.splice(ob.occupants.indexOf(r.id), 1); }
    r.insideId = null; r.state = 'walking'; r.action = 'flee'; r.targetBuilding = b.id; r.running = true;
    r.x = r.prevX = b.door.x + 0.5; r.z = r.prevZ = b.door.z + 0.5;
    r.path = [{ x: b.door.x, z: b.door.z }]; r.pathIndex = 0;
    r.nextDecisionTick = st.tick + 1000; r.frozenUntil = st.tick;
    s.dispatch({ type: 'spawnZombies', pathogen: st.pathogens.length - 1, count: 1, x: b.door.x, z: b.door.z });
    const zb = st.zombies[st.zombies.length - 1];
    zb.x = zb.prevX = b.door.x + 0.5 + 4; zb.z = zb.prevZ = b.door.z + 0.5; zb.nextThink = st.tick + 1000; zb.path = [];
    return { r, b };
  }
  throw new Error('no scene');
}

describe('the door dilemma', () => {
  it('family opens the door for their own', () => {
    const s = Simulation.create({ seed: 'doors', population: 80, size: 96 });
    run(s, 15 * TICKS_PER_HOUR); // 22:00
    const { r, b } = chaseToDoor(s, (b, st) => st.residents.find((x) => x.homeId === b.id && !b.occupants.includes(x.id) && x.condition === 'healthy')
      ?? (b.occupants.length >= 2 ? st.residents[b.occupants.find((id) => st.residents[id].homeId === b.id)!] : undefined));
    run(s, 2);
    expect(s.state.knocks.some((k) => k.resident === r.id)).toBe(true);
    expect(buildingStory(s.state, b).mood).toBe('Someone at the door!');
    run(s, 30);
    expect(s.state.knocks.length).toBe(0);
    expect(r.insideId).toBe(b.id);
    expect(s.state.events.some((e) => e.text.includes(`pulls ${r.firstName} inside`))).toBe(true);
  });

  it('selfish, frightened people keep the door shut on a stranger', () => {
    const s = Simulation.create({ seed: 'doors', population: 80, size: 96 });
    run(s, 15 * TICKS_PER_HOUR);
    const { r, b } = chaseToDoor(s, (b, st) => st.residents.find((x) => x.homeId !== b.id && x.ageGroup === 'adult' && x.insideId !== b.id && x.condition === 'healthy'
      && !b.occupants.some((id) => st.residents[id].relationships.some((rel) => rel.id === x.id))));
    for (const id of b.occupants) { const o = s.state.residents[id]; o.stats!.cooperation = 5; o.stats!.nerve = 5; }
    const coop = r.stats!.cooperation;
    run(s, 40);
    expect(r.insideId).not.toBe(b.id);
    expect(r.refused?.building).toBe(b.id);
    expect(r.stats!.cooperation).toBeLessThan(coop);
    expect(s.state.events.some((e) => e.kind === 'door' && /shut on|Nobody at/.test(e.text))).toBe(true);
    expect(r.growth!.some((g) => g.stat === 'cooperation' && g.delta < 0)).toBe(true);
  });

  it('a whole outbreak is deterministic and stats change with events', () => {
    const play = () => {
      const s = Simulation.create({ seed: 'gamma', population: 120, size: 96 });
      s.dispatch({ type: 'addPathogen', preset: 'zombie' });
      s.dispatch({ type: 'spawnZombies', pathogen: 0, count: 6 });
      run(s, 16 * TICKS_PER_HOUR);
      return s;
    };
    const a = play(), b = play();
    expect(a.hash()).toBe(b.hash());
    expect(a.state.residents.some((r) => (r.growth ?? []).length > 0)).toBe(true);
    expect(a.state.events.some((e) => /bangs on the door/.test(e.text))).toBe(true);
  });
});
