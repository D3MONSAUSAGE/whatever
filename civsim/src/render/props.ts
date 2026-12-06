import * as THREE from 'three';
import type { World } from '../sim/core/types';
import { hash2 } from '../sim/core/rng';
import { CAR_COLORS, FLOWERS, LEAF, LEAF_AUTUMN, PINE, TILE_HEIGHT } from './palette';
import type { GlowInstance } from './glow';
import { nightUniform, powerUniform } from './glow';

type Shape = 'box' | 'blob' | 'cone' | 'cyl';

/** Collects per-instance transforms for a few shared unit shapes. */
class Instancer {
  private data: Record<Shape, { m: THREE.Matrix4; c: THREE.Color }[]> = { box: [], blob: [], cone: [], cyl: [] };
  private base = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  setBase(x: number, y: number, z: number, rotY: number, s: number) {
    this.q.setFromEuler(this.e.set(0, rotY, 0));
    this.base.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(s, s, s));
  }
  add(shape: Shape, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, color: number, rx = 0, rz = 0, ry = 0) {
    const local = new THREE.Matrix4().compose(new THREE.Vector3(lx, ly, lz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
    this.data[shape].push({ m: new THREE.Matrix4().multiplyMatrices(this.base, local), c: new THREE.Color(color) });
  }
  build(): THREE.Group {
    const geos: Record<Shape, THREE.BufferGeometry> = {
      box: new THREE.BoxGeometry(1, 1, 1),
      blob: new THREE.IcosahedronGeometry(0.5, 0),
      cone: new THREE.ConeGeometry(0.5, 1, 6),
      cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
    };
    const g = new THREE.Group();
    for (const k of Object.keys(geos) as Shape[]) {
      const list = this.data[k];
      if (!list.length) continue;
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: k !== 'box' });
      const mesh = new THREE.InstancedMesh(geos[k], mat, list.length);
      list.forEach((d, i) => { mesh.setMatrixAt(i, d.m); mesh.setColorAt(i, d.c); });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      g.add(mesh);
    }
    return g;
  }
}

function pick<T>(arr: readonly T[], r: number): T { return arr[Math.floor(r * arr.length) % arr.length]; }

