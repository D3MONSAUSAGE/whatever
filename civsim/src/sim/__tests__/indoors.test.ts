import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_HOUR } from '../core/constants';
import { buildingStory } from '../events/houseStory';

const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };

/** Night-time: find a home with several people in it and make one of them turn. */
function turnIndoors(seed = 'indoors') {
  const s = Simulation.create({ seed, population: 80, size: 96 });
  run(s, 16 * TICKS_PER_HOUR); // 23:00, everyone is home
  const st = s.state;
  const b = st.world.buildings.filter((x) => x.kind === 'house' && x.occupants.length >= 3).sort((a, c) => c.occupants.length - a.occupants.length)[0];
  const r = st.residents[b.occupants.find((id) => st.residents[id].ageGroup === 'adult') ?? b.occupants[0]];
  s.dispatch({ type: 'addPathogen', preset: 'zombie', traits: { mutation: 0, infectiousness: 0 } });
  s.dispatch({ type: 'infect', pathogen: 0, ids: [r.id] });
  run(s, 1);
  r.infection!.stage = 'sick'; r.needs.health = 0;
  run(s, 2);
  return { s, st, b, r };
}

describe('turning indoors', () => {
  it('the zombie stays inside the building instead of appearing on the street', () => {
    const { st, b, r } = turnIndoors();
    expect(r.condition).toBe('zombie');
    const zb = st.zombies.find((z) => z.fromResident === r.id)!;
    expect(zb.insideId).toBe(b.id);
    expect(st.events.some((e) => e.text.includes(`turned into a zombie inside ${b.name}`))).toBe(true);
    const story = buildingStory(st, b);
    expect(story.mood).toMatch(/zombie/i);
    expect(story.lines.some((l) => l.text.includes(`${r.firstName} ${r.lastName} has turned into a zombie in here`))).toBe(true);
  });

  it('people inside flee, fight or get bitten, and the zombie gets out once nobody is left', () => {
    const { s, st, b, r } = turnIndoors();
    const before = b.occupants.length;
    let sawBite = false, sawLeave = false, out = false;
    for (let i = 0; i < 3 * TICKS_PER_HOUR; i++) {
      s.tick();
      const zb = st.zombies.find((z) => z.fromResident === r.id);
      if (!zb) break; // someone stopped it
      if (b.occupants.length < before) sawLeave = true;
      if (zb.insideId == null) { out = true; break; }
    }
    const log = (st.buildingLog[b.id] ?? []).map((e) => e.text).join('\n');
    sawBite = /bites|fights|lunges/.test(log);
    expect(sawBite).toBe(true);
    expect(sawLeave || !st.zombies.some((z) => z.fromResident === r.id)).toBe(true);
    if (out) expect(log).toMatch(/stumbles out of/);
  });

  it('is deterministic and survives save/load', () => {
    const a = turnIndoors('det-in').s, b = turnIndoors('det-in').s;
    run(a, 300); run(b, 300);
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.fromJSON(a.toJSON());
    run(a, 200); run(c, 200);
    expect(c.hash()).toBe(a.hash());
  });
});
