import * as THREE from 'three';
import type { Appearance, Pathogen, Resident, World, Zombie } from '../sim/core/types';
import { VoxelBuilder } from './voxel';
import { TILE_HEIGHT } from './palette';

type Part = 'legL' | 'legR' | 'torso' | 'armL' | 'armR' | 'head' | 'hair' | 'hairBack' | 'alert';
const PARTS: Part[] = ['legL', 'legR', 'torso', 'armL', 'armR', 'head', 'hair', 'hairBack', 'alert'];

function partGeometry(p: Part): THREE.BufferGeometry {
  const vb = new VoxelBuilder();
  switch (p) {
    case 'legL': case 'legR':
      vb.box(-0.045, -0.22, -0.05, 0.045, 0, 0.05, 0xffffff, { ao: 0 });
      vb.box(-0.05, -0.24, -0.06, 0.05, -0.18, 0.07, 0x262626, { ao: 0 }); // shoe
      break;
    case 'torso':
      vb.box(-0.12, 0, -0.07, 0.12, 0.24, 0.07, 0xffffff, { ao: 0.12 });
      vb.box(-0.121, 0, -0.071, 0.121, 0.03, 0.071, 0xbbbbbb, { ao: 0 }); // belt shade
      break;
    case 'armL': case 'armR':
      vb.box(-0.035, -0.21, -0.04, 0.035, 0, 0.04, 0xffffff, { ao: 0 });
      break;
    case 'head':
      vb.box(-0.1, 0, -0.1, 0.1, 0.2, 0.1, 0xffffff, { ao: 0.08 });
      vb.box(-0.06, 0.09, 0.1, -0.025, 0.125, 0.112, 0x1a1a1a, { ao: 0 });
      vb.box(0.025, 0.09, 0.1, 0.06, 0.125, 0.112, 0x1a1a1a, { ao: 0 });
      vb.box(-0.03, 0.04, 0.1, 0.03, 0.055, 0.108, 0xc77b6b, { ao: 0 }); // mouth tint
      break;
    case 'hair':
      vb.box(-0.11, 0.15, -0.11, 0.11, 0.24, 0.11, 0xffffff, { ao: 0 });
      break;
    case 'hairBack':
      vb.box(-0.11, -1, -0.11, 0.11, 0, -0.06, 0xffffff, { ao: 0 });
      break;
    case 'alert':
      vb.box(-0.035, 0.09, -0.035, 0.035, 0.27, 0.035, 0xffffff, { ao: 0 });
      vb.box(-0.035, 0, -0.035, 0.035, 0.06, 0.035, 0xffffff, { ao: 0 });
      break;
  }
  return vb.build();
}

/** Colours used by the infection view (also used by the UI legend). */
export const STATUS_COLORS = {
  healthy: 0x35d96b,
  infected: 0xff2e2e,
  zombie: 0xb33cff,
  recovered: 0x3fa9ff,
  dead: 0x7a7a7a,
} as const;

export function statusOf(r: Resident): keyof typeof STATUS_COLORS {
  if (r.condition === 'dead') return 'dead';
  if (r.condition === 'zombie') return 'zombie';
  if (r.infection) return 'infected';
  if (r.condition === 'recovered') return 'recovered';
  return 'healthy';
}

/** All residents rendered with one InstancedMesh per body part. */
export class ResidentMeshes {
  group = new THREE.Group();
  private meshes = {} as Record<Part, THREE.InstancedMesh>;
  private capacity = 0;
  private m = new THREE.Matrix4();
  private base = new THREE.Matrix4();
  private local = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  /** Interpolated world positions of drawn residents (for picking & follow). */
  positions = new Map<number, THREE.Vector3>();
  ring: THREE.Mesh;
  marker: THREE.Mesh;
  /** Status beacons floating above heads in the infection view. */
  private beacons: THREE.InstancedMesh | null = null;
  private nBeacon = 0;
  private beaconScale = 1;