export function buildProps(world: World): { group: THREE.Group; lights: GlowInstance[]; pools: THREE.InstancedMesh } {
  const inst = new Instancer();
  const lights: GlowInstance[] = [];
  const poolPos: THREE.Vector3[] = [];
  const W = world.width, H = world.height;

  for (const p of world.props) {
    const x = p.x + 0.5 - W / 2, z = p.z + 0.5 - H / 2;
    const y = TILE_HEIGHT[world.tiles[p.z * W + p.x]];
    const r1 = hash2(p.x, p.z, 1), r2 = hash2(p.x, p.z, 2), r3 = hash2(p.x, p.z, 3);
    const jx = (r1 - 0.5) * 0.25, jz = (r2 - 0.5) * 0.25;
    inst.setBase(x + (p.kind === 'tree' || p.kind === 'pine' || p.kind === 'rock' || p.kind === 'bush' ? jx : 0), y, z + (p.kind === 'tree' || p.kind === 'pine' ? jz : 0), p.rot + (p.kind === 'tree' || p.kind === 'pine' || p.kind === 'rock' ? r3 * 6.28 : 0), p.scale);
    switch (p.kind) {
      case 'tree': {
        const autumn = r3 < 0.12, blossom = r3 > 0.95;
        const leaf = blossom ? 0xf7a8c4 : autumn ? pick(LEAF_AUTUMN, r1) : pick(LEAF, r2);
        const h = 0.55 + r1 * 0.3;
        inst.add('box', 0, h / 2, 0, 0.14, h, 0.14, 0x7a5230);
        inst.add('blob', 0, h + 0.32, 0, 1.05, 0.95, 1.05, leaf, r1, r2);
        inst.add('blob', 0.18 * (r2 - 0.5) * 2, h + 0.72, 0.15, 0.7, 0.62, 0.7, new THREE.Color(leaf).multiplyScalar(1.08).getHex(), r2, r1);
        break;
      }
      case 'pine': {
        const c = pick(PINE, r1);
        inst.add('box', 0, 0.2, 0, 0.13, 0.4, 0.13, 0x6b4426);
        inst.add('cone', 0, 0.65, 0, 0.95, 0.75, 0.95, c);
        inst.add('cone', 0, 1.05, 0, 0.75, 0.65, 0.75, new THREE.Color(c).multiplyScalar(1.1).getHex());
        inst.add('cone', 0, 1.4, 0, 0.5, 0.55, 0.5, new THREE.Color(c).multiplyScalar(1.2).getHex());
        break;
      }
      case 'bush': inst.add('blob', 0, 0.2, 0, 0.6, 0.45, 0.6, pick([0x3f8f3a, 0x4ca64a, 0x5aa84b], r1), r2, r3); break;
      case 'rock': inst.add('blob', 0, 0.1, 0, 0.55, 0.38, 0.45, pick([0x9a9aa3, 0x8a8790, 0xa9a59b], r1), r2, r1); break;
      case 'flowers': {
        inst.add('box', 0, 0.03, 0, 0.5, 0.06, 0.5, 0x4c9a3a);
        for (let i = 0; i < 4; i++) {
          const a = hash2(p.x * 7 + i, p.z, 5), b = hash2(p.x, p.z * 7 + i, 6);
          inst.add('box', (a - 0.5) * 0.4, 0.1, (b - 0.5) * 0.4, 0.08, 0.08, 0.08, pick(FLOWERS, (p.variant + i * 0.37 + a) % 1));
        }
        break;
      }
      case 'lamp': {
        inst.add('box', 0, 0.7, 0, 0.06, 1.4, 0.06, 0x3a3f47);
        inst.add('box', 0, 0.04, 0, 0.14, 0.08, 0.14, 0x3a3f47);
        inst.add('box', 0.12, 1.38, 0, 0.3, 0.04, 0.05, 0x3a3f47);
        const lx = x + 0.24, lz = z;
        lights.push({ x: lx, y: y + 1.32, z: lz, sx: 0.18, sy: 0.07, sz: 0.16, rotY: 0, color: 0xffdf9e, building: -1 });
        poolPos.push(new THREE.Vector3(lx, y + 0.015, lz));
        break;
      }
      case 'bench': {
        inst.add('box', 0, 0.18, 0.02, 0.62, 0.05, 0.22, 0xa0673a);
        inst.add('box', 0, 0.32, 0.12, 0.62, 0.18, 0.04, 0xa0673a);
        inst.add('box', -0.25, 0.08, 0.02, 0.05, 0.16, 0.2, 0x333333);
        inst.add('box', 0.25, 0.08, 0.02, 0.05, 0.16, 0.2, 0x333333);
        break;
      }
      case 'car': {
        const col = CAR_COLORS[p.variant % CAR_COLORS.length];
        inst.add('box', 0, 0.2, 0, 0.86, 0.2, 0.42, col);
        inst.add('box', -0.04, 0.38, 0, 0.48, 0.17, 0.38, 0x2b3440);
        inst.add('box', -0.04, 0.47, 0, 0.44, 0.02, 0.34, col);
        for (const [wx, wz] of [[-0.27, 0.2], [0.27, 0.2], [-0.27, -0.2], [0.27, -0.2]]) inst.add('cyl', wx, 0.1, wz, 0.18, 0.08, 0.18, 0x1c1c1c, Math.PI / 2);
        inst.add('box', 0.43, 0.22, 0.13, 0.02, 0.05, 0.08, 0xfff4c2);
        inst.add('box', 0.43, 0.22, -0.13, 0.02, 0.05, 0.08, 0xfff4c2);
        inst.add('box', -0.43, 0.22, 0.13, 0.02, 0.05, 0.08, 0xd62828);
        inst.add('box', -0.43, 0.22, -0.13, 0.02, 0.05, 0.08, 0xd62828);
        break;
      }
      case 'fountain': {
        inst.add('cyl', 0, 0.1, 0, 1.6, 0.2, 1.6, 0xc8c2b4);
        inst.add('cyl', 0, 0.19, 0, 1.4, 0.04, 1.4, 0x4fb3e0);
        inst.add('cyl', 0, 0.42, 0, 0.18, 0.5, 0.18, 0xd8d2c4);
        inst.add('cyl', 0, 0.68, 0, 0.6, 0.08, 0.6, 0xc8c2b4);
        inst.add('cyl', 0, 0.73, 0, 0.5, 0.03, 0.5, 0x6cc6ee);
        inst.add('cone', 0, 0.9, 0, 0.14, 0.32, 0.14, 0xbfe9ff);
        break;
      }
      case 'hydrant': {
        inst.add('cyl', 0, 0.13, 0, 0.14, 0.26, 0.14, 0xd62828);
        inst.add('cyl', 0, 0.28, 0, 0.1, 0.05, 0.1, 0xb71c1c);
        inst.add('box', 0, 0.16, 0, 0.22, 0.05, 0.05, 0xb71c1c);
        break;
      }
      case 'mailbox': {
        inst.add('box', 0, 0.18, 0, 0.04, 0.36, 0.04, 0x5b4636);
        inst.add('box', 0, 0.4, 0, 0.14, 0.12, 0.22, pick([0x2a5caa, 0xc0392b, 0x2d6a4f, 0x333333], r1));
        inst.add('box', 0.08, 0.44, 0.06, 0.02, 0.1, 0.03, 0xe63946);
        break;
      }
      case 'crate': {
        inst.add('box', 0, 0.22, 0, 0.45, 0.44, 0.45, 0xb07d48);
        inst.add('box', 0, 0.22, 0, 0.47, 0.06, 0.47, 0x8a5a2b);
        if (r1 > 0.5) inst.add('box', 0.05, 0.6, -0.03, 0.34, 0.32, 0.34, 0xc49060, 0, 0, r2);
        break;
      }
      case 'swing': {
        for (const sx of [-0.45, 0.45]) {
          inst.add('box', sx, 0.45, 0.18, 0.05, 0.95, 0.05, 0xe76f51, 0.35);
          inst.add('box', sx, 0.45, -0.18, 0.05, 0.95, 0.05, 0xe76f51, -0.35);
        }
        inst.add('box', 0, 0.9, 0, 1.0, 0.05, 0.05, 0xe76f51);
        for (const sx of [-0.2, 0.2]) {
          inst.add('box', sx, 0.6, 0, 0.015, 0.6, 0.015, 0x555555);
          inst.add('box', sx, 0.3, 0, 0.16, 0.03, 0.1, 0x2a9d8f);
        }
        break;
      }
    }
  }

  // Ground light pools under street lamps (additive, only at night).
  const tex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,220,150,0.9)');
    grd.addColorStop(0.5, 'rgba(255,200,120,0.35)');
    grd.addColorStop(1, 'rgba(255,190,110,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const poolMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
  poolMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = nightUniform;
    sh.uniforms.uPower = powerUniform;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform float uPower;').replace('#include <opaque_fragment>', 'diffuseColor.a *= uNight * 0.9 * uPower;\n#include <opaque_fragment>');
  };
  poolMat.opacity = 1;
  const poolGeo = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, poolPos.length));
  pools.count = poolPos.length;
  const m = new THREE.Matrix4();
  poolPos.forEach((p, i) => pools.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
  pools.renderOrder = 2;
  const group = inst.build();
  return { group, lights, pools };
}
