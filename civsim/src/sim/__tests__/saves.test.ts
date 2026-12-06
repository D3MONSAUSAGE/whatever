import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { deleteSave, listSaves, readSave, writeSave } from '../../app/saves';

describe('save slots', () => {
  it('round-trips a town mid-outbreak through compressed storage and resumes identically', async () => {
    const a = Simulation.create({ seed: 'save-test', population: 60, size: 96 });
    for (let i = 0; i < 400; i++) a.tick();
    a.dispatch({ type: 'addPathogen', preset: 'zombie' });
    a.dispatch({ type: 'spawnZombies', pathogen: 0, count: 3 });
    for (let i = 0; i < 300; i++) a.tick();
    const json = a.toJSON();
    const meta = await writeSave({ slot: 't1', name: 'Test', seed: 'save-test', clock: 'x', alive: 1, zombies: 3, dead: 0 }, json);
    expect(meta.bytes).toBeLessThan(json.length / 4); // compressed
    expect(listSaves().map((s) => s.slot)).toContain('t1');
    const back = await readSave('t1');
    expect(back).toBe(json);
    const b = Simulation.fromJSON(back!);
    for (let i = 0; i < 500; i++) { a.tick(); b.tick(); }
    expect(b.hash()).toBe(a.hash());
    deleteSave('t1');
    expect(await readSave('t1')).toBeNull();
  });

  it('loads older saves that predate break-in tracking', () => {
    const a = Simulation.create({ seed: 'old', population: 20, size: 80 });
    const st = JSON.parse(a.toJSON()); delete st.breaches;
    const b = Simulation.fromJSON(JSON.stringify(st));
    expect(b.state.breaches).toEqual({});
    for (let i = 0; i < 50; i++) b.tick();
  });

  it('rejects files that are not saves', () => {
    expect(() => Simulation.fromJSON('{"hello":1}')).toThrow(/not a CivSim save/);
    expect(() => Simulation.fromJSON('not json')).toThrow();
  });
});
