import * as THREE from 'three';
import type { SimState } from '../sim/core/types';
import { TICKS_PER_DAY } from '../sim/core/constants';
import { roofY } from './labels';
import { roofRange, trapRadius, STRIKE_RADIUS } from '../sim/game/defense';

const MAX_SHOOTERS = 160;
const MAX_TRAPS = 120;
const SPIKES = 7;
const MAX_TRACERS = 64;

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.frustumCulled = false;
  m.count = 0;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.setColorAt(0, new THREE.Color(0xffffff));
  return m;
}

export interface Preview { x: number; z: number; radius: number; ok: boolean }

/**
 * Defend-mode visuals: residents with rifles on fortified roofs (muzzle flashes,
 * tracers, searchlights), spike traps in the streets, airstrike blasts, and
 * range rings for the selected building or the tool under the cursor.
 */
export class DefenseFx {
  group = new THREE.Group();
  private body: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private rifle: THREE.InstancedMesh;
  private flash: THREE.InstancedMesh;
  private beams: THREE.InstancedMesh;
  private spikes: THREE.InstancedMesh;
  private trapPads: THREE.InstancedMesh;
  private scorch: THREE.InstancedMesh;
  private blast: THREE.Mesh;
  private ring: THREE.Mesh;
  private ghost: THREE.Mesh;
  private tracerGeo: THREE.BufferGeometry;
  private tracers: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];
  private flashes = new Map<number, number>();
  private seenShot = new Map<number, number>();
  private seenStrikes = new Set<number>();
  private blastStart = -1;
  private game: SimState['game'] = null;
  /** Shots and airstrikes since the last frame (for the audio engine). */
  newShots: THREE.Vector3[] = [];
  newBooms: THREE.Vector3[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor() {
    const std = (o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ roughness: 0.8, ...o });
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false } as const;
    this.body = instanced(new THREE.BoxGeometry(0.24, 0.32, 0.15).translate(0, 0.16, 0), std(), MAX_SHOOTERS);
    this.head = instanced(new THREE.BoxGeometry(0.16, 0.16, 0.16).translate(0, 0.42, 0), std(), MAX_SHOOTERS);
    this.rifle = instanced(new THREE.BoxGeometry(0.045, 0.045, 0.46).translate(0.09, 0.3, 0.2), std({ color: 0x222222 }), MAX_SHOOTERS);
    this.flash = instanced(new THREE.OctahedronGeometry(0.12).translate(0.09, 0.3, 0.48), new THREE.MeshBasicMaterial({ ...add }), MAX_SHOOTERS);
    const cone = new THREE.ConeGeometry(1, 1, 18, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2); // tip at origin, opens along +z
    this.beams = instanced(cone, new THREE.MeshBasicMaterial({ ...add, opacity: 0.16, side: THREE.DoubleSide }), MAX_SHOOTERS);
    this.spikes = instanced(new THREE.ConeGeometry(0.06, 0.26, 4).translate(0, 0.13, 0), std({ color: 0x9aa0a6, metalness: 0.6, roughness: 0.4 }), MAX_TRAPS * SPIKES);
    this.trapPads = instanced(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), MAX_TRAPS);
    this.scorch = instanced(new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), 8);
    this.blast = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshBasicMaterial({ ...add, color: 0xffaa55 }));
    this.blast.visible = false;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x7fd3ff, transparent: true, opacity: 0.7, depthWrite: false }));
    this.ring.visible = false;
    this.ghost = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.25, depthWrite: false }));
    this.ghost.visible = false;
    this.tracerGeo = new THREE.BufferGeometry();
    this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_TRACERS * 6), 3));
    const tracerLines = new THREE.LineSegments(this.tracerGeo, new THREE.LineBasicMaterial({ color: 0xffe9a0, ...add }));
    tracerLines.frustumCulled = false;
    for (const x of [this.flash, this.beams, this.blast]) x.renderOrder = 5;
    this.group.add(this.body, this.head, this.rifle, this.flash, this.beams, this.spikes, this.trapPads, this.scorch, this.blast, this.ring, this.ghost, tracerLines);
  }

  reset() { this.tracers = []; this.flashes.clear(); this.seenShot.clear(); this.seenStrikes.clear(); this.blastStart = -1; }

  /**
   * @param selected building whose range ring to show
   * @param preview ring under the cursor for the active tool
   */
  update(state: SimState, time: number, selected: number | null, preview: Preview | null) {
    const g = state.game;
    if (g !== this.game) { if (!g || !this.game) this.reset(); this.game = g; }
    this.newShots = []; this.newBooms = [];
    const W = state.world.width, H = state.world.height;
    let nS = 0, nB = 0, nT = 0, nP = 0;
    if (g) {
      for (const s of g.structures) {
        if (s.kind === 'trap') {
          if (nP >= MAX_TRAPS) continue;
          const cx = s.x + 0.5 - W / 2, cz = s.z + 0.5 - H / 2, rad = trapRadius(s.level);
          this.m.compose(this.v.set(cx, 0.08, cz), this.q.identity(), this.s.set(rad, 1, rad));
          this.trapPads.setMatrixAt(nP, this.m); this.trapPads.setColorAt(nP, this.c.setHex(0x7a2020)); nP++;
          for (let k = 0; k < SPIKES; k++) {
            const a = (k / SPIKES) * Math.PI * 2 + s.id, rr = k === 0 ? 0 : rad * 0.55;
            this.m.compose(this.v.set(cx + Math.cos(a) * rr, 0.06, cz + Math.sin(a) * rr), this.q.setFromEuler(this.e.set(0.15 * Math.sin(a * 3), a, 0.15 * Math.cos(a * 2))), this.s.set(1, 1 + s.level * 0.25, 1));
            this.spikes.setMatrixAt(nT++, this.m);
          }
          continue;
        }
        if (s.building === null) continue;
        const b = state.world.buildings[s.building];
        // New shot? Tracer, muzzle flash, sound.
        if (s.shot && this.seenShot.get(s.id) !== s.shot.tick) {
          const fresh = this.seenShot.has(s.id) || state.tick - s.shot.tick < 3;
          this.seenShot.set(s.id, s.shot.tick);
          if (fresh && s.shooter !== null) {
            const from = new THREE.Vector3(b.x + b.w / 2 - W / 2, this.standY(b) + 0.3, b.z + b.d / 2 - H / 2);
            const to = new THREE.Vector3(s.shot.x - W / 2 + (s.shot.hit ? 0 : (Math.random() - 0.5) * 0.8), 0.5, s.shot.z - H / 2 + (s.shot.hit ? 0 : (Math.random() - 0.5) * 0.8));
            this.tracers.push({ a: from, b: to, t: time });
            if (this.tracers.length > MAX_TRACERS) this.tracers.shift();
            this.flashes.set(s.id, time);
            this.newShots.push(from);
          }
        }
        if (s.shooter === null || nS >= MAX_SHOOTERS) continue;
        const r = state.residents[s.shooter];
        const px = b.x + b.w / 2 - W / 2, pz = b.z + b.d / 2 - H / 2, py = this.standY(b);
        const aim = s.shot ? Math.atan2(s.shot.x - W / 2 - px, s.shot.z - H / 2 - pz) : time * 0.4 + s.id;
        this.m.compose(this.v.set(px, py, pz), this.q.setFromEuler(this.e.set(0, aim, 0)), this.s.set(1.15, 1.15, 1.15));
        this.body.setMatrixAt(nS, this.m); this.body.setColorAt(nS, this.c.setHex(r.appearance.shirt));
        this.head.setMatrixAt(nS, this.m); this.head.setColorAt(nS, this.c.setHex(r.appearance.skin));
        this.rifle.setMatrixAt(nS, this.m);
        const ft = this.flashes.get(s.id) ?? -9;
        const on = time - ft < 0.08;
        this.flash.setMatrixAt(nS, on ? this.m : this.m.clone().scale(this.s.set(0, 0, 0)));
        this.flash.setColorAt(nS, this.c.setRGB(3, 2.2, 0.8));
        nS++;
        if (s.level >= 3 && nB < MAX_SHOOTERS) {
          // Searchlight: sweeps slowly, snaps toward the last target.
          const sweep = s.shot && state.tick - s.shot.tick < 60 ? aim : time * 0.6 + s.id * 1.7;
          const len = roofRange(3) * 0.9;
          const drop = Math.atan2(py + 0.4, len);
          this.m.compose(this.v.set(px, py + 0.45, pz), this.q.setFromEuler(this.e.set(drop, sweep, 0, 'YXZ')), this.s.set(1.1, 1.1, len));
          this.beams.setMatrixAt(nB, this.m); this.beams.setColorAt(nB, this.c.setRGB(1, 0.95, 0.75)); nB++;
        }
      }
      // Airstrikes.
      let nScorch = 0;
      for (const st of g.strikes) {
        if (!this.seenStrikes.has(st.tick)) {
          this.seenStrikes.add(st.tick);
          if (state.tick - st.tick < 10) { this.blastStart = time; this.blast.position.set(st.x - W / 2, 0.5, st.z - H / 2); this.newBooms.push(this.blast.position.clone()); }
        }
        if (state.tick - st.tick > TICKS_PER_DAY || nScorch >= 8) continue;
        this.m.compose(this.v.set(st.x - W / 2, 0.07, st.z - H / 2), this.q.identity(), this.s.set(STRIKE_RADIUS * 0.7, 1, STRIKE_RADIUS * 0.7));
        this.scorch.setMatrixAt(nScorch++, this.m);
      }
      this.flush(this.scorch, nScorch);
    } else this.flush(this.scorch, 0);
    for (const [mesh, n] of [[this.body, nS], [this.head, nS], [this.rifle, nS], [this.flash, nS], [this.beams, nB], [this.spikes, nT], [this.trapPads, nP]] as const) this.flush(mesh, n);

    // Blast.
    const bt = time - this.blastStart;
    this.blast.visible = this.blastStart >= 0 && bt < 1.1;
    if (this.blast.visible) {
      const k = bt / 1.1;
      this.blast.scale.setScalar(1 + k * STRIKE_RADIUS * 1.3);
      const f = (1 - k) * (1 - k);
      (this.blast.material as THREE.MeshBasicMaterial).color.setRGB(1.1 * f, 0.45 * f, 0.12 * f);
    }

    // Tracers fade fast.
    this.tracers = this.tracers.filter((t) => time - t.t < 0.12);
    const pos = this.tracerGeo.getAttribute('position') as THREE.BufferAttribute;
    this.tracers.forEach((t, i) => { pos.setXYZ(i * 2, t.a.x, t.a.y, t.a.z); pos.setXYZ(i * 2 + 1, t.b.x, t.b.y, t.b.z); });
    pos.needsUpdate = true;
    this.tracerGeo.setDrawRange(0, this.tracers.length * 2);

    // Range ring for the selected fortified building.
    const fs = selected !== null && g ? g.structures.find((x) => x.kind === 'house' && x.building === selected && x.level >= 2) : undefined;
    this.ring.visible = !!fs;
    if (fs) {
      const rr = roofRange(fs.level);
      this.ring.position.set(fs.x - W / 2, 0.1, fs.z - H / 2);
      this.ring.scale.set(rr, 1, rr);
    }
    this.ghost.visible = !!preview;
    if (preview) {
      this.ghost.position.set(preview.x - W / 2, 0.12, preview.z - H / 2);
      this.ghost.scale.set(preview.radius, 1, preview.radius);
      (this.ghost.material as THREE.MeshBasicMaterial).color.setHex(preview.ok ? 0x5ad17a : 0xef5b5b);
    }
  }

  /** Height a rooftop shooter stands at. */
  private standY(b: SimState['world']['buildings'][number]) {
    return b.kind === 'house' ? roofY(b) - 0.5 : roofY(b) - 0.78;
  }

  private flush(m: THREE.InstancedMesh, n: number) {
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
}
