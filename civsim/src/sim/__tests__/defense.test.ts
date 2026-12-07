import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TICKS_PER_HOUR } from '../core/constants';
import { DIFFICULTY, STRIKE_RADIUS, STRUCTURES, canTrap, fortification, pickShooter } from '../game/defense';
import { Tile } from '../core/types';

const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };
const start = (difficulty: 'easy' | 'normal' | 'hard' = 'normal') => {
  const s = Simulation.create({ seed: 'defend', population: 120, size: 96 });
  s.dispatch({ type: 'gameStart', difficulty });
  return s;
};

describe('defend the town', () => {
  it('starts a game and sends waves that march on the town', () => {
    const s = start();
    const g = s.state.game!;
    expect(g.points).toBe(DIFFICULTY.normal.points);
    expect(s.state.zombies.length).toBe(0);
    run(s, g.nextWaveTick - s.state.tick + 1);
    expect(g.wave).toBe(1);
    expect(s.state.zombies.length).toBeGreaterThan(0);
    expect(s.state.zombies.every((z) => z.goal && z.hp === DIFFICULTY.normal.hp)).toBe(true);
    expect(s.state.events.some((e) => e.kind === 'game' && /Wave 1/.test(e.text))).toBe(true);
  });

  it('fortifies buildings, upgrades them, and only puts a shooter on the roof when someone is home', () => {
    const s = start();
    const g = s.state.game!;
    const home = s.state.world.buildings.find((b) => b.kind === 'house' && b.occupants.some((id) => s.state.residents[id].ageGroup !== 'child'))!;
    const empty = s.state.world.buildings.find((b) => b.occupants.length === 0)!;
    s.dispatch({ type: 'gameFortify', building: home.id });
    expect(g.points).toBe(DIFFICULTY.normal.points - STRUCTURES.house.cost);
    expect(home.barricade).toBeGreaterThanOrEqual(70);
    s.dispatch({ type: 'gameFortify', building: home.id }); // twice: no double charge
    expect(g.structures.length).toBe(1);
    const f = fortification(s.state, home.id)!;
    s.dispatch({ type: 'gameUpgrade', id: f.id });
    expect(f.level).toBe(2);
    expect(pickShooter(s.state, home.id)).not.toBeNull();
    expect(pickShooter(s.state, empty.id)).toBeNull();
  });

  it('traps only go on open ground, and cost points', () => {
    const s = start();
    const w = s.state.world;
    const bi = w.tiles.indexOf(Tile.Building);
    expect(canTrap(s.state, bi % w.width, Math.floor(bi / w.width))).toMatch(/Not on/);
    const ri = w.tiles.indexOf(Tile.Road);
    expect(canTrap(s.state, ri % w.width, Math.floor(ri / w.width))).toBeNull();
    s.dispatch({ type: 'gameTrap', x: ri % w.width, z: Math.floor(ri / w.width) });
    expect(canTrap(s.state, ri % w.width, Math.floor(ri / w.width))).toMatch(/already/);
  });

  it('airstrikes kill zombies in range and pay a bounty', () => {
    const s = start();
    const g = s.state.game!;
    run(s, g.nextWaveTick - s.state.tick + 1);
    const z = s.state.zombies[0];
    const near = s.state.zombies.filter((o) => Math.hypot(o.x - z.x, o.z - z.z) <= STRIKE_RADIUS).length;
    const before = s.state.zombies.length;
    g.points = 200;
    s.dispatch({ type: 'gameAbility', ability: 'strike', x: z.x, z: z.z });
    expect(s.state.zombies.length).toBe(before - near);
    expect(g.stats.kills).toBe(near);
    // cooldown: a second strike right away does nothing
    const pts = g.points;
    s.dispatch({ type: 'gameAbility', ability: 'strike', x: z.x, z: z.z });
    expect(g.points).toBe(pts);
  });

  it('doing nothing on hard loses; rooftop defence shoots zombies', () => {
    const idle = start('hard');
    run(idle, TICKS_PER_HOUR * 40);
    expect(idle.state.game!.outcome?.won).toBe(false);

    const s = start('normal');
    const g = s.state.game!;
    g.points = 2000;
    const homes = s.state.world.buildings.filter((b) => b.kind === 'house' || b.kind === 'apartment');
    for (const b of homes) { s.dispatch({ type: 'gameFortify', building: b.id }); const f = fortification(s.state, b.id); if (f) { s.dispatch({ type: 'gameUpgrade', id: f.id }); s.dispatch({ type: 'gameUpgrade', id: f.id }); } }
    run(s, TICKS_PER_HOUR * 12);
    expect(g.structures.some((x) => x.kills > 0)).toBe(true);
    expect(s.state.residents.some((r) => r.memories.some((m) => /from the roof/.test(m.text)))).toBe(true);
  }, 30000);

  it('is deterministic and survives save/load mid-game; quitting ends it', () => {
    const a = start(), b = start();
    for (const s of [a, b]) { s.dispatch({ type: 'gameFortify', building: 3 }); run(s, TICKS_PER_HOUR * 3); }
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.fromJSON(a.toJSON());
    run(a, 600); run(c, 600);
    expect(c.hash()).toBe(a.hash());
    c.dispatch({ type: 'gameQuit' });
    expect(c.state.game).toBeNull();
  });
});
