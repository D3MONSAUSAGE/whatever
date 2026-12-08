import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_HOUR } from '../core/constants';
import type { SurvivorSetup } from '../game/survivor';

const setup = (o: Partial<SurvivorSetup> = {}): SurvivorSetup => ({
  name: 'Robin', age: 34, household: 'family', background: 'cop', flaw: 'none', difficulty: 'overrun',
  stats: { cooperation: 60, valor: 70, physical: 60, wits: 40, nerve: 50 }, ...o,
});

/** Play with a bot that always takes the n-th open option. */
function play(seed: string, hours: number, pickIdx = 1) {
  const s = Simulation.create({ seed, population: 80, size: 96 });
  s.dispatch({ type: 'svStart', setup: setup() });
  const st = s.state;
  let k = 0;
  const kinds = new Set<string>();
  for (let i = 0; i < hours * TICKS_PER_HOUR && !st.survivor!.outcome; i++) {
    s.tick();
    const p = st.survivor!.pending;
    if (p) {
      kinds.add(p.kind);
      const open = p.options.filter((o) => !o.locked);
      s.dispatch({ type: 'svChoose', option: open[(k++ * pickIdx) % open.length].id });
    }
  }
  return { s, st, kinds };
}

describe('survivor mode', () => {
  it('turns one resident into your character, with their household as family', () => {
    const s = Simulation.create({ seed: 'sv-start', population: 80, size: 96 });
    s.dispatch({ type: 'svStart', setup: setup({ name: 'Zora', age: 41 }) });
    const sv = s.state.survivor!;
    const me = s.state.residents[sv.playerId];
    expect(me.firstName).toBe('Zora');
    expect(me.age).toBe(41);
    expect(me.occupation).toBe('Police Officer');
    expect(me.stats).toEqual(setup().stats);
    expect(sv.family.length).toBeGreaterThan(0);
    expect(sv.family.every((id) => s.state.residents[id].homeId === me.homeId)).toBe(true);
  });

  it('stops the world while a choice is waiting, and choices change it', () => {
    const { s, st, kinds } = play('sv-play', 30);
    expect(kinds.size).toBeGreaterThanOrEqual(3);
    expect(st.survivor!.journal.length).toBeGreaterThan(3);
    // Force a decision to be pending: ticks must not advance time.
    if (!st.survivor!.outcome) {
      st.survivor!.pending = { id: 999, kind: 'alarm', tick: st.tick, icon: '', title: 't', text: '', options: [{ id: 'police', icon: '', label: '', detail: '' }], data: {} };
      const t = st.tick;
      for (let i = 0; i < 50; i++) s.tick();
      expect(st.tick).toBe(t);
      s.dispatch({ type: 'svChoose', option: 'police' });
      s.tick();
      expect(st.tick).toBe(t + 1);
    }
  });

  it('locked options cannot be picked', () => {
    const s = Simulation.create({ seed: 'sv-lock', population: 60, size: 96 });
    s.dispatch({ type: 'svStart', setup: setup() });
    const sv = s.state.survivor!;
    sv.pending = { id: 1, kind: 'alarm', tick: 0, icon: '', title: 't', text: '', options: [{ id: 'police', icon: '', label: '', detail: '', locked: 'no' }], data: {} };
    s.dispatch({ type: 'svChoose', option: 'police' });
    expect(sv.pending).not.toBeNull();
  });

  it('every story ends, with a score', () => {
    const { st } = play('sv-end', 80);
    const o = st.survivor!.outcome!;
    expect(o).toBeTruthy();
    expect(['died', 'turned', 'walked', 'rescued', 'cleared']).toContain(o.ending);
    expect(o.score).toBeGreaterThanOrEqual(0);
  });

  it('replays exactly and survives save/load mid-game', () => {
    const a = play('sv-det', 14).s, b = play('sv-det', 14).s;
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.fromJSON(a.toJSON());
    for (let i = 0; i < 400; i++) { a.tick(); c.tick(); if (a.state.survivor?.pending) { a.dispatch({ type: 'svChoose', option: a.state.survivor.pending.options.find((o) => !o.locked)!.id }); c.dispatch({ type: 'svChoose', option: c.state.survivor!.pending!.options.find((o) => !o.locked)!.id }); } }
    expect(c.hash()).toBe(a.hash());
  });
});
