import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { currentWeather, forecast } from '../events/weather';
import { isBurning } from '../events/fires';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../core/constants';

const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };

describe('stories, weather, fires', () => {
  it('weather forecast is seeded, varied and overridable', () => {
    const kinds = new Set(Array.from({ length: 80 }, (_, b) => forecast('harbor-1', b)));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
    expect(forecast('x', 5)).toBe(forecast('x', 5));
    const s = Simulation.create({ seed: 'wx', population: 30, size: 80 });
    s.dispatch({ type: 'weather', kind: 'storm', hours: 2 });
    expect(currentWeather(s.state)).toBe('storm');
    run(s, 2 * TICKS_PER_HOUR + 1);
    expect(s.state.weather.override === null || s.state.tick >= s.state.weather.until).toBe(true);
  });

  it('rain keeps people indoors', () => {
    const outdoors = (kind: 'clear' | 'storm') => {
      const s = Simulation.create({ seed: 'rainy', population: 80, size: 96 });
      s.dispatch({ type: 'weather', kind, hours: 30 });
      let n = 0;
      for (let i = 0; i < 6 * TICKS_PER_HOUR; i++) { s.tick(); if (i % 60 === 0) n += s.state.residents.filter((r) => r.state !== 'inside').length; }
      return n;
    };
    expect(outdoors('storm')).toBeLessThan(outdoors('clear'));
  });

  it('fires evacuate occupants, lock the building, then burn out', () => {
    const s = Simulation.create({ seed: 'fire', population: 60, size: 96 });
    run(s, 900); // evening-ish: people home
    const b = s.state.world.buildings.find((x) => x.kind === 'house' && x.occupants.length)!;
    const inside = [...b.occupants];
    s.dispatch({ type: 'fire', building: b.id });
    expect(isBurning(s.state, b.id)).toBe(true);
    expect(b.occupants.length).toBe(0);
    for (const id of inside) expect(s.state.residents[id].insideId).not.toBe(b.id);
    run(s, 200);
    expect(b.occupants.length).toBe(0); // nobody walks back into a burning house
    run(s, 8 * TICKS_PER_HOUR);
    expect(isBurning(s.state, b.id)).toBe(false);
    expect(b.accessible).toBe(true);
    expect(s.state.story.feed.some((e) => e.kind === 'fire' && e.x !== undefined)).toBe(true);
  });

  it('tells stories, tracks heroes and publishes a daily paper', () => {
    const s = Simulation.create({ seed: 'gamma', population: 120, size: 96 });
    s.dispatch({ type: 'addPathogen', preset: 'zombie' });
    s.dispatch({ type: 'spawnZombies', pathogen: 0, count: 6 });
    run(s, TICKS_PER_DAY + 2 * TICKS_PER_HOUR);
    const st = s.state;
    expect(st.story.days.length).toBeGreaterThanOrEqual(1);
    const d = st.story.days[0];
    expect(d.day).toBe(1);
    expect(d.population).toBe(120);
    expect(st.pathogens[0].patientZero).not.toBeNull();
    const stories = st.story.feed.filter((e) => e.kind === 'story');
    expect(stories.length).toBeGreaterThan(0);
    expect(new Set(stories.map((e) => e.text)).size).toBe(stories.length); // each story told once
    expect(st.events.some((e) => e.kind === 'paper')).toBe(true);
    const stopped = st.residents.reduce((n, r) => n + r.feats.stopped, 0);
    expect(stopped).toBe(st.story.totals.stopped);
    expect(st.zombies.every((z) => z.bites >= 0)).toBe(true);
  });

  it('everything stays deterministic and survives save/load', () => {
    const mk = () => {
      const s = Simulation.create({ seed: 'det', population: 70, size: 96 });
      s.dispatch({ type: 'addPathogen', preset: 'zombie' });
      s.dispatch({ type: 'spawnZombies', pathogen: 0, count: 4 });
      s.dispatch({ type: 'fire' });
      s.dispatch({ type: 'power', hours: 5 });
      s.dispatch({ type: 'weather', kind: 'fog', hours: 4 });
      return s;
    };
    const a = mk(), b = mk();
    run(a, 1500); run(b, 1500);
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.fromJSON(a.toJSON());
    run(a, 800); run(c, 800);
    expect(c.hash()).toBe(a.hash());
  });
});
