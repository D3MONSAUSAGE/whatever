import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_HOUR } from '../core/constants';
import { buildingStory } from '../events/houseStory';
import { scoreActions } from '../agents/brain';

const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };

describe('smarter residents', () => {
  // Zombies arrive mid-morning while kids are at school.
  const outbreak = () => {
    const s = Simulation.create({ seed: 'gamma', population: 120, size: 96 });
    s.dispatch({ type: 'addPathogen', preset: 'zombie' });
    s.dispatch({ type: 'spawnZombies', pathogen: 0, count: 6 });
    run(s, 26 * TICKS_PER_HOUR);
    return s;
  };
  const s = outbreak();
  const st = s.state;

  it('board up buildings, fetch their kids, warn each other and remember danger', () => {
    const boarded = st.world.buildings.filter((b) => (b.barricade ?? 0) > 0);
    expect(boarded.length).toBeGreaterThan(0);
    for (const b of boarded) expect(b.barricade!).toBeLessThanOrEqual(100);
    expect(st.events.concat(st.story.feed).some((e) => e.kind === 'family' && /picks up/.test(e.text))).toBe(true);
    expect(st.residents.some((r) => r.memories.some((m) => /came to .* to take me home/.test(m.text)))).toBe(true);
    expect(st.residents.some((r) => r.memories.some((m) => /warning about zombies|running and screaming/.test(m.text)))).toBe(true);
    for (const r of st.residents) for (const v of Object.values(r.needs)) expect(Number.isFinite(v) && v >= 0 && v <= 100).toBe(true);
  });

  it('avoid places where zombies were seen', () => {
    const fresh = Simulation.create({ seed: 'gamma', population: 120, size: 96 });
    run(fresh, 2 * TICKS_PER_HOUR); // 9:00, people are out
    const r = fresh.state.residents.find((x) => x.ageGroup === 'adult' && x.workId !== null && x.insideId !== x.workId)!;
    const wb = fresh.state.world.buildings[r.workId!];
    fresh.state.danger.push({ x: wb.door.x, z: wb.door.z, tick: fresh.state.tick });
    const ctx = (fresh as unknown as { ctx(): Parameters<typeof scoreActions>[0] }).ctx();
    const work = scoreActions(ctx, r).find((c) => c.action === 'work')!;
    expect(work.factors.some((f) => f.label.startsWith('Zombies seen near'))).toBe(true);
  });

  it('every building has a readable story', () => {
    for (const b of st.world.buildings) {
      const story = buildingStory(st, b);
      expect(story.lines.length).toBeGreaterThan(0);
      for (const l of story.lines.concat(story.away)) expect(l.text).not.toMatch(/undefined|NaN|null/);
      for (const id of b.occupants) {
        const o = st.residents[id];
        if (o.condition !== 'dead' && o.condition !== 'zombie' && b.occupants.indexOf(id) < 7) expect(story.lines.some((l) => l.who.includes(id))).toBe(true);
      }
    }
    // Break-ins and other happenings are remembered per building.
    expect(Object.values(st.buildingLog).some((l) => l.length > 0)).toBe(true);
  });

  it('stays deterministic and survives save/load, including old saves', () => {
    const a = outbreak();
    expect(a.hash()).toBe(s.hash());
    const b = Simulation.fromJSON(a.toJSON());
    run(a, 300); run(b, 300);
    expect(b.hash()).toBe(a.hash());
    const old = JSON.parse(a.toJSON());
    delete old.danger; delete old.buildingLog;
    for (const bd of old.world.buildings) delete bd.barricade;
    const c = Simulation.fromJSON(JSON.stringify(old));
    run(c, 300);
    expect(c.state.danger).toBeDefined();
  });
});
