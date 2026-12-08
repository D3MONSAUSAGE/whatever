import { Simulation, type Command } from '../sim/engine';
import type { SimConfig } from '../sim/core/types';
import { TICKS_PER_SECOND, TICKS_PER_HOUR } from '../sim/core/constants';
import { hourOfDay } from '../sim/core/clock';
import { WorldRenderer } from '../render/WorldRenderer';
import { AudioEngine } from '../audio/AudioEngine';
import { formatClock } from '../sim/core/clock';
import * as THREE from 'three';
import type { SimEvent } from '../sim/core/types';
import { ABILITIES, STRIKE_RADIUS, canTrap, fortification, roofRange, trapRadius, type Difficulty } from '../sim/game/defense';
import type { PresetId } from '../sim/core/types';
import { type PieceKind, type TdDifficulty } from '../sim/game/td';
import type { SurvivorSetup, SvOrder } from '../sim/game/survivor';
import { deleteSave, downloadFile, listSaves, readFile, readSave, writeSave, type SaveMeta } from './saves';

export interface Toast { id: number; text: string; kind: 'info' | 'error'; action?: { label: string; run: () => void } }
const AUTOSAVE_SECONDS = 60;

export type Selection = { kind: 'resident' | 'building' | 'zombie' | 'piece'; id: number } | null;

/**
 * Render key for something that walks: residents (and the zombies they turned
 * into) use their resident id; zombies from out of town use -(zombie id + 1).
 */
