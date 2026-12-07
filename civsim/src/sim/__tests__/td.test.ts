import { describe, expect, it } from 'vitest';
import { Simulation } from '../engine';
import { TOWERS, ZTYPES, type TdDifficulty } from '../game/td';

const start = (size = 80, pop = 40, difficulty: TdDifficulty = 'normal', seed = 'td-test') => {
  const s = Simulation.create({ seed, population: pop, size });
  s.dispatch({ type: 'tdStart', difficulty });
  return s;
};
const run = (s: Simulation, n: number) => { for (let i = 0; i < n; i++) s.tick(); };

describe('classic tower defence', () => {
  it('starts on every map size with a route across the map', () => {
    for (const [size, pop] of [[80, 40], [96, 80], [128, 180], [160, 350]]) {
      const s = start(size, pop);
      const td = s.state.td!;
      expect(td).toBeTruthy();
      const r = s.tdRoute()!;
      expect(r.spawns.length).toBeGreaterThan(0);
      expect(r.path.length).toBeGreaterThan(size * 0.8);
      // Everyone is locked indoors.
      expect(s.state.residents.every((x) => x.state === 'inside')).toBe(true);
    }
  });

  it('walls lengthen the route but can never seal it', () => {
    const s = start();
    const td = s.state.td!;
    td.money = 100000;
    const len0 = s.tdRoute()!.path.length;
    let sealedRefused = 0, longest = len0;
    // Keep walling the current route; every placement must leave a way through.
    for (let k = 0; k < 400; k++) {
      const path = s.tdRoute()!.path;
      const c = path[2 + ((k * 37) % Math.max(1, path.length - 4))];
      if (!c) continue;
      const why = s.tdCanPlace('wall', c.x, c.z);
      if (why === 'That would block the only way through') { sealedRefused++; continue; }
      if (why) continue;
      s.dispatch({ type: 'tdBuild', kind: 'wall', x: c.x, z: c.z });
      expect(s.tdRoute()!.spawns.length).toBeGreaterThan(0);
      longest = Math.max(longest, s.tdRoute()!.path.length);
    }
    expect(td.pieces.length).toBeGreaterThan(5);
    expect(sealedRefused).toBeGreaterThan(0);
    expect(longest).toBeGreaterThan(len0);
  });

  it('sealing a road forces a detour through other streets', () => {
    for (const [size, pop] of [[80, 40], [128, 180]]) {
      const s = start(size, pop);
      s.state.td!.money = 1e5;
      const path = s.tdRoute()!.path;
      const len0 = path.length;
      let best = len0;
      // Try a wall line across the road at several points; keep the best.
      for (const f of [0.3, 0.4, 0.5, 0.6]) {
        const c = s.tdRoute()!.path[Math.floor(len0 * f)];
        for (let dz = -4; dz <= 4; dz++) if (!s.tdCanPlace('wall', c.x, c.z + dz)) s.dispatch({ type: 'tdBuild', kind: 'wall', x: c.x, z: c.z + dz });
        best = Math.max(best, s.tdRoute()!.path.length);
      }
      expect(best).toBeGreaterThan(len0 + 10);
    }
  });

  it('walls only go on streets; towers can go off them', () => {
    const s = start();
    const w = s.state.world;
    const b = w.buildings[0];
    expect(s.tdCanPlace('wall', b.x, b.z)).toMatch(/streets/);
    expect(s.tdCanPlace('rifle', b.x, b.z)).toBeNull();
  });

  it('building costs money and selling refunds part of it', () => {
    const s = start();
    const td = s.state.td!;
    const m0 = td.money;
    const b = s.state.world.buildings[0];
    s.dispatch({ type: 'tdBuild', kind: 'rifle', x: b.x, z: b.z });
    expect(td.money).toBe(m0 - TOWERS.rifle.cost);
    const id = td.pieces[0].id;
    s.dispatch({ type: 'tdUpgrade', id });
    expect(td.pieces[0].level).toBe(2);
    s.dispatch({ type: 'tdSell', id });
    expect(td.pieces.length).toBe(0);
    expect(td.money).toBeLessThan(m0);
    expect(td.money).toBeGreaterThan(m0 - TOWERS.rifle.cost - TOWERS.rifle.upgrade[0]);
  });

  it('undefended zombies get through and cost lives', () => {
    const s = start();
    const td = s.state.td!;
    s.dispatch({ type: 'tdNextWave' });
    run(s, 1500);
    expect(td.stats.leaked).toBeGreaterThan(0);
    expect(td.lives).toBeLessThan(td.maxLives);
  });

  it('towers along the route kill zombies and earn money', () => {
    const s = start();
    const td = s.state.td!;
    td.money = 5000;
    const path = s.tdRoute()!.path;
    for (let i = 10; i < path.length - 10; i += 6) {
      const c = path[i];
      for (const [dx, dz] of [[0, 2], [0, -2], [2, 0], [-2, 0], [1, 1]]) {
        if (!s.tdCanPlace('rifle', c.x + dx, c.z + dz)) { s.dispatch({ type: 'tdBuild', kind: i % 12 ? 'rifle' : 'flame', x: c.x + dx, z: c.z + dz }); break; }
      }
    }
    const money = td.money;
    s.dispatch({ type: 'tdNextWave' });
    run(s, 1200);
    expect(td.stats.kills).toBeGreaterThan(0);
    expect(td.money).toBeGreaterThan(money);
    expect(td.pieces.some((p) => p.kills > 0)).toBe(true);
  });

  it('losing all lives ends the game; quitting cleans up', () => {
    const s = start(80, 40, 'hard');
    const td = s.state.td!;
    for (let i = 0; i < 40 && !td.outcome; i++) { s.dispatch({ type: 'tdNextWave' }); run(s, 400); }
    expect(td.outcome?.won).toBe(false);
    expect(s.state.zombies.some((z) => z.td)).toBe(false);
    s.dispatch({ type: 'tdQuit' });
    expect(s.state.td).toBeNull();
  });

  it('zombie types differ', () => {
    expect(ZTYPES.runner.speed).toBeGreaterThan(ZTYPES.walker.speed);
    expect(ZTYPES.brute.hp).toBeGreaterThan(ZTYPES.walker.hp);
    expect(ZTYPES.boss.leak).toBeGreaterThan(ZTYPES.brute.leak);
  });

  it('is deterministic and survives save/load', () => {
    const play = () => {
      const s = start(80, 40, 'normal', 'td-det');
      const path = s.tdRoute()!.path;
      const c = path[Math.floor(path.length / 2)];
      for (const [dx, dz] of [[0, 2], [2, 0], [0, -2]]) if (!s.tdCanPlace('grenade', c.x + dx, c.z + dz)) { s.dispatch({ type: 'tdBuild', kind: 'grenade', x: c.x + dx, z: c.z + dz }); break; }
      s.dispatch({ type: 'tdNextWave' });
      run(s, 400);
      return s;
    };
    const a = play(), b = play();
    expect(a.hash()).toBe(b.hash());
    const c = Simulation.fromJSON(a.toJSON());
    run(a, 300); run(c, 300);
    expect(c.hash()).toBe(a.hash());
    expect(c.state.td!.wave).toBe(a.state.td!.wave);
  });

  it('starting Defend the Town ends a tower defence game', () => {
    const s = start();
    s.dispatch({ type: 'gameStart', difficulty: 'easy' });
    expect(s.state.td).toBeNull();
    expect(s.state.game).toBeTruthy();
  });
});
