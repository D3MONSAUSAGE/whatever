import * as THREE from 'three';
import type { Resident, World } from '../sim/core/types';
import { VoxelBuilder } from './voxel';
import { TILE_HEIGHT } from './palette';

type Part = 'legL' | 'legR' | 'torso' | 'armL' | 'armR' | 'head' | 'hair' | 'hairBack';
const PARTS: Part[] = ['legL', 'legR', 'torso', 'armL', 'armR', 'head', 'hair', 'hairBack'];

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
  }
  return vb.build();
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
    this.capacity = cap;
  }

  update(world: World, residents: Resident[], alpha: number, time: number, selected: number | null) {
    this.ensure(residents.length);
    this.positions.clear();
    const W = world.width, H = world.height;
    let n = 0;
    for (const r of residents) {
      if (r.state === 'inside') continue;
      const x = r.prevX + (r.x - r.prevX) * alpha, z = r.prevZ + (r.z - r.prevZ) * alpha;
      const tx = Math.min(W - 1, Math.max(0, Math.floor(x))), tz = Math.min(H - 1, Math.max(0, Math.floor(z)));
      const gy = TILE_HEIGHT[world.tiles[tz * W + tx]] ?? 0;
      const walking = r.state === 'walking';
      const stride = r.stride - Math.hypot(r.x - x, r.z - z);
      const phase = stride * 5.2;
      const swing = walking ? Math.sin(phase) * 0.75 : Math.sin(time * 1.6 + r.id) * 0.04;
      const bob = walking ? Math.abs(Math.cos(phase)) * 0.03 : Math.sin(time * 2 + r.id) * 0.004;
      const hs = r.appearance.height;
      const wx = x - W / 2, wz = z - H / 2;
      this.positions.set(r.id, new THREE.Vector3(wx, gy, wz));
      this.q.setFromEuler(this.e.set(0, r.heading, 0));
      this.base.compose(this.v.set(wx, gy + bob + 0.24 * hs, wz), this.q, this.s.set(hs, hs, hs));
      const put = (p: Part, lx: number, ly: number, lz: number, rx: number, color: number, sy = 1) => {
        this.q.setFromEuler(this.e.set(rx, 0, 0));
        this.local.compose(this.v.set(lx, ly, lz), this.q, this.s.set(1, sy, 1));
        this.m.multiplyMatrices(this.base, this.local);
        this.meshes[p].setMatrixAt(n, this.m);
        this.meshes[p].setColorAt(n, this.c.setHex(color));
      };
      const a = r.appearance;
      put('legL', -0.05, 0, 0, swing, a.pants);
      put('legR', 0.05, 0, 0, -swing, a.pants);
      put('torso', 0, 0, 0, 0, a.shirt);
      put('armL', -0.155, 0.23, 0, -swing * 0.85, a.shirt);
      put('armR', 0.155, 0.23, 0, swing * 0.85, a.shirt);
      put('head', 0, 0.24, 0, 0, a.skin);
      put('hair', 0, 0.24, 0, 0, a.hair);
      put('hairBack', 0, 0.48, 0, 0, a.hair, a.hairStyle === 1 ? 0.22 : a.hairStyle === 3 ? 0.14 : 0.06);
      n++;
    }
    for (const p of PARTS) {
      const mesh = this.meshes[p];
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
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
