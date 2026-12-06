import { Simulation, type Command } from '../sim/engine';
import type { SimConfig } from '../sim/core/types';
import { TICKS_PER_SECOND, TICKS_PER_HOUR } from '../sim/core/constants';
import { hourOfDay } from '../sim/core/clock';
import { WorldRenderer } from '../render/WorldRenderer';
import { AudioEngine } from '../audio/AudioEngine';
import { formatClock } from '../sim/core/clock';
import { deleteSave, downloadFile, listSaves, readFile, readSave, writeSave, type SaveMeta } from './saves';

export interface Toast { id: number; text: string; kind: 'info' | 'error'; action?: { label: string; run: () => void } }
const AUTOSAVE_SECONDS = 60;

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
  /** Infection view: colour people by health, label buildings with who's inside. */
  infectionView = false;
  /** Pathogen the god-mode tools use. */
  activePathogen: number | null = null;
  audio = new AudioEngine();
  /** Snapshot taken just before the first disease was released (for "rewind"). */
  checkpoint: { json: string; clock: string } | null = null;
  /** Bumped whenever the Simulation object is replaced, so panels can remount. */
  generation = 0;
  toast: Toast | null = null;
  saves: SaveMeta[] = listSaves();
  private undoJson: string | null = null;
  private toastTimer = 0;
  private autosaveIn = AUTOSAVE_SECONDS;
  private saving = false;
  private queuedSave: [string, string, boolean] | null = null;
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
    this.renderer?.render(st, alpha, dt, hour, sel, this.follow, this.infectionView);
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
    if (!this.paused) {
      this.autosaveIn -= dt;
      if (this.autosaveIn <= 0) { this.autosaveIn = AUTOSAVE_SECONDS; void this.saveSlot('auto', 'Autosave', true); }
    }
    this.notifyTimer -= dt;
    if (this.notifyTimer <= 0) { this.notifyTimer = 0.2; this.notify(); }
  }

  newWorld(config: SimConfig) {
    this.replace(Simulation.create(config));
    this.checkpoint = null;
  }

  private replace(sim: Simulation) {
    this.sim = sim;
    this.selection = null; this.follow = false; this.acc = 0; this.tool = 'select'; this.activePathogen = null;
    this.generation++;
    this.autosaveIn = AUTOSAVE_SECONDS;
    this.renderer?.setWorld(this.sim.state.world);
    this.notify();
  }

  // ------------------------------------------------------------ reset / save / load

  private rememberForUndo() { this.undoJson = this.sim.toJSON(); }
  private undoAction() {
    const json = this.undoJson;
    return json ? { label: 'Undo', run: () => { this.undoJson = null; this.load(json, 'Undone'); } } : undefined;
  }

  /** Start the same town over from day 1 (same seed, size, population). */
  restart() {
    this.rememberForUndo();
    this.newWorld({ ...this.sim.state.config });
    this.showToast('Town restarted from day 1', 'info', this.undoAction());
  }

  /** Go back to the moment before the first disease was released. */
  rewind() {
    if (!this.checkpoint) return;
    this.rememberForUndo();
    const cp = this.checkpoint;
    this.replace(Simulation.fromJSON(cp.json));
    this.checkpoint = cp; // keep it so the scenario can be replayed again and again
    this.showToast(`Rewound to ${cp.clock}, before the outbreak`, 'info', this.undoAction());
  }

  /** Replace the running simulation with a saved one. Returns false if the data is bad. */
  load(json: string, label = 'Loaded'): boolean {
    let sim: Simulation;
    try { sim = Simulation.fromJSON(json); } catch (e) {
      this.showToast(`Couldn't load: ${e instanceof Error ? e.message : 'unreadable save'}`, 'error');
      return false;
    }
    this.replace(sim);
    this.checkpoint = null;
    this.showToast(`${label} — ${formatClock(sim.state.tick)}`);
    return true;
  }

  async saveSlot(slot: string, name: string, quiet = false) {
    if (this.saving) { if (!(quiet && this.queuedSave)) this.queuedSave = [slot, name, quiet]; return; }
    this.saving = true;
    try {
      const st = this.sim.state;
      let dead = 0, alive = 0;
      for (const r of st.residents) { if (r.condition === 'dead') dead++; else if (r.condition !== 'zombie') alive++; }
      await writeSave({ slot, name, seed: st.config.seed, clock: formatClock(st.tick), alive, zombies: st.zombies.length, dead }, this.sim.toJSON());
      this.saves = listSaves();
      if (!quiet) this.showToast(`Saved to "${name}"`);
    } catch (e) {
      if (!quiet) this.showToast(e instanceof Error ? e.message : 'Save failed', 'error');
    } finally {
      this.saving = false; this.notify();
      const q = this.queuedSave; this.queuedSave = null;
      if (q) void this.saveSlot(...q);
    }
  }

  async loadSlot(slot: string) {
    const meta = this.saves.find((s) => s.slot === slot);
    try {
      const json = await readSave(slot);
      if (!json) { this.showToast('That save is empty', 'error'); return; }
      this.rememberForUndo();
      if (this.load(json, `Loaded "${meta?.name ?? slot}"`) && this.toast) this.toast.action = this.undoAction();
    } catch { this.showToast('That save is damaged and could not be read', 'error'); }
  }

  removeSlot(slot: string) { deleteSave(slot); this.saves = listSaves(); this.notify(); }

  exportFile() {
    const st = this.sim.state;
    downloadFile(`civsim-${st.config.seed}-day${Math.floor(st.tick / (TICKS_PER_HOUR * 24)) + 1}.json`, this.sim.toJSON());
  }

  async importFile(file: File) {
    try {
      const json = await readFile(file);
      this.rememberForUndo();
      if (this.load(json, `Loaded ${file.name}`) && this.toast) this.toast.action = this.undoAction();
    } catch { this.showToast(`Couldn't read ${file.name}`, 'error'); }
  }

  showToast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']) {
    this.toast = { id: Date.now(), text, kind, action };
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toast = null; this.notify(); }, action ? 8000 : 3500);
    this.notify();
  }

  setSpeed(s: number) { this.speed = s; this.paused = false; this.notify(); }
  togglePause() { this.paused = !this.paused; this.notify(); }
  select(sel: Selection, follow = false) { this.selection = sel; this.follow = follow && sel?.kind === 'resident'; this.notify(); }
  setFollow(f: boolean) { this.follow = f && this.selection?.kind === 'resident'; this.notify(); }

  /** Send a god-mode command to the simulation (applied between ticks, logged). */
  dispatch(cmd: Command) {
    if (this.sim.state.pathogens.length === 0) this.checkpoint = { json: this.sim.toJSON(), clock: formatClock(this.sim.state.tick) };
    this.sim.dispatch(cmd); this.audio.click(); this.notify(); }
  setInfectionView(on: boolean) { this.infectionView = on; this.notify(); }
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
