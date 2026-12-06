import * as THREE from 'three';
import type { SimEvent, SimState } from '../sim/core/types';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../sim/core/constants';
import { roofY } from './labels';
import { TILE_HEIGHT } from './palette';

const FLAMES_PER_FIRE = 34;
const SMOKE_PER_FIRE = 22;
const MAX_FIRES = 24;
const MAX_DECALS = 260;
const MAX_ALARMS = 40;
const MAX_PLANKS = 600;
const DECAL_LIFE = TICKS_PER_DAY * 2;

interface Decal { x: number; z: number; y: number; s: number; rot: number; tick: number }

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.frustumCulled = false;
  m.count = 0;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.setColorAt(0, new THREE.Color(0xffffff));
  return m;
}

/**
 * Drama effects driven by simulation state and events:
 *  - burning buildings: flickering additive flames and rising smoke (smoke lingers after the fire is out)
 *  - blood splatter where people are bitten, die or zombies are stopped (fades over two game days)
 *  - flashing red alarm rings at doors that zombies broke through in the last game hour
 */
export class EffectsFx {
  group = new THREE.Group();
  private flames: THREE.InstancedMesh;
  private smoke: THREE.InstancedMesh;
  private decals: THREE.InstancedMesh;
  private alarms: THREE.InstancedMesh;
  private beacons: THREE.InstancedMesh;
  private planks: THREE.InstancedMesh;
  private decalList: Decal[] = [];
  private lastEvent: SimEvent | null = null;
  private seenState: SimState | null = null;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor() {
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false } as const;
    this.flames = instanced(new THREE.BoxGeometry(0.32, 0.42, 0.32), new THREE.MeshBasicMaterial({ ...add }), FLAMES_PER_FIRE * MAX_FIRES);
    this.smoke = instanced(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, roughness: 1, flatShading: true }), SMOKE_PER_FIRE * MAX_FIRES);
    const decalMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.decals = instanced(new THREE.CircleGeometry(0.5, 7).rotateX(-Math.PI / 2), decalMat, MAX_DECALS);
    this.alarms = instanced(new THREE.RingGeometry(0.55, 0.85, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...add, side: THREE.DoubleSide }), MAX_ALARMS);
    this.beacons = instanced(new THREE.BoxGeometry(0.22, 0.22, 0.22), new THREE.MeshBasicMaterial({ ...add }), MAX_ALARMS);
    this.flames.renderOrder = 4; this.alarms.renderOrder = 4; this.beacons.renderOrder = 4;
    this.planks = instanced(new THREE.BoxGeometry(0.78, 0.09, 0.05), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), MAX_PLANKS);
    this.planks.castShadow = true;
    this.group.add(this.decals, this.smoke, this.flames, this.alarms, this.beacons, this.planks);
  }

  reset() { this.decalList = []; this.lastEvent = null; this.seenState = null; }

  update(state: SimState, time: number) {
    const W = state.world.width, H = state.world.height;
    this.collectDecals(state);
    this.drawFires(state, time, W, H);
    this.drawDecals(state, W, H);
    this.drawAlarms(state, time, W, H);
    this.drawPlanks(state, W, H);
  }

  private groundY(state: SimState, x: number, z: number) {
    const w = state.world;
    const tx = Math.min(w.width - 1, Math.max(0, Math.floor(x))), tz = Math.min(w.height - 1, Math.max(0, Math.floor(z)));
    return TILE_HEIGHT[w.tiles[tz * w.width + tx]] ?? 0;
  }

  /** Watch the event log for violent moments and leave a mark on the ground. */
  private collectDecals(state: SimState) {
    if (this.seenState !== state) { this.seenState = state; this.decalList = []; this.lastEvent = state.events[state.events.length - 1] ?? null; return; }
    const evs = state.events;
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (e === this.lastEvent) break;
      if (e.x === undefined || e.z === undefined) continue;
      if (e.kind !== 'outbreak' || !/itten|died of|stopped a zombie|turned into/.test(e.text) || /inside|broke into/.test(e.text)) continue;
      const n = /stopped a zombie|turned into/.test(e.text) ? 3 : 2;
      for (let k = 0; k < n; k++) {
        const x = e.x + (Math.random() - 0.5) * 0.9, z = e.z + (Math.random() - 0.5) * 0.9;
        this.decalList.push({ x, z, y: this.groundY(state, x, z) + 0.03 + this.decalList.length * 0.00002, s: 0.25 + Math.random() * 0.45, rot: Math.random() * Math.PI, tick: e.tick });
      }
    }
    this.lastEvent = evs[evs.length - 1] ?? null;
    if (this.decalList.length > MAX_DECALS) this.decalList.splice(0, this.decalList.length - MAX_DECALS);
  }

  private drawDecals(state: SimState, W: number, H: number) {
    this.decalList = this.decalList.filter((d) => state.tick - d.tick < DECAL_LIFE && d.tick <= state.tick);
    let k = 0;
    for (const d of this.decalList) {
      const age = (state.tick - d.tick) / DECAL_LIFE;
      const sc = d.s * (age < 0.75 ? 1 : 1 - (age - 0.75) / 0.25);
      this.q.setFromEuler(this.e.set(0, d.rot, 0));
      this.m.compose(this.v.set(d.x - W / 2, d.y, d.z - H / 2), this.q, this.s.set(sc * 1.4, 1, sc));
      this.decals.setMatrixAt(k, this.m);
      this.decals.setColorAt(k, this.c.setHex(age < 0.05 ? 0x8a0c0c : 0x5c0a0a));
      k++;
    }
    this.flush(this.decals, k);
  }

  private drawFires(state: SimState, time: number, W: number, H: number) {
    let nf = 0, ns = 0;
    for (const f of state.fires.slice(0, MAX_FIRES)) {
      const b = state.world.buildings[f.building];
      const top = roofY(b) - 0.6;
      const cx = b.x + b.w / 2 - W / 2, cz = b.z + b.d / 2 - H / 2;
      // Fires grow in over the first half hour and smoke thins out after they're out.
      const grow = Math.min(1, (state.tick - f.started) / (TICKS_PER_HOUR * 0.5) + 0.25);
      const fade = f.out ? Math.max(0, 1 - (state.tick - f.ends) / (TICKS_PER_HOUR * 2)) : 1;
      if (!f.out) {
        for (let i = 0; i < FLAMES_PER_FIRE; i++) {
          const h1 = Math.sin(i * 12.9898 + b.id) * 43758.5453, r1 = h1 - Math.floor(h1);
          const h2 = Math.sin(i * 78.233 + b.id) * 12543.123, r2 = h2 - Math.floor(h2);
          const life = (time * (0.9 + r1 * 0.8) + r2) % 1;
          const x = cx + (r1 - 0.5) * b.w * 0.85, z = cz + (r2 - 0.5) * b.d * 0.85;
          const y = top + life * 1.9 * grow;
          const sc = (1 - life) * (0.8 + r2 * 0.9) * grow * (0.85 + Math.sin(time * 18 + i) * 0.15);
          this.q.setFromEuler(this.e.set(0, time * 2 + i, 0));
          this.m.compose(this.v.set(x, y, z), this.q, this.s.set(sc, sc * 1.4, sc));
          this.flames.setMatrixAt(nf, this.m);
          this.flames.setColorAt(nf, this.c.setRGB(1.6, 0.9 - life * 0.6, 0.15 * (1 - life)).multiplyScalar(1 - life * 0.7));
          nf++;
        }
      }
      for (let i = 0; i < SMOKE_PER_FIRE * fade; i++) {
        const h1 = Math.sin(i * 39.7 + b.id * 3.1) * 24634.6345, r1 = h1 - Math.floor(h1);
        const life = (time * (0.12 + r1 * 0.08) + r1) % 1;
        const x = cx + (r1 - 0.5) * b.w * 0.6 + life * 3.5, z = cz + Math.sin(i * 1.7) * b.d * 0.3 + life * 1.5;
        const y = top + 1 + life * 9;
        const sc = (0.6 + life * 2.2) * (f.out ? 0.7 : grow);
        this.m.compose(this.v.set(x, y, z), this.q.identity(), this.s.set(sc, sc * 0.8, sc));
        this.smoke.setMatrixAt(ns, this.m);
        const g = f.out ? 0.55 : 0.2 + life * 0.25;
        this.smoke.setColorAt(ns, this.c.setRGB(g, g, g * 1.05));
        ns++;
      }
    }
    this.flush(this.flames, nf);
    this.flush(this.smoke, ns);
  }

  private drawAlarms(state: SimState, time: number, W: number, H: number) {
    let k = 0;
    for (const [id, br] of Object.entries(state.breaches ?? {})) {
      const age = state.tick - br.tick;
      if (age < 0 || age > TICKS_PER_HOUR || k >= MAX_ALARMS) continue;
      const b = state.world.buildings[Number(id)];
      const x = b.door.x + 0.5 - W / 2, z = b.door.z + 0.5 - H / 2;
      const y = this.groundY(state, b.door.x + 0.5, b.door.z + 0.5) + 0.06;
      const pulse = (time * 1.6) % 1;
      const on = Math.sin(time * 14) > 0;
      const fade = 1 - age / TICKS_PER_HOUR;
      this.m.compose(this.v.set(x, y, z), this.q.identity(), this.s.setScalar(0.6 + pulse * 1.6));
      this.alarms.setMatrixAt(k, this.m);
      this.alarms.setColorAt(k, this.c.setRGB(1.8, 0.1, 0.1).multiplyScalar((1 - pulse) * fade));
      this.m.compose(this.v.set(x, roofY(b) - 0.2, z), this.q.setFromEuler(this.e.set(0, time * 3, 0)), this.s.setScalar(1.2));
      this.beacons.setMatrixAt(k, this.m);
      this.beacons.setColorAt(k, on ? this.c.setRGB(2, 0.15, 0.1).multiplyScalar(fade) : this.c.setRGB(0.15, 0.3, 2).multiplyScalar(fade));
      k++;
    }
    this.flush(this.alarms, k);
    this.flush(this.beacons, k);
  }

  /** Planks nailed across the front door of boarded-up buildings (more planks = better boarded). */
  private drawPlanks(state: SimState, W: number, H: number) {
    let k = 0;
    const ANG = [0.5, -0.5, 0, 0.15];
    const HGT = [0.32, 0.32, 0.5, 0.14];
    for (const b of state.world.buildings) {
      const lvl = b.barricade ?? 0;
      if (lvl < 15) continue;
      const n = lvl >= 85 ? 4 : lvl >= 60 ? 3 : lvl >= 35 ? 2 : 1;
      const ns = b.facing === 'n' || b.facing === 's';
      const wallX = b.facing === 'w' ? b.x - 0.04 : b.facing === 'e' ? b.x + b.w + 0.04 : b.door.x + 0.5;
      const wallZ = b.facing === 'n' ? b.z - 0.04 : b.facing === 's' ? b.z + b.d + 0.04 : b.door.z + 0.5;
      const y0 = this.groundY(state, b.door.x + 0.5, b.door.z + 0.5);
      for (let i = 0; i < n && k < MAX_PLANKS; i++, k++) {
        this.q.setFromEuler(this.e.set(0, ns ? 0 : Math.PI / 2, ANG[i], 'YXZ'));
        this.m.compose(this.v.set(wallX - W / 2, y0 + 0.1 + HGT[i], wallZ - H / 2), this.q, this.s.set(1, 1, 1));
        this.planks.setMatrixAt(k, this.m);
        this.planks.setColorAt(k, this.c.setHex(i % 2 ? 0x8a6239 : 0x9c7246));
      }
    }
    this.flush(this.planks, k);
  }

  private flush(m: THREE.InstancedMesh, n: number) {
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
}
