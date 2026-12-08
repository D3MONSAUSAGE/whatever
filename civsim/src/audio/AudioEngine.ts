import * as THREE from 'three';
import type { SimEvent, SimState } from '../sim/core/types';

/**
 * Procedural soundscape built on the Web Audio API. Every sound is synthesised
 * at runtime (no audio files). The engine only *reads* simulation state and the
 * event log, so it can never affect determinism.
 *
 *  - Ambience: wind, town hum, birds by day, crickets and owls by night.
 *  - World: zombie groans, coughs of sick people, clock-tower bell on the hour.
 *  - Events: screams, bites, break-ins, fights, sirens, cure chimes, mutations.
 *  - Tension: a low drone that swells as zombies get close to the camera, and a
 *    heartbeat while following a frightened resident.
 *
 * Sounds are panned and attenuated by their position relative to the camera.
 */

export interface Listener {
  camera: THREE.PerspectiveCamera;
  target: THREE.Vector3;
}

export interface AudioFrame {
  state: SimState;
  dt: number;
  hour: number;
  night: number;
  paused: boolean;
  speed: number;
  listener: Listener;
  /** Visible position of a resident (or the door of the building they're in). */
  position: (id: number) => THREE.Vector3 | null;
  followFear: number | null;
  /** 0..1 rain intensity (visual blend), lightning strike counter, burning buildings (world positions). */
  rain: number;
  strikes: number;
  fires: THREE.Vector3[];
  /** Defend mode: rooftop shots and airstrikes that happened since the last frame (world positions). */
  shots?: THREE.Vector3[];
  booms?: THREE.Vector3[];
  /** Tower defence: tesla zaps and flamethrower bursts. */
  zaps?: THREE.Vector3[];
  flames?: THREE.Vector3[];
}

const MAX_VOICES = 28;
const PREF_KEY = 'civsim.audio';

export class AudioEngine {
  ctx: AudioContext | null = null;
  muted = false;
  volume = 0.7;
  private master!: GainNode;
  private amb!: GainNode;
  private sfx!: GainNode;
  private noise!: AudioBuffer;
  private wind!: { gain: GainNode; filter: BiquadFilterNode };
  private hum!: GainNode;
  private drone!: { gain: GainNode; filter: BiquadFilterNode };
  private rainBed!: GainNode;
  private fireBed!: { gain: GainNode; pan: StereoPannerNode };
  private lastStrikes = -1;
  private voices: number[] = [];
  private timers: Record<string, number> = {};
  private lastEvent: SimEvent | null = null;
  private lastTick = -1;
  private lastHour = -1;
  private seenState: SimState | null = null;
  private v = new THREE.Vector3();