export function selectionKey(sel: Selection, st: import('../sim/core/types').SimState): number | null {
  if (!sel || sel.kind === 'building' || sel.kind === 'piece') return null;
  if (sel.kind === 'resident') return sel.id;
  const zb = st.zombies.find((z) => z.id === sel.id);
  return zb && zb.fromResident !== null ? zb.fromResident : -(sel.id + 1);
}
export type Tool = 'select' | 'infect' | 'zombie' | 'fire' | 'fortify' | 'trap' | 'arm' | 'supplies' | 'strike' | PieceKind;
export const TD_TOOLS: readonly PieceKind[] = ['wall', 'rifle', 'flame', 'grenade', 'sniper', 'tesla'];
export const isTdTool = (t: Tool): t is PieceKind => (TD_TOOLS as readonly string[]).includes(t);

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
  /** Cinematic auto-camera. */
  director = false;
  directorShot: { text: string; tick: number } | null = null;
  /** Newspaper the UI should offer/open (day number). */
  paperDay: number | null = null;
  private directorTimer = 0;
  private directorFollow: number | null = null;
  private directorSeen = new Set<SimEvent>();
  private lastPaperEvent: SimEvent | null = null;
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
    this.watchSelection();
    this.watchGame();
    this.watchSurvivor();
    const sel = selectionKey(this.selection, st);
    if (this.renderer) {
      this.renderer.selectedBuilding = this.selection?.kind === 'building' ? this.selection.id : null;
      this.renderer.selectedPiece = this.selection?.kind === 'piece' ? this.selection.id : null;
      this.syncRoute();
    }
    if (this.director && this.renderer) this.directorStep(dt);
    this.watchPapers();
    this.renderer?.render(st, alpha, dt, hour, sel, this.follow, this.infectionView, this.director ? this.directorFollow : null, this.paused);
    const rd = this.renderer;
    if (rd && this.audio.started) {
      const fr = sel !== null && sel >= 0 && this.follow ? st.residents[sel] : undefined;
      this.audio.update({
        state: st, dt, hour, night: rd.night, paused: this.paused, speed: this.speed,
        listener: { camera: rd.camera, target: rd.rig.controls.target },
        position: (id) => rd.residentPosition(id, st),
        followFear: fr && fr.condition !== 'dead' && fr.condition !== 'zombie' ? fr.needs.fear : null,
        rain: rd.weather.rain, strikes: rd.weather.strikes,
        shots: [...rd.defense.newShots, ...rd.td.newShots], booms: [...rd.defense.newBooms, ...rd.td.newBooms],
        zaps: rd.td.newZaps, flames: rd.td.newFlames,
        fires: st.fires.filter((x) => !x.out).map((x) => { const b = st.world.buildings[x.building]; return new THREE.Vector3(b.x + b.w / 2 - st.world.width / 2, 2, b.z + b.d / 2 - st.world.height / 2); }),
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
    this.lastPaperEvent = null; this.paperDay = null; this.directorFollow = null; this.directorShot = null;
    this.selection = null; this.follow = false; this.acc = 0; this.tool = 'select'; this.activePathogen = null;
    this.generation++;
    this.autosaveIn = AUTOSAVE_SECONDS;
    this.renderer?.setWorld(this.sim.state.world);
    this.routeKey = '';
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
  select(sel: Selection, follow = false) {
    // A turned resident and their zombie are the same figure: select by resident so the story carries on.
    if (sel?.kind === 'zombie') {
      const zid = sel.id;
      const zb = this.sim.state.zombies.find((z) => z.id === zid);
      if (zb && zb.fromResident !== null) sel = { kind: 'resident', id: zb.fromResident };
    }
    this.selection = sel;
    this.follow = follow && !!sel && (sel.kind === 'resident' || sel.kind === 'zombie');
    this.watched = sel && sel.kind === 'resident' ? { id: sel.id, condition: this.sim.state.residents[sel.id]?.condition, inside: this.sim.state.residents[sel.id]?.insideId ?? null } : null;
    this.notify();
  }
  setFollow(f: boolean) { this.follow = f && !!this.selection && (this.selection.kind === 'resident' || this.selection.kind === 'zombie'); this.notify(); }

  /** Last known state of the selected resident, to announce changes (turned, died, went inside). */
  private watched: { id: number; condition: string | undefined; inside: number | null } | null = null;

  /** Keep the selection valid and tell the player when the person they're watching changes. */
  private watchSelection() {
    const sel = this.selection;
    if (!sel) return;
    const st = this.sim.state;
    if (sel.kind === 'piece') {
      if (!st.td?.pieces.some((p) => p.id === sel.id)) { this.selection = null; this.notify(); }
      return;
    }
    if (sel.kind === 'zombie') {
      if (!st.zombies.some((z) => z.id === sel.id)) {
        this.selection = null; this.follow = false;
        this.showToast('🛡 The zombie you were watching has been stopped');
        this.notify();
      }
      return;
    }
    if (sel.kind !== 'resident' || !this.watched || this.watched.id !== sel.id) return;
    const r = st.residents[sel.id];
    if (!r) return;
    const w = this.watched;
    if (w.condition !== r.condition) {
      const name = `${r.firstName} ${r.lastName}`;
      if (r.condition === 'zombie') this.showToast(`🧟 ${name} has turned into a zombie!${this.follow ? ' Still following.' : ''}`);
      else if (r.condition === 'dead') { this.showToast(`🕯 ${name} has died`); this.follow = false; }
      else if (r.condition === 'sick') this.showToast(`🤒 ${name} is showing symptoms`);
      else if (r.condition === 'incubating') this.showToast(`🦠 ${name} has been infected (they don't know it yet)`);
      w.condition = r.condition;
      this.notify();
    }
    const inside = r.state === 'inside' ? r.insideId : null;
    if (w.inside !== inside) {
      if (inside !== null && this.follow) this.showToast(`🏠 ${r.firstName} went inside ${st.world.buildings[inside].name}. The camera waits at the door.`);
      w.inside = inside;
    }
  }

  /** Send a god-mode command to the simulation (applied between ticks, logged). */
  dispatch(cmd: Command) {
    if (this.sim.state.pathogens.length === 0) this.checkpoint = { json: this.sim.toJSON(), clock: formatClock(this.sim.state.tick) };
    this.sim.dispatch(cmd); this.audio.click(); this.notify(); }
  // ------------------------------------------------------------ stories & director

  /** Fly the camera to a tile position; optionally follow a resident once there. */
  jumpTo(x: number, z: number, followId: number | null = null) {
    const rd = this.renderer;
    if (!rd) return;
    const W = this.sim.state.world.width, H = this.sim.state.world.height;
    this.setDirector(false);
    rd.rig.flyTo(new THREE.Vector3(x - W / 2, 0.3, z - H / 2), 24);
    if (followId !== null) {
      const r = this.sim.state.residents[followId];
      if (r) this.select({ kind: 'resident', id: followId }, r.condition !== 'dead');
    }
  }

  /** Select a zombie and keep the camera on it. */
  followZombie(id: number) {
    const zb = this.sim.state.zombies.find((z) => z.id === id);
    if (!zb) return;
    this.jumpTo(zb.x, zb.z);
    this.select({ kind: 'zombie', id }, true);
  }

  setDirector(on: boolean) {
    if (this.director === on) return;
    this.director = on;
    this.directorTimer = 0;
    this.directorFollow = null;
    if (this.renderer) {
      this.renderer.rig.autoOrbit = on;
      this.renderer.rig.onUserInput = on ? () => { this.setDirector(false); this.showToast('🎬 Director off: you have the camera'); } : null;
    }
    if (on) { this.follow = false; this.directorShot = null; this.selection = null; this.tool = 'select'; }
    this.notify();
  }

  /** Pick something interesting to look at every few seconds. */
  private directorStep(dt: number) {
    const rd = this.renderer!;
    this.directorTimer -= dt;
    const st = this.sim.state;
    if (this.directorFollow !== null) {
      const k = this.directorFollow;
      const ok = k < 0 ? st.zombies.some((z) => z.id === -k - 1) : (() => { const r = st.residents[k]; return !!r && r.condition !== 'dead' && (r.condition === 'zombie' || r.state !== 'inside'); })();
      if (!ok) this.directorFollow = null;
    }
    if (this.directorTimer > 0 || rd.rig.flying) return;
    const W = st.world.width, H = st.world.height;
    const recent = st.story.feed.filter((e) => e.x !== undefined && st.tick - e.tick < 900 && !this.directorSeen.has(e));
    const score = (e: SimEvent) => (e.kind === 'story' ? 6 : e.kind === 'fire' ? 5 : /broke into/.test(e.text) ? 5 : /turned into|stopped/.test(e.text) ? 4 : 2) - (st.tick - e.tick) / 400;
    recent.sort((a, b) => score(b) - score(a));
    let shot: { x: number; z: number; text: string; follow: number | null; dist: number } | null = null;
    const ev = recent[0];
    if (ev) {
      this.directorSeen.add(ev);
      if (this.directorSeen.size > 400) this.directorSeen = new Set([...this.directorSeen].slice(-200));
      const actor = ev.actors[0] !== undefined ? st.residents[ev.actors[0]] : undefined;
      const followable = actor && actor.condition !== 'dead' && actor.condition !== 'zombie' && actor.state !== 'inside';
      shot = { x: ev.x!, z: ev.z!, text: ev.text, follow: followable ? actor!.id : null, dist: 20 + Math.random() * 10 };
    } else {
      const burning = st.fires.find((f) => !f.out);
      const chase = st.zombies.find((z) => z.targetId !== null);
      if (burning && Math.random() < 0.6) {
        const b = st.world.buildings[burning.building];
        shot = { x: b.x + b.w / 2, z: b.z + b.d / 2, text: `Fire at ${b.name}`, follow: null, dist: 26 };
      } else if (chase && Math.random() < 0.7) {
        const r = st.residents[chase.targetId!];
        const was = chase.fromResident !== null ? st.residents[chase.fromResident] : null;
        const zkey = chase.fromResident ?? -(chase.id + 1);
        if (Math.random() < 0.4 || !r || r.state === 'inside') shot = { x: chase.x, z: chase.z, text: `${was ? `The zombie that was ${was.firstName}` : 'A zombie'} hunts ${r ? r.firstName : 'someone'}`, follow: zkey, dist: 17 };
        else shot = { x: chase.x, z: chase.z, text: `${r.firstName} ${r.lastName} is being chased`, follow: r.id, dist: 18 };
      } else {
        const out = st.residents.filter((r) => r.state !== 'inside' && r.condition !== 'dead' && r.condition !== 'zombie');
        const r = out.length ? out[Math.floor(Math.random() * out.length)] : null;
        if (r && Math.random() < 0.6) shot = { x: r.x, z: r.z, text: `${r.firstName} ${r.lastName}, out and about`, follow: r.id, dist: 16 + Math.random() * 8 };
        else shot = { x: W / 2 + (Math.random() - 0.5) * W * 0.4, z: H / 2 + (Math.random() - 0.5) * H * 0.4, text: 'Over the town', follow: null, dist: 55 + Math.random() * 25 };
      }
    }
    this.directorFollow = shot.follow;
    this.directorShot = { text: shot.text, tick: st.tick };
    rd.rig.flyTo(new THREE.Vector3(shot.x - W / 2, 0.3, shot.z - H / 2), shot.dist, (Math.random() - 0.5) * 1.6, 2.2);
    this.directorTimer = 7 + Math.random() * 5;
  }

  /** Notice when a newspaper is published. */
  private watchPapers() {
    const evs = this.sim.state.events;
    const last = evs[evs.length - 1];
    if (!last || last === this.lastPaperEvent) return;
    for (let i = evs.length - 1; i >= 0 && evs[i] !== this.lastPaperEvent; i--) {
      if (evs[i].kind === 'paper') {
        const day = this.sim.state.story.days[this.sim.state.story.days.length - 1]?.day ?? null;
        if (day !== null && this.lastPaperEvent !== null) {
          this.showToast(evs[i].text, 'info', { label: 'Read it', run: () => { this.paperDay = day; this.notify(); } });
        }
        break;
      }
    }
    this.lastPaperEvent = last;
  }

  setInfectionView(on: boolean) { this.infectionView = on; this.notify(); }
  setTool(t: Tool) {
    this.tool = t;
    if (this.renderer) {
      this.renderer.preview = null; this.renderer.tdGhost = null;
      // While building, a left-drag paints walls instead of turning the camera.
      this.renderer.rig.controls.mouseButtons.LEFT = isTdTool(t) ? null as unknown as THREE.MOUSE : THREE.MOUSE.ROTATE;
    }
    this.notify();
  }

  // ------------------------------------------------------------ defend the town

  /** Set when a game ends, so the UI can show the result. */
  gameOverSeen: number | null = null;
  showGameOver = false;

  /** Start a Defend-the-Town game on a fresh copy of this town (or a brand-new one). */
  startDefense(difficulty: Difficulty, threat: PresetId = 'zombie', newTown = false, size?: { size: number; population: number }) {
    this.rememberForUndo();
    const cfg = { ...this.sim.state.config, ...size };
    if (newTown) cfg.seed = `town-${Math.floor(Math.random() * 1e6)}`;
    this.setDirector(false);
    this.newWorld(cfg);
    this.sim.dispatch({ type: 'gameStart', difficulty, threat });
    this.checkpoint = null;
    this.gameOverSeen = null; this.showGameOver = false;
    this.paused = false; this.speed = 1;
    this.notify();
  }

  quitDefense() { this.sim.dispatch({ type: 'gameQuit' }); this.setTool('select'); this.showGameOver = false; this.notify(); }

  private watchGame() {
    const td = this.sim.state.td;
    if (td?.outcome && this.gameOverSeen !== td.outcome.tick) {
      this.gameOverSeen = td.outcome.tick;
      this.showGameOver = true;
      this.setTool('select');
      try {
        const key = `civsim.tdbest.${td.difficulty}`;
        if (td.outcome.won && td.outcome.score > Number(localStorage.getItem(key) ?? 0)) localStorage.setItem(key, String(td.outcome.score));
      } catch { /* storage unavailable */ }
      return;
    }
    const g = this.sim.state.game;
    if (!g?.outcome || this.gameOverSeen === g.outcome.tick) return;
    this.gameOverSeen = g.outcome.tick;
    this.showGameOver = true;
    this.tool = 'select';
    try {
      const key = `civsim.best.${g.difficulty}`;
      const best = Number(localStorage.getItem(key) ?? 0);
      if (g.outcome.won && g.outcome.score > best) localStorage.setItem(key, String(g.outcome.score));
    } catch { /* storage unavailable */ }
    this.notify();
  }

  // ------------------------------------------------------------ survivor mode

  /** Choices run on a countdown instead of waiting. */
  pressure = false;
  showSvEnd = false;
  /** The last character played, for "Play again". */
  lastSv: { setup: SurvivorSetup; size: { size: number; population: number } } | null = null;
  private svSeenChoice = -1;
  private svSeenEnd = -1;
  /** When (wall clock, ms) the current choice appeared, for the pressure timer. */
  choiceShownAt = 0;

  startSurvivor(setup: SurvivorSetup, size?: { size: number; population: number }, newTown = false, pressure = false) {
    this.rememberForUndo();
    const cfg = { ...this.sim.state.config, ...size };
    if (newTown) cfg.seed = `town-${Math.floor(Math.random() * 1e6)}`;
    this.setDirector(false);
    this.newWorld(cfg);
    this.sim.dispatch({ type: 'svStart', setup });
    this.lastSv = { setup, size: { size: cfg.size, population: cfg.population } };
    this.checkpoint = null;
    this.pressure = pressure;
    this.showSvEnd = false; this.svSeenEnd = -1; this.svSeenChoice = -1;
    this.paused = false; this.speed = 1;
    const sv = this.sim.state.survivor;
    if (sv) {
      const me = this.sim.state.residents[sv.playerId];
      const b = this.sim.state.world.buildings[me.homeId];
      this.jumpTo(b.door.x + 0.5, b.door.z + 0.5, me.id);
    }
    this.notify();
  }
  quitSurvivor() { this.sim.dispatch({ type: 'svQuit' }); this.showSvEnd = false; this.notify(); }
  svChoose(option: string) { this.sim.dispatch({ type: 'svChoose', option }); this.notify(); }
  svOrder(order: SvOrder) { this.sim.dispatch({ type: 'svOrder', order }); this.notify(); }
  /** Point the camera back at the player. */
  findMe() {
    const sv = this.sim.state.survivor; if (!sv) return;
    const me = this.sim.state.residents[sv.playerId];
    const b = me.state === 'inside' && me.insideId !== null ? this.sim.state.world.buildings[me.insideId] : null;
    this.jumpTo(b ? b.door.x + 0.5 : me.x, b ? b.door.z + 0.5 : me.z, me.condition === 'dead' ? null : me.id);
  }

  private watchSurvivor() {
    const sv = this.sim.state.survivor;
    if (!sv) return;
    if (sv.pending && sv.pending.id !== this.svSeenChoice) {
      this.svSeenChoice = sv.pending.id;
      this.choiceShownAt = performance.now();
      this.audio.cue();
      const me = this.sim.state.residents[sv.playerId];
      if (!(this.follow && this.selection?.kind === 'resident' && this.selection.id === me.id)) this.findMe();
      this.notify();
    }
    if (sv.outcome && sv.outcome.tick !== this.svSeenEnd) {
      this.svSeenEnd = sv.outcome.tick;
      this.showSvEnd = true;
      try {
        const key = `civsim.svbest.${sv.setup.difficulty}`;
        if (sv.outcome.score > Number(localStorage.getItem(key) ?? 0)) localStorage.setItem(key, String(sv.outcome.score));
      } catch { /* storage unavailable */ }
      this.notify();
    }
  }
  svBestScore(d: string): number { try { return Number(localStorage.getItem(`civsim.svbest.${d}`) ?? 0); } catch { return 0; } }

  tdBestScore(d: TdDifficulty): number { try { return Number(localStorage.getItem(`civsim.tdbest.${d}`) ?? 0); } catch { return 0; } }

  // ------------------------------------------------------------ classic tower defence

  private routeKey = '';
  /** Keep the drawn route in step with the walls (recomputed only when the layout changes). */
  private syncRoute() {
    const td = this.sim.state.td;
    const key = td ? `${this.generation}:${td.layout}:${td.outcome ? 1 : 0}` : '';
    if (key === this.routeKey || !this.renderer) return;
    this.routeKey = key;
    this.renderer.td.setRoute(td && !td.outcome ? this.sim.tdRoute() : null);
  }

  /** Start classic tower defence on a fresh town of the chosen size. */
  startTd(difficulty: TdDifficulty, size: number, population: number, newTown = false) {
    this.rememberForUndo();
    const cfg = { ...this.sim.state.config, size, population };
    if (newTown) cfg.seed = `town-${Math.floor(Math.random() * 1e6)}`;
    this.setDirector(false);
    this.newWorld(cfg);
    this.sim.dispatch({ type: 'tdStart', difficulty });
    this.checkpoint = null;
    this.gameOverSeen = null; this.showGameOver = false;
    this.paused = false; this.speed = 1;
    const td = this.sim.state.td, rd = this.renderer;
    if (td && rd) {
      // Look at the town from the side the zombies come from.
      const W = this.sim.state.world.width;
      const yaw = [-Math.PI / 2, Math.PI / 2, Math.PI, 0][td.spawnSide];
      rd.rig.flyTo(new THREE.Vector3(0, 0.3, 0), W * 0.95, yaw, 1.5);
    }
    this.setTool('wall');
    this.notify();
  }

  quitTd() { this.sim.dispatch({ type: 'tdQuit' }); this.setTool('select'); this.showGameOver = false; this.selection = null; this.notify(); }

  /** Placement under the cursor for the active build tool. */
  private tdTarget(clientX: number, clientY: number) {
    const rd = this.renderer!, kind = this.tool as PieceKind;
    const t = kind === 'wall' ? rd.pickTile(clientX, clientY) : rd.pickSurfaceTile(clientX, clientY);
    if (!t) return null;
    return { kind, x: t.x, z: t.z, why: this.sim.tdCanPlace(kind, t.x, t.z) };
  }

  private painting = false;
  private lastPaint = '';
  /** Pointer pressed on the map: with the wall tool this starts painting walls. */
  pointerDown(clientX: number, clientY: number) {
    if (this.tool !== 'wall' || !this.sim.state.td) return;
    this.painting = true; this.lastPaint = '';
    this.tdBuildAt(clientX, clientY, false);
  }
  pointerUp() { this.painting = false; }

  private tdBuildAt(clientX: number, clientY: number, quiet: boolean): boolean {
    const tg = this.tdTarget(clientX, clientY);
    if (!tg) return false;
    const k = `${tg.x},${tg.z}`;
    if (k === this.lastPaint) return true;
    this.lastPaint = k;
    if (tg.why) {
      const existing = this.sim.state.td?.pieces.find((p) => p.x === tg.x && p.z === tg.z);
      if (existing && !quiet) { this.select({ kind: 'piece', id: existing.id }); return true; }
      if (!quiet) this.showToast(tg.why, 'error');
      return true;
    }
    this.dispatch({ type: 'tdBuild', kind: tg.kind, x: tg.x, z: tg.z });
    if (tg.kind !== 'wall') {
      const p = this.sim.state.td?.pieces.at(-1);
      if (p) this.select({ kind: 'piece', id: p.id });
    }
    return true;
  }

  bestScore(d: Difficulty): number { try { return Number(localStorage.getItem(`civsim.best.${d}`) ?? 0); } catch { return 0; } }

  /** Show what the active defence tool would do under the cursor. */
  hover(clientX: number, clientY: number) {
    const rd = this.renderer, g = this.sim.state.game;
    if (!rd) return;
    if (isTdTool(this.tool)) {
      const tg = this.sim.state.td && !this.sim.state.td.outcome ? this.tdTarget(clientX, clientY) : null;
      rd.tdGhost = tg ? { kind: tg.kind, x: tg.x, z: tg.z, ok: !tg.why } : null;
      if (this.painting && tg) this.tdBuildAt(clientX, clientY, true);
      return;
    }
    if (!g || g.outcome || this.tool === 'select' || this.tool === 'infect' || this.tool === 'zombie' || this.tool === 'fire') { rd.preview = null; return; }
    if (this.tool === 'trap' || this.tool === 'strike') {
      const t = rd.pickTile(clientX, clientY);
      if (!t) { rd.preview = null; return; }
      rd.preview = this.tool === 'trap'
        ? { x: t.x + 0.5, z: t.z + 0.5, radius: trapRadius(1), ok: !canTrap(this.sim.state, t.x, t.z) }
        : { x: t.x + 0.5, z: t.z + 0.5, radius: STRIKE_RADIUS, ok: g.points >= ABILITIES.strike.cost && (g.cooldowns.strike ?? 0) <= this.sim.state.tick };
      return;
    }
    const bid = rd.pickBuilding(clientX, clientY);
    if (bid === null) { rd.preview = null; return; }
    const b = this.sim.state.world.buildings[bid];
    const f = fortification(this.sim.state, bid);
    const cost = this.tool === 'fortify' ? 25 : ABILITIES[this.tool].cost;
    rd.preview = { x: b.x + b.w / 2, z: b.z + b.d / 2, radius: this.tool === 'fortify' ? roofRange(2) : Math.max(b.w, b.d) * 0.75, ok: g.points >= cost && !(this.tool === 'fortify' && f) };
  }

  private defenseClick(clientX: number, clientY: number): boolean {
    const rd = this.renderer!, st = this.sim.state;
    if (!st.game || st.game.outcome) return false;
    const say = (t: string) => this.showToast(t, 'error');
    if (this.tool === 'trap') {
      const t = rd.pickTile(clientX, clientY);
      const why = t ? canTrap(st, t.x, t.z) : 'Click on the ground';
      if (why) say(why); else this.dispatch({ type: 'gameTrap', x: t!.x, z: t!.z });
      return true;
    }
    if (this.tool === 'strike') {
      const t = rd.pickTile(clientX, clientY);
      if (!t) return true;
      if (st.game.points < ABILITIES.strike.cost) { say('Not enough points'); return true; }
      this.dispatch({ type: 'gameAbility', ability: 'strike', x: t.x + 0.5, z: t.z + 0.5 });
      this.setTool('select');
      return true;
    }
    if (this.tool === 'fortify' || this.tool === 'arm' || this.tool === 'supplies') {
      const bid = rd.pickBuilding(clientX, clientY);
      if (bid === null) { say('Click on a building'); return true; }
      if (this.tool === 'fortify') {
        if (fortification(st, bid)) this.select({ kind: 'building', id: bid });
        else if (st.game.points < 25) say('Not enough points');
        else { this.dispatch({ type: 'gameFortify', building: bid }); this.select({ kind: 'building', id: bid }); }
      } else {
        const a = ABILITIES[this.tool];
        if (st.game.points < a.cost) say('Not enough points');
        else { this.dispatch({ type: 'gameAbility', ability: this.tool, building: bid }); this.setTool('select'); }
      }
      return true;
    }
    return false;
  }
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
    if (isTdTool(this.tool)) { if (this.tool !== 'wall') { this.lastPaint = ''; this.tdBuildAt(clientX, clientY, false); } return; }
    if (this.tool !== 'select' && this.tool !== 'infect' && this.tool !== 'zombie' && this.tool !== 'fire') { this.defenseClick(clientX, clientY); return; }
    if (this.tool === 'fire') {
      const b = this.renderer.pickBuilding(clientX, clientY);
      if (b !== null) this.dispatch({ type: 'fire', building: b });
      return;
    }
    const r = this.renderer.pickResident(clientX, clientY);
    if (this.tool === 'infect' && pid !== null) {
      if (r !== null && r >= 0) this.dispatch({ type: 'infect', pathogen: pid, ids: [r] });
      return;
    }
    if (r !== null) {
      if (r >= 0) this.select({ kind: 'resident', id: r }, dbl || this.follow);
      else this.select({ kind: 'zombie', id: -r - 1 }, dbl || this.follow);
      return;
    }
    const td = this.sim.state.td;
    if (td) {
      for (const t of [this.renderer.pickSurfaceTile(clientX, clientY), this.renderer.pickTile(clientX, clientY)]) {
        const p = t && td.pieces.find((q) => q.x === t.x && q.z === t.z);
        if (p) { this.select({ kind: 'piece', id: p.id }); return; }
      }
    }
    const b = this.renderer.pickBuilding(clientX, clientY);
    if (b !== null) { this.select({ kind: 'building', id: b }); return; }
    this.select(null);
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getVersion = () => this.version;
  notify() { this.version++; for (const l of this.listeners) l(); }
}
