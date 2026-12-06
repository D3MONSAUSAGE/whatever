import { Simulation, type Command } from '../sim/engine';
import type { SimConfig } from '../sim/core/types';
import { TICKS_PER_SECOND, TICKS_PER_HOUR } from '../sim/core/constants';
import { hourOfDay } from '../sim/core/clock';
import { WorldRenderer } from '../render/WorldRenderer';
import { AudioEngine } from '../audio/AudioEngine';

export type Selection = { kind: 'resident' | 'building'; id: number } | null;
export type Tool = 'select' | 'infect' | 'zombie';

export const SPEEDS = [1, 2, 4, 8, 16, 32] as const;
const MAX_TICKS_PER_FRAME = 60;

/**
 * Pure fixed-step advance: converts real elapsed time into whole ticks.
 * Returns the new accumulator and the number of ticks run. Speed only scales
 * how many ticks run; each tick is identical regardless of speed.
 */
export function advance(tick: () => void, acc: number, dt: number, speed: number, maxTicks = MAX_TICKS_PER_FRAME): { acc: number; ticks: number } {
  acc += dt * TICKS_PER_SECOND * speed;
  let n = 0;
  while (acc >= 1 && n < maxTicks) { tick(); acc -= 1; n++; }
  if (n === maxTicks) acc = Math.min(acc, 1); // drop backlog rather than spiral
  return { acc, ticks: n };
}

/**
 * Owns the Simulation and the render loop. Speed only changes how many fixed
 * ticks run per real second, never the tick itself, so behaviour is identical
 * at every speed. The renderer receives the leftover fraction for interpolation.
 */
export class SimController {
  sim: Simulation;
  renderer: WorldRenderer | null = null;
  speed = 1;
  paused = false;
  selection: Selection = null;
  follow = false;
  tool: Tool = 'select';
  /** Pathogen the god-mode tools use. */
  activePathogen: number | null = null;
  audio = new AudioEngine();
  perf = { tickMs: 0, fps: 0, drawCalls: 0, triangles: 0 };
  private acc = 0;
  private last = 0;
  private raf = 0;
  private version = 0;
  private listeners = new Set<() => void>();
  private notifyTimer = 0;

  constructor(config: SimConfig) {
    this.sim = Simulation.create(config);
  }

  attach(container: HTMLElement) {
    this.renderer = new WorldRenderer(container);
    this.renderer.setWorld(this.sim.state.world);
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(Math.min(0.1, (now - this.last) / 1000));
      this.last = now;
    };
    this.raf = requestAnimationFrame(loop);
  }

  detach() {
    cancelAnimationFrame(this.raf);
    this.renderer?.dispose();
    this.renderer = null;
  }

  private frame(dt: number) {
    if (!this.paused) {
      const t0 = performance.now();
      const res = advance(() => this.sim.tick(), this.acc, dt, this.speed);
      this.acc = res.acc;
      const n = res.ticks;
      if (n) this.perf.tickMs = this.perf.tickMs * 0.9 + ((performance.now() - t0) / n) * 0.1;
    }
    const alpha = this.paused ? 1 : Math.min(1, this.acc);
    const st = this.sim.state;
    const hour = hourOfDay(st.tick) + (this.paused ? 0 : alpha / TICKS_PER_HOUR);
    const sel = this.selection?.kind === 'resident' ? this.selection.id : null;
    this.renderer?.render(st, alpha, dt, hour, sel, this.follow);
    const rd = this.renderer;
    if (rd && this.audio.started) {
      const fr = sel !== null && this.follow ? st.residents[sel] : undefined;
      this.audio.update({
        state: st, dt, hour, night: rd.night, paused: this.paused, speed: this.speed,
        listener: { camera: rd.camera, target: rd.rig.controls.target },
        position: (id) => rd.residentPosition(id, st),
        followFear: fr && fr.condition !== 'dead' && fr.condition !== 'zombie' ? fr.needs.fear : null,
      });
    }
    if (this.renderer) Object.assign(this.perf, { fps: this.renderer.stats.fps, drawCalls: this.renderer.stats.drawCalls, triangles: this.renderer.stats.triangles });
    this.notifyTimer -= dt;
    if (this.notifyTimer <= 0) { this.notifyTimer = 0.2; this.notify(); }
  }

  newWorld(config: SimConfig) {
    this.sim = Simulation.create(config);
    this.selection = null; this.follow = false; this.acc = 0; this.tool = 'select'; this.activePathogen = null;
    this.renderer?.setWorld(this.sim.state.world);
    this.notify();
  }

  setSpeed(s: number) { this.speed = s; this.paused = false; this.notify(); }
  togglePause() { this.paused = !this.paused; this.notify(); }
  select(sel: Selection, follow = false) { this.selection = sel; this.follow = follow && sel?.kind === 'resident'; this.notify(); }
  setFollow(f: boolean) { this.follow = f && this.selection?.kind === 'resident'; this.notify(); }

  /** Send a god-mode command to the simulation (applied between ticks, logged). */
  dispatch(cmd: Command) { this.sim.dispatch(cmd); this.audio.click(); this.notify(); }
  setTool(t: Tool) { this.tool = t; this.notify(); }
  setActivePathogen(id: number | null) { this.activePathogen = id; this.notify(); }

  /** Handle a click on the canvas: tools first, then residents over buildings. */
  click(clientX: number, clientY: number, dbl = false) {
    if (!this.renderer) return;
    const pid = this.activePathogen;
    if (this.tool === 'zombie' && pid !== null) {
      const t = this.renderer.pickTile(clientX, clientY);
      if (t) this.dispatch({ type: 'spawnZombies', pathogen: pid, count: 1, x: t.x, z: t.z });
      return;
    }
    const r = this.renderer.pickResident(clientX, clientY);
    if (this.tool === 'infect' && pid !== null) {
      if (r !== null && r >= 0) this.dispatch({ type: 'infect', pathogen: pid, ids: [r] });
      return;
    }
    if (r !== null && r >= 0) { this.select({ kind: 'resident', id: r }, dbl || this.follow); return; }
    const b = this.renderer.pickBuilding(clientX, clientY);
    if (b !== null) { this.select({ kind: 'building', id: b }); return; }
    this.select(null);
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  notify() { this.version++; for (const l of this.listeners) l(); }
}