  constructor() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}');
      if (typeof p.muted === 'boolean') this.muted = p.muted;
      if (typeof p.volume === 'number') this.volume = p.volume;
    } catch { /* storage may be unavailable */ }
  }

  get started() { return this.ctx !== null; }

  /** Must be called from a user gesture (browser autoplay rules). */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(comp).connect(ctx.destination);
    this.amb = ctx.createGain(); this.amb.connect(this.master);
    this.sfx = ctx.createGain(); this.sfx.connect(this.master);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Wind: looping noise through a slowly wandering low-pass.
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 400; wf.Q.value = 0.8;
    const wg = ctx.createGain(); wg.gain.value = 0;
    this.loopNoise().connect(wf).connect(wg).connect(this.amb);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain(); lfoG.gain.value = 220;
    lfo.connect(lfoG).connect(wf.frequency); lfo.start();
    this.wind = { gain: wg, filter: wf };

    // Town hum: brown-ish rumble of distant traffic and life.
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 140;
    const hg = ctx.createGain(); hg.gain.value = 0;
    this.loopNoise().connect(hf).connect(hg).connect(this.amb);
    this.hum = hg;

    // Tension drone: detuned saws, closed filter.
    const df = ctx.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 160; df.Q.value = 3;
    const dg = ctx.createGain(); dg.gain.value = 0;
    for (const f of [55, 55.6, 82.4]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(df); o.start();
    }
    df.connect(dg).connect(this.master);
    this.drone = { gain: dg, filter: df };

    // Rain: bright hiss with a soft low patter.
    const rh = ctx.createBiquadFilter(); rh.type = 'highpass'; rh.frequency.value = 700;
    const rl = ctx.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 6500;
    const rg = ctx.createGain(); rg.gain.value = 0;
    this.loopNoise().connect(rh).connect(rl).connect(rg).connect(this.amb);
    this.rainBed = rg;

    // Fire roar (positioned at the nearest fire).
    const fl = ctx.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 380; fl.Q.value = 0.6;
    const fg = ctx.createGain(); fg.gain.value = 0;
    const fp = ctx.createStereoPanner();
    this.loopNoise().connect(fl).connect(fg).connect(fp).connect(this.sfx);
    this.fireBed = { gain: fg, pan: fp };

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend(); else void this.ctx.resume();
    });
  }

  setMuted(m: boolean) { this.muted = m; this.applyVolume(); }
  setVolume(v: number) { this.volume = v; this.applyVolume(); }
  private applyVolume() {
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    try { localStorage.setItem(PREF_KEY, JSON.stringify({ muted: this.muted, volume: this.volume })); } catch { /* ignore */ }
  }

  /** UI feedback blip for god-mode buttons. */
  click() { if (this.ctx) this.blip(this.ctx.currentTime, 880, 0.04, 0.06); }

  // ---------------------------------------------------------------- per frame

  update(f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.muted) { this.skipEvents(f.state); return; }
    const now = ctx.currentTime;
    const day = 1 - f.night;
    const camH = f.listener.camera.position.y;
    const near = THREE.MathUtils.clamp(1.2 - camH / 70, 0.25, 1); // closer to the ground = richer ambience
    this.voices = this.voices.filter((t) => t > now);

    // Continuous beds.
    const outdoors = f.state.residents.reduce((n, r) => n + (r.state !== 'inside' && r.condition !== 'dead' && r.condition !== 'zombie' ? 1 : 0), 0);
    this.wind.gain.gain.setTargetAtTime((0.09 + f.night * 0.07 + (1 - near) * 0.08) * (f.paused ? 0.6 : 1), now, 0.5);
    this.hum.gain.setTargetAtTime((0.12 + Math.min(1, outdoors / 30) * 0.2) * day * near, now, 0.8);

    // Rain and thunder.
    this.rainBed.gain.setTargetAtTime(f.rain * 0.22, now, 0.6);
    if (this.lastStrikes === -1) this.lastStrikes = f.strikes;
    if (f.strikes !== this.lastStrikes) { this.lastStrikes = f.strikes; this.thunder(now + 0.25 + Math.random() * 1.6, (Math.random() * 2 - 1) * 0.6, 0.55); }

    // Defend mode: gunfire and airstrikes.
    for (const p of f.shots ?? []) { const sp = this.spatial(p, f.listener); if (sp.g > 0.03 && this.gate('shot', 0.07, now)) this.gunshot(now + Math.random() * 0.03, sp.pan, sp.g); }
    for (const p of f.booms ?? []) { const sp = this.spatial(p, f.listener); if (this.gate('boom', 0.08, now)) this.boom(now + 0.05, sp.pan, Math.max(0.35, sp.g)); }
    for (const p of f.zaps ?? []) { const sp = this.spatial(p, f.listener); if (sp.g > 0.03 && this.gate('zap', 0.09, now)) this.zap(now, sp.pan, sp.g); }
    for (const p of f.flames ?? []) { const sp = this.spatial(p, f.listener); if (sp.g > 0.03 && this.gate('flame', 0.12, now)) this.flame(now, sp.pan, sp.g); }

    // Fires: a roar at the nearest one, plus crackles.
    let fireG = 0, firePan = 0;
    for (const p of f.fires) { const sp = this.spatial(p, f.listener); if (sp.g > fireG) { fireG = sp.g; firePan = sp.pan; } }
    this.fireBed.gain.gain.setTargetAtTime(fireG * 0.35, now, 0.4);
    this.fireBed.pan.pan.setTargetAtTime(firePan, now, 0.3);
    if (fireG > 0.04 && this.due('crackle', f.dt, 0.05 + Math.random() * 0.18)) this.crack(now, firePan + (Math.random() - 0.5) * 0.3, fireG * (0.15 + Math.random() * 0.25));

    // Tension: how close is the nearest zombie to the camera's focus?
    let threat = 0;
    for (const z of f.state.zombies) {
      const d = Math.hypot(z.x - f.state.world.width / 2 - f.listener.target.x, z.z - f.state.world.height / 2 - f.listener.target.z);
      threat += 1 / (1 + (d / 14) ** 2);
    }
    threat = Math.min(1, threat * 0.6 + Math.min(0.25, f.state.zombies.length * 0.02));
    this.drone.gain.gain.setTargetAtTime(threat * 0.11, now, 1.2);
    this.drone.filter.frequency.setTargetAtTime(140 + threat * 260, now, 1.2);

    // Scheduled ambient voices.
    if (this.due('bird', f.dt, day > 0.3 ? (0.5 + Math.random() * 2.2) / (day * near) : 999)) this.bird(now, (Math.random() * 2 - 1) * 0.8, 0.11 * day * near);
    if (this.due('cricket', f.dt, f.night > 0.3 ? 0.25 + Math.random() * 0.7 : 999)) this.cricket(now, (Math.random() * 2 - 1) * 0.9, 0.04 * f.night * near);
    if (this.due('owl', f.dt, f.night > 0.6 ? 14 + Math.random() * 25 : 999)) this.owl(now, (Math.random() * 2 - 1) * 0.7, 0.08 * near);
    if (!f.paused) {
      this.zombieGroans(f, now);
      this.coughs(f, now);
      this.bell(f, now);
      if (f.followFear !== null && f.followFear > 45 && this.due('heart', f.dt, 1.15 - Math.min(0.55, (f.followFear - 45) / 90))) this.heartbeat(now, Math.min(1, f.followFear / 100) * 0.35);
    }
    this.events(f, now);
  }

  /** True when a randomly re-armed timer for `key` has elapsed. */
  private due(key: string, dt: number, nextIn: number): boolean {
    const t = (this.timers[key] ?? Math.random() * nextIn) - dt;
    if (t <= 0) { this.timers[key] = nextIn; return nextIn < 900; }
    this.timers[key] = Math.min(t, nextIn);
    return false;
  }

  /** Gain (0..1) and stereo pan for a world position. */
  private spatial(p: THREE.Vector3, l: Listener): { g: number; pan: number } {
    const horiz = Math.hypot(p.x - l.target.x, p.z - l.target.z);
    const camD = l.camera.position.distanceTo(l.target);
    const d = horiz + camD * 0.35;
    const g = 1 / (1 + (d / 28) ** 2);
    this.v.copy(p).project(l.camera);
    const behind = this.v.z > 1;
    const pan = behind ? 0 : THREE.MathUtils.clamp(this.v.x, -1, 1) * 0.85;
    return { g, pan };
  }

  private zombieGroans(f: AudioFrame, now: number) {
    const zs = f.state.zombies;
    if (!zs.length) return;
    if (!this.due('groan', f.dt, Math.max(0.35, 2.4 / Math.sqrt(zs.length)) * (0.6 + Math.random() * 0.8))) return;
    const z = zs[Math.floor(Math.random() * zs.length)];
    const p = this.v.set(z.x - f.state.world.width / 2, 0.5, z.z - f.state.world.height / 2).clone();
    const s = this.spatial(p, f.listener);
    if (s.g < 0.04) return;
    const pathogen = f.state.pathogens[z.pathogen];
    const fast = pathogen ? pathogen.traits.zombieSpeed > 0.8 : false;
    this.groan(now, s.pan, s.g * 0.5, fast);
  }

  private coughs(f: AudioFrame, now: number) {
    let sick = 0;
    for (const r of f.state.residents) if (r.infection?.stage === 'sick') sick++;
    if (!sick) return;
    if (!this.due('cough', f.dt, Math.max(0.4, 4 / Math.sqrt(sick)) * (0.5 + Math.random()))) return;
    const pool = f.state.residents.filter((r) => r.infection?.stage === 'sick');
    const r = pool[Math.floor(Math.random() * pool.length)];
    const p = f.position(r.id);
    if (!p) return;
    const s = this.spatial(p, f.listener);
    if (s.g < 0.05) return;
    this.cough(now, s.pan, s.g * 0.35 * (r.state === 'inside' ? 0.4 : 1), r.age < 16 ? 1.4 : r.appearance.hair % 2 ? 1.15 : 0.9);
  }

  private bell(f: AudioFrame, now: number) {
    const h = Math.floor(f.hour);
    if (h !== this.lastHour) {
      const first = this.lastHour === -1;
      this.lastHour = h;
      if (first || f.speed > 4) return; // don't chime constantly at high speed
      const strikes = h === 12 ? 4 : h === 18 ? 3 : 1;
      if (h < 7 || h > 22) return;
      for (let i = 0; i < strikes; i++) this.bellStrike(now + i * 1.6, 0.07);
    }
  }

  private skipEvents(state: SimState) {
    if (this.seenState !== state) { this.seenState = state; }
    this.lastEvent = state.events[state.events.length - 1] ?? null;
    this.lastTick = state.tick;
  }

  /** React to simulation events that happened since last frame. */
  private events(f: AudioFrame, now: number) {
    const st = f.state;
    if (this.seenState !== st) { this.skipEvents(st); return; } // new world or loaded save
    const evs = st.events;
    const fresh: SimEvent[] = [];
    for (let i = evs.length - 1; i >= 0 && fresh.length < 60; i--) {
      const e = evs[i];
      if (e === this.lastEvent || e.tick < this.lastTick) break;
      fresh.push(e);
    }
    this.lastEvent = evs[evs.length - 1] ?? null;
    this.lastTick = st.tick;
    fresh.reverse();
    for (const e of fresh) this.eventSound(e, f, now);
  }

  private gate(key: string, gap: number, now: number): boolean {
    if ((this.timers['g:' + key] ?? -1) > now) return false;
    this.timers['g:' + key] = now + gap;
    return true;
  }

  private eventSound(e: SimEvent, f: AudioFrame, now: number) {
    const t = e.text;
    const at = e.actors[0] !== undefined ? f.position(e.actors[0]) : null;
    const s = at ? this.spatial(at, f.listener) : { g: 0.6, pan: 0 };
    const r = e.actors[0] !== undefined ? f.state.residents[e.actors[0]] : undefined;
    const pitch = r ? (r.age < 14 ? 1.45 : r.appearance.hair % 2 ? 1.12 : 0.86) : 1;
    const jitter = Math.random() * 0.12;
    if (e.kind === 'god') {
      if (t.startsWith('A cure')) { if (this.gate('cure', 1, now)) this.cureChime(now); }
      else if (t.includes('zombie')) { if (this.gate('arrive', 1, now)) { this.sting(now, 0.16); for (let i = 0; i < 3; i++) this.groan(now + 0.3 + i * 0.35, (Math.random() * 2 - 1) * 0.7, 0.18, false); } }
      else if (t.includes('infected')) { if (this.gate('sting', 1, now)) this.sting(now, 0.14); }
      else if (t.startsWith('A new disease')) { if (this.gate('new', 0.5, now)) this.blip(now, 520, 0.08, 0.15); }
      return;
    }
    if (e.kind === 'world' && /Blackout/.test(t)) { if (this.gate('power', 2, now)) this.powerDown(now); return; }
    if (e.kind === 'world' && /Power is back/.test(t)) { if (this.gate('power', 2, now)) this.blip(now, 440, 0.06, 0.2), this.blip(now + 0.15, 660, 0.06, 0.3); return; }
    if (e.kind === 'fire' && t.startsWith('🔥')) { if (this.gate('whoosh', 0.5, now)) this.whoosh(now, s.pan, Math.max(0.2, s.g) * 0.5); return; }
    if (e.kind === 'game') {
      if (/^🧟 Wave/.test(t)) { if (this.gate('wave', 2, now)) { this.siren(now, 0, 0.12); for (let i = 0; i < 4; i++) this.groan(now + 0.5 + i * 0.3, (Math.random() * 2 - 1) * 0.8, 0.16, false); } }
      else if (/^🏆/.test(t)) this.fanfare(now, true);
      else if (/^☠/.test(t)) this.fanfare(now, false);
      else if (/^💔/.test(t)) { if (this.gate('leak', 0.4, now)) { this.blip(now, 330, 0.08, 0.2); this.blip(now + 0.15, 220, 0.08, 0.3); } }
      else if (this.gate('gamebtn', 0.2, now)) this.blip(now, 660, 0.05, 0.1);
      return;
    }
    if (e.kind === 'paper') { if (this.gate('paper', 2, now)) { this.blip(now, 784, 0.05, 0.15); this.blip(now + 0.12, 1046, 0.05, 0.25); } return; }
    if (e.kind === 'mutation') { if (this.gate('mut', 2, now)) this.mutation(now); return; }
    if (e.kind === 'care') { if (this.gate('siren', 25, now) && s.g > 0.05) this.siren(now, s.pan, Math.max(0.08, s.g) * 0.12); return; }
    if (s.g < 0.03) return;
    if (e.kind === 'panic') { if (this.gate('scream', f.speed > 8 ? 1.2 : 0.35, now)) this.scream(now + jitter, s.pan, s.g * 0.45, pitch, 0.45); return; }
    if (e.kind !== 'outbreak') return;
    if (t.includes('Zombies broke into')) {
      if (this.gate('break', 0.8, now)) { for (let i = 0; i < 4; i++) this.thud(now + i * 0.22 + Math.random() * 0.05, s.pan, s.g * 0.6); this.crack(now + 0.9, s.pan, s.g * 0.5); this.scream(now + 1.1, s.pan, s.g * 0.35, 1.1, 0.7); }
    } else if (t.includes('holds the door')) {
      if (this.gate('door', 0.8, now)) for (let i = 0; i < 3; i++) this.thud(now + i * 0.3, s.pan, s.g * 0.45);
    } else if (t.includes('confronts a zombie') || t.includes('stopped a zombie')) {
      if (this.gate('fight', 0.3, now)) { this.whack(now, s.pan, s.g * 0.5); this.whack(now + 0.18, s.pan, s.g * 0.4); }
    } else if (t.includes('bitten') || t.includes('Bitten')) {
      if (this.gate('bite', 0.3, now)) { this.crunch(now, s.pan, s.g * 0.5); this.scream(now + 0.08, s.pan, s.g * 0.55, pitch, 0.8); }
    } else if (t.includes('turned into a zombie')) {
      if (this.gate('turn', 0.4, now)) this.groan(now + jitter, s.pan, s.g * 0.7, false, 0.8);
    } else if (t.includes(' died of ')) {
      if (this.gate('death', 1.5, now)) this.toll(now, s.pan, Math.max(0.25, s.g) * 0.12);
    } else if (t.includes('recovered from')) {
      if (this.gate('recover', 1, now)) this.blip(now, 660, 0.05, 0.12), this.blip(now + 0.1, 990, 0.04, 0.16);
    } else if (t.includes('showing symptoms')) {
      if (this.gate('symptom', 0.5, now) && r) this.cough(now, s.pan, s.g * 0.35, pitch);
    }
  }

  // ---------------------------------------------------------------- synthesis

  private loopNoise(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    src.loopStart = 0; src.start(0, Math.random() * 1.5);
    return src;
  }

  /** Output chain for one sound: gain envelope → panner → sfx bus. */
  private out(pan: number, end: number, bus: GainNode = this.sfx): GainNode | null {
    if (this.voices.length >= MAX_VOICES) return null;
    this.voices.push(end);
    const ctx = this.ctx!;
    const g = ctx.createGain(); g.gain.value = 0;
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    g.connect(p).connect(bus);
    return g;
  }

  private env(g: AudioParam, t: number, peak: number, a: number, dur: number) {
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(peak, t + a);
    g.setTargetAtTime(0, t + Math.max(a, dur * 0.55), dur * 0.18);
  }

  private osc(type: OscillatorType, f: number, t: number, dur: number, dest: AudioNode): OscillatorNode {
    const o = this.ctx!.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
    o.connect(dest); o.start(t); o.stop(t + dur + 0.6);
    return o;
  }

  private noiseSrc(t: number, dur: number, dest: AudioNode): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource(); s.buffer = this.noise;
    s.connect(dest); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.4);
    return s;
  }

  private filter(type: BiquadFilterType, f: number, q: number, dest: AudioNode): BiquadFilterNode {
    const b = this.ctx!.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
    b.connect(dest); return b;
  }

  private blip(t: number, f: number, gain: number, dur: number) {
    const g = this.out(0, t + dur + 0.3); if (!g) return;
    this.env(g.gain, t, gain, 0.005, dur);
    this.osc('sine', f, t, dur, g);
  }

  private bird(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 1.5, this.amb); if (!g) return;
    const n = 2 + Math.floor(Math.random() * 4);
    const base = 2600 + Math.random() * 1800;
    const o = this.osc('sine', base, t, 0.1 * n + 0.2, g);
    for (let i = 0; i < n; i++) {
      const s = t + i * (0.08 + Math.random() * 0.05);
      o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.2), s);
      o.frequency.exponentialRampToValueAtTime(base * (1.3 + Math.random() * 0.3), s + 0.05);
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(gain, s + 0.01);
      g.gain.linearRampToValueAtTime(0, s + 0.06);
    }
  }

  private cricket(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.6, this.amb); if (!g) return;
    const f = 4200 + Math.random() * 600;
    this.osc('sine', f, t, 0.5, g);
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      const s = t + i * 0.05;
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(gain, s + 0.008);
      g.gain.linearRampToValueAtTime(0, s + 0.03);
    }
  }

  private owl(t: number, pan: number, gain: number) {
    for (const [dt, f] of [[0, 410], [0.45, 380], [0.8, 380]] as const) {
      const g = this.out(pan, t + dt + 0.8, this.amb); if (!g) return;
      const lp = this.filter('lowpass', 900, 0.7, g);
      const o = this.osc('sine', f, t + dt, 0.35, lp);
      o.frequency.linearRampToValueAtTime(f * 0.92, t + dt + 0.3);
      this.env(g.gain, t + dt, gain, 0.05, 0.3);
    }
  }

  private groan(t: number, pan: number, gain: number, fast: boolean, len = 1) {
    const dur = (fast ? 0.5 : 1 + Math.random() * 0.7) * len;
    const g = this.out(pan, t + dur + 1); if (!g) return;
    const lp = this.filter('lowpass', fast ? 1800 : 1100, 0.7, g);
    const f1 = this.filter('bandpass', 450 + Math.random() * 150, 3, lp);
    const f2 = this.filter('bandpass', 950 + Math.random() * 200, 4, lp);
    const mix = this.ctx!.createGain(); mix.gain.value = 1; mix.connect(f1); mix.connect(f2);
    const f0 = fast ? 140 + Math.random() * 60 : 70 + Math.random() * 40;
    const o = this.osc('sawtooth', f0, t, dur, mix);
    o.frequency.linearRampToValueAtTime(f0 * (fast ? 1.3 : 0.78), t + dur);
    const vg = this.ctx!.createGain(); vg.gain.value = f0 * 0.06; vg.connect(o.frequency);
    this.osc('sine', 4 + Math.random() * 4, t, dur, vg);
    const breath = this.ctx!.createGain(); breath.gain.value = 0.25; breath.connect(f1);
    this.noiseSrc(t, dur, breath);
    this.env(g.gain, t, gain * 2.2, fast ? 0.04 : 0.18, dur);
  }

  private scream(t: number, pan: number, gain: number, pitch: number, len: number) {
    const dur = len * (0.8 + Math.random() * 0.4);
    const g = this.out(pan, t + dur + 0.8); if (!g) return;
    const hp = this.filter('highpass', 350, 0.7, g);
    const bp = this.filter('peaking', 1600, 1.2, hp); bp.gain.value = 9;
    const f0 = (520 + Math.random() * 160) * pitch;
    const o = this.osc('sawtooth', f0, t, dur, bp);
    o.frequency.linearRampToValueAtTime(f0 * 1.28, t + dur * 0.25);
    o.frequency.linearRampToValueAtTime(f0 * 0.82, t + dur);
    const vib = this.ctx!.createOscillator(); vib.frequency.value = 7 + Math.random() * 4;
    const vg = this.ctx!.createGain(); vg.gain.value = f0 * 0.035;
    vib.connect(vg).connect(o.frequency); vib.start(t); vib.stop(t + dur + 0.5);
    this.env(g.gain, t, gain * 0.55, 0.03, dur);
  }

  private cough(t: number, pan: number, gain: number, pitch: number) {
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const s = t + i * (0.2 + Math.random() * 0.08);
      const g = this.out(pan, s + 0.5); if (!g) return;
      const bp = this.filter('bandpass', 750 * pitch, 0.9, g);
      this.noiseSrc(s, 0.25, bp);
      const v = this.ctx!.createGain(); v.gain.value = 0.15; v.connect(bp);
      this.osc('sawtooth', 150 * pitch, s, 0.15, v);
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(gain * (i ? 0.7 : 1) * 1.8, s + 0.012);
      g.gain.setTargetAtTime(0, s + 0.04, 0.05);
    }
  }

  private thud(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.6); if (!g) return;
    const o = this.osc('sine', 95, t, 0.25, g);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    const lp = this.filter('lowpass', 400, 0.7, g);
    this.noiseSrc(t, 0.1, lp);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 1.6, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.02, 0.07);
  }

  private crack(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.5); if (!g) return;
    const hp = this.filter('bandpass', 2200, 0.6, g);
    this.noiseSrc(t, 0.2, hp);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 1.4, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.01, 0.04);
  }

  private whack(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.4); if (!g) return;
    const bp = this.filter('bandpass', 900, 1.1, g);
    this.noiseSrc(t, 0.1, bp);
    const o = this.osc('triangle', 180, t, 0.1, g);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.08);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 1.5, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.015, 0.035);
  }

  private crunch(t: number, pan: number, gain: number) {
    for (let i = 0; i < 3; i++) this.crack(t + i * 0.035, pan, gain * 0.6);
  }

  private bellStrike(t: number, gain: number) {
    const base = 196;
    for (const [m, a, d] of [[1, 1, 3.5], [2, 0.6, 2.2], [2.4, 0.4, 1.6], [3, 0.3, 1.3], [4.2, 0.2, 0.9], [5.4, 0.12, 0.6]] as const) {
      const g = this.out(0, t + d + 1, this.amb); if (!g) return;
      this.osc('sine', base * m, t, d + 0.5, g);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain * a, t + 0.005);
      g.gain.setTargetAtTime(0, t + 0.01, d / 3);
    }
  }

  private toll(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 3); if (!g) return;
    const lp = this.filter('lowpass', 900, 0.5, g);
    this.osc('triangle', 147, t, 2.4, lp);
    this.osc('sine', 220.5, t, 2.4, lp);
    this.env(g.gain, t, gain, 0.02, 2.2);
  }

  private siren(t: number, pan: number, gain: number) {
    const dur = 3.4;
    const g = this.out(pan, t + dur + 0.5); if (!g) return;
    const lp = this.filter('lowpass', 1800, 0.7, g);
    const o = this.osc('triangle', 660, t, dur, lp);
    for (let s = 0, i = 0; s < dur; s += 0.42, i++) o.frequency.setValueAtTime(i % 2 ? 880 : 660, t + s);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.6);
    g.gain.setValueAtTime(gain, t + dur - 0.8);
    g.gain.linearRampToValueAtTime(0, t + dur);
  }

  /** A low sting when Survivor mode asks the player to decide. */
  cue() { if (this.ctx && this.started && !this.muted) this.sting(this.ctx.currentTime, 0.12); }

  private sting(t: number, gain: number) {
    const g = this.out(0, t + 3); if (!g) return;
    const lp = this.filter('lowpass', 300, 2, g);
    lp.frequency.exponentialRampToValueAtTime(1400, t + 0.6);
    lp.frequency.exponentialRampToValueAtTime(200, t + 2.2);
    for (const f of [73.4, 77.8, 110]) this.osc('sawtooth', f, t, 2.4, lp);
    this.env(g.gain, t, gain, 0.4, 2.2);
  }

  private mutation(t: number) {
    const g = this.out(0, t + 2); if (!g) return;
    const o = this.osc('sine', 600, t, 1.4, g);
    o.frequency.exponentialRampToValueAtTime(180, t + 1.3);
    const vib = this.ctx!.createOscillator(); vib.frequency.value = 11;
    const vg = this.ctx!.createGain(); vg.gain.value = 40;
    vib.connect(vg).connect(o.frequency); vib.start(t); vib.stop(t + 1.6);
    this.env(g.gain, t, 0.07, 0.1, 1.3);
  }

  private cureChime(t: number) {
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => {
      const g = this.out(0, t + i * 0.12 + 1.6); if (!g) return;
      this.osc('sine', f, t + i * 0.12, 1.3, g);
      this.osc('triangle', f * 2, t + i * 0.12, 0.6, g);
      g.gain.setValueAtTime(0, t + i * 0.12);
      g.gain.linearRampToValueAtTime(0.08, t + i * 0.12 + 0.01);
      g.gain.setTargetAtTime(0, t + i * 0.12 + 0.05, 0.35);
    });
  }

  private thunder(t: number, pan: number, gain: number) {
    const dur = 2.5 + Math.random() * 2;
    const g = this.out(pan, t + dur + 1); if (!g) return;
    const lp = this.filter('lowpass', 900, 0.5, g);
    lp.frequency.setValueAtTime(1600, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + dur * 0.7);
    this.noiseSrc(t, dur, lp);
    // Rolling: a few swells after the crack.
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 1.4, t + 0.02);
    g.gain.setTargetAtTime(gain * 0.5, t + 0.05, 0.15);
    for (let k = 1; k < 4; k++) { const s = t + 0.3 + k * (0.3 + Math.random() * 0.4); g.gain.setTargetAtTime(gain * (0.6 - k * 0.12), s, 0.08); g.gain.setTargetAtTime(gain * 0.15, s + 0.2, 0.2); }
    g.gain.setTargetAtTime(0, t + dur * 0.8, dur * 0.15);
  }

  private powerDown(t: number) {
    const g = this.out(0, t + 2); if (!g) return;
    const lp = this.filter('lowpass', 800, 1, g);
    const o = this.osc('sawtooth', 120, t, 1.3, lp);
    o.frequency.exponentialRampToValueAtTime(25, t + 1.2);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.02);
    g.gain.linearRampToValueAtTime(0, t + 1.25);
    this.crack(t, 0, 0.3);
  }

  private gunshot(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.6); if (!g) return;
    const hp = this.filter('highpass', 700, 0.7, g);
    this.noiseSrc(t, 0.25, hp);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 0.55, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.01, 0.045);
    const body = this.out(pan, t + 0.4); if (!body) return;
    const o = this.osc('sine', 150, t, 0.15, body);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    this.env(body.gain, t, gain * 0.3, 0.002, 0.12);
  }

  private boom(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 3); if (!g) return;
    const lp = this.filter('lowpass', 1200, 0.6, g);
    lp.frequency.exponentialRampToValueAtTime(90, t + 1.8);
    this.noiseSrc(t, 2.5, lp);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * 1.3, t + 0.01);
    g.gain.setTargetAtTime(0, t + 0.15, 0.6);
    const sub = this.out(pan, t + 2); if (!sub) return;
    const o = this.osc('sine', 70, t, 1.4, sub);
    o.frequency.exponentialRampToValueAtTime(28, t + 1.2);
    this.env(sub.gain, t, gain * 0.8, 0.01, 1.2);
  }

  private fanfare(t: number, won: boolean) {
    const notes = won ? [523.3, 659.3, 784, 1046.5, 784, 1046.5] : [392, 370, 349.2, 293.7];
    notes.forEach((f, i) => {
      const s = t + i * (won ? 0.14 : 0.32);
      const g = this.out(0, s + 1.6); if (!g) return;
      this.osc(won ? 'triangle' : 'sawtooth', f, s, won ? 0.5 : 0.9, won ? g : this.filter('lowpass', 900, 0.7, g));
      this.env(g.gain, s, won ? 0.09 : 0.06, 0.01, won ? 0.45 : 0.85);
    });
  }

  private whoosh(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 2); if (!g) return;
    const bp = this.filter('bandpass', 300, 0.8, g);
    bp.frequency.exponentialRampToValueAtTime(1800, t + 0.5);
    bp.frequency.exponentialRampToValueAtTime(400, t + 1.4);
    this.noiseSrc(t, 1.5, bp);
    this.env(g.gain, t, gain * 2, 0.25, 1.4);
  }

  /** Tesla coil: a short buzzy crackle. */
  private zap(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.4); if (!g) return;
    const bp = this.filter('bandpass', 2400, 2, g);
    this.noiseSrc(t, 0.2, bp);
    const o = this.osc('sawtooth', 110, t, 0.16, g);
    o.frequency.setValueAtTime(110, t); o.frequency.linearRampToValueAtTime(70, t + 0.15);
    this.env(g.gain, t, gain * 0.32, 0.004, 0.16);
  }

  /** Flamethrower: a soft breathy roar. */
  private flame(t: number, pan: number, gain: number) {
    const g = this.out(pan, t + 0.6); if (!g) return;
    const lp = this.filter('lowpass', 900, 0.5, g);
    this.noiseSrc(t, 0.4, lp);
    this.env(g.gain, t, gain * 0.35, 0.04, 0.3);
  }

  private heartbeat(t: number, gain: number) {
    for (const [dt, a] of [[0, 1], [0.16, 0.7]] as const) {
      const g = this.out(0, t + dt + 0.4); if (!g) return;
      const o = this.osc('sine', 62, t + dt, 0.2, g);
      o.frequency.exponentialRampToValueAtTime(38, t + dt + 0.15);
      g.gain.setValueAtTime(0, t + dt);
      g.gain.linearRampToValueAtTime(gain * a, t + dt + 0.01);
      g.gain.setTargetAtTime(0, t + dt + 0.03, 0.05);
    }
  }
}