  constructor() {
    const ringGeo = new THREE.RingGeometry(0.22, 0.3, 24).rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9, depthWrite: false }));
    this.marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.09), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
    this.ring.visible = this.marker.visible = false;
    this.group.add(this.ring, this.marker);
  }

  private ensure(n: number) {
    if (n <= this.capacity) return;
    const cap = Math.max(64, Math.ceil(n * 1.25));
    for (const p of PARTS) {
      const old = this.meshes[p];
      if (old) { this.group.remove(old); old.geometry.dispose(); }
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
      const mesh = new THREE.InstancedMesh(partGeometry(p), mat, cap);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, this.c.setHex(0xffffff));
      this.meshes[p] = mesh;
      this.group.add(mesh);
    }
    if (this.beacons) { this.group.remove(this.beacons); }
    const bm = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.beacons = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.1).scale(1, 1.5, 1), bm, cap);
    this.beacons.frustumCulled = false;
    this.beacons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beacons.setColorAt(0, this.c.setHex(0xffffff));
    this.beacons.count = 0;
    this.group.add(this.beacons);
    this.capacity = cap;
  }

  private n = 0;
  private nAlert = 0;
  private tint = new THREE.Color();
  private tint2 = new THREE.Color();

  private hex(base: number, mixWith: number | null, t: number, mul = 1): number {
    this.tint.setHex(base);
    if (mixWith !== null) this.tint.lerp(this.tint2.setHex(mixWith), t);
    return this.tint.multiplyScalar(mul).getHex();
  }

  /** Draw one figure. pose: 'walk' | 'idle' | 'run' | 'zombie' | 'dead'. */
  private figure(key: number, world: World, px: number, pz: number, heading: number, strideVal: number, a: Appearance,
    pose: 'walk' | 'idle' | 'run' | 'zombie' | 'dead', time: number, seed: number, skinTint: number | null, alert: boolean, status: number | null = null) {
    const W = world.width, H = world.height;
    const tx = Math.min(W - 1, Math.max(0, Math.floor(px))), tz = Math.min(H - 1, Math.max(0, Math.floor(pz)));
    const gy = TILE_HEIGHT[world.tiles[tz * W + tx]] ?? 0;
    const hs = a.height;
    const wx = px - W / 2, wz = pz - H / 2;
    this.positions.set(key, new THREE.Vector3(wx, gy, wz));
    const n = this.n;
    let swing = 0, bob = 0, armL = 0, armR = 0, sway = 0;
    if (pose === 'walk' || pose === 'run') {
      const ph = strideVal * (pose === 'run' ? 4.2 : 5.2);
      swing = Math.sin(ph) * (pose === 'run' ? 1.0 : 0.75);
      bob = Math.abs(Math.cos(ph)) * (pose === 'run' ? 0.05 : 0.03);
      armL = -swing * (pose === 'run' ? 1.1 : 0.85); armR = -armL;
    } else if (pose === 'zombie') {
      const ph = strideVal * 3.6;
      swing = Math.sin(ph) * 0.35;
      bob = Math.abs(Math.cos(ph)) * 0.02;
      armL = -1.35 + Math.sin(time * 2.1 + seed) * 0.12; armR = -1.35 + Math.sin(time * 2.4 + seed * 1.7) * 0.12;
      sway = Math.sin(time * 1.3 + seed) * 0.12;
    } else if (pose === 'idle') {
      swing = Math.sin(time * 1.6 + seed) * 0.04; armL = -swing; armR = swing;
      bob = Math.sin(time * 2 + seed) * 0.004;
    }
    if (pose === 'dead') {
      this.q.setFromEuler(this.e.set(-Math.PI / 2, heading, 0, 'YXZ'));
      this.base.compose(this.v.set(wx, gy + 0.075 * hs, wz), this.q, this.s.set(hs, hs, hs));
    } else {
      this.q.setFromEuler(this.e.set(pose === 'zombie' ? 0.12 : pose === 'run' ? 0.18 : 0, heading, sway, 'YXZ'));
      this.base.compose(this.v.set(wx, gy + bob + 0.24 * hs, wz), this.q, this.s.set(hs, hs, hs));
    }
    const put = (p: Part, idx: number, lx: number, ly: number, lz: number, rx: number, color: number, sy = 1) => {
      this.q.setFromEuler(this.e.set(rx, 0, 0));
      this.local.compose(this.v.set(lx, ly, lz), this.q, this.s.set(1, sy, 1));
      this.m.multiplyMatrices(this.base, this.local);
      this.meshes[p].setMatrixAt(idx, this.m);
      this.meshes[p].setColorAt(idx, this.c.setHex(color));
    };
    const zombie = pose === 'zombie', dead = pose === 'dead';
    const grey = dead ? 0x8a8a8a : null;
    const cloth = (c: number) => (status !== null ? this.hex(c, status, 0.85) : zombie ? this.hex(c, 0x5b5f4a, 0.45, 0.7) : dead ? this.hex(c, grey, 0.55, 0.75) : c);
    const skin = status !== null ? this.hex(a.skin, status, 0.5) : zombie ? this.hex(a.skin, skinTint ?? 0x7fae5a, 0.7) : dead ? this.hex(a.skin, 0xb8b8b8, 0.6) : skinTint !== null ? this.hex(a.skin, skinTint, 0.45) : a.skin;
    put('legL', n, -0.05, 0, 0, swing, cloth(a.pants));
    put('legR', n, 0.05, 0, 0, -swing, cloth(a.pants));
    put('torso', n, 0, 0, 0, 0, cloth(a.shirt));
    put('armL', n, -0.155, 0.23, 0, armL, cloth(a.shirt));
    put('armR', n, 0.155, 0.23, 0, armR, cloth(a.shirt));
    put('head', n, 0, 0.24, 0, zombie ? 0.25 : 0, skin);
    put('hair', n, 0, 0.24, 0, zombie ? 0.25 : 0, cloth(a.hair));
    put('hairBack', n, 0, 0.48, 0, 0, cloth(a.hair), a.hairStyle === 1 ? 0.22 : a.hairStyle === 3 ? 0.14 : 0.06);
    this.n++;
    if (status !== null && this.beacons) {
      const k = this.nBeacon++;
      const sc = this.beaconScale;
      this.q.setFromEuler(this.e.set(0, time * 1.5 + seed, 0));
      this.m.compose(this.v.set(wx, gy + (dead ? 0.35 : 0.95 * hs) + 0.15 * sc + Math.sin(time * 2.5 + seed) * 0.04, wz), this.q, this.s.set(sc, sc, sc));
      this.beacons.setMatrixAt(k, this.m);
      this.beacons.setColorAt(k, this.c.setHex(status));
    }
    if (alert) {
      const k = this.nAlert++;
      this.local.compose(this.v.set(0, 0.62 + Math.abs(Math.sin(time * 6 + seed)) * 0.05, 0), this.q.identity(), this.s.set(1, 1, 1));
      this.m.multiplyMatrices(this.base, this.local);
      this.meshes.alert.setMatrixAt(k, this.m);
      this.meshes.alert.setColorAt(k, this.c.setHex(0xff3b3b));
    }
  }

  /**
   * @param view infection view: colour everyone by status and float beacons
   *   (scaled with camera distance so they stay visible when zoomed out).
   */
  update(world: World, residents: Resident[], zombies: Zombie[], pathogens: Pathogen[], alpha: number, time: number, selected: number | null,
    view: { on: boolean; camDist: number } = { on: false, camDist: 0 }) {
    this.ensure(residents.length + zombies.length);
    this.positions.clear();
    this.n = 0; this.nAlert = 0; this.nBeacon = 0;
    this.beaconScale = THREE.MathUtils.clamp(view.camDist / 24, 0.9, 4.5);
    for (const r of residents) {
      if (r.state === 'inside' || r.condition === 'zombie') continue;
      const x = r.prevX + (r.x - r.prevX) * alpha, z = r.prevZ + (r.z - r.prevZ) * alpha;
      const stride = r.stride - Math.hypot(r.x - x, r.z - z);
      const moving = Math.hypot(r.x - r.prevX, r.z - r.prevZ) > 1e-4;
      const pose = r.condition === 'dead' ? 'dead' : !moving ? 'idle' : r.running ? 'run' : 'walk';
      const sick = r.condition === 'sick' && r.infection ? pathogens[r.infection.pathogen] : null;
      const tint = sick ? this.hex(0xffffff, sick.color, 0.3 + sick.traits.visibility * 0.6) : null;
      this.figure(r.id, world, x, z, r.heading, stride, r.appearance, pose, time, r.id, tint, pose !== 'dead' && r.needs.fear > 55,
        view.on ? STATUS_COLORS[statusOf(r)] : null);
    }
    for (const zb of zombies) {
      if (zb.insideId != null) continue; // indoors, like the people in there
      const x = zb.prevX + (zb.x - zb.prevX) * alpha, z = zb.prevZ + (zb.z - zb.prevZ) * alpha;
      const stride = zb.stride - Math.hypot(zb.x - x, zb.z - z);
      const p = pathogens[zb.pathogen];
      const tint = p ? this.hex(0x7fae5a, p.color, 0.35) : null;
      this.figure(zb.fromResident ?? -(zb.id + 1), world, x, z, zb.heading, stride, zb.appearance, 'zombie', time, zb.id, tint, false,
        view.on ? STATUS_COLORS.zombie : null);
    }
    for (const p of PARTS) {
      const mesh = this.meshes[p];
      mesh.count = p === 'alert' ? this.nAlert : this.n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    if (this.beacons) {
      this.beacons.count = this.nBeacon;
      this.beacons.instanceMatrix.needsUpdate = true;
      if (this.beacons.instanceColor) this.beacons.instanceColor.needsUpdate = true;
    }
    const sp = selected !== null ? this.positions.get(selected) : undefined;
    this.ring.visible = this.marker.visible = !!sp;
    if (sp) {
      const pulse = 1 + Math.sin(time * 4) * 0.12;
      this.ring.position.set(sp.x, sp.y + 0.02, sp.z);
      this.ring.scale.setScalar(pulse);
      this.marker.position.set(sp.x, sp.y + 1.0 + Math.sin(time * 3) * 0.06, sp.z);
      this.marker.rotation.y = time * 2;
    }
  }
}
