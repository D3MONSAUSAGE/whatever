import * as THREE from 'three';
import type { Building, SimState } from '../sim/core/types';
import { roofY } from './labels';
import { TILE_HEIGHT } from './palette';
import { TOWERS, ZTYPES, type PieceKind } from '../sim/game/td';

const MAX_PIECES = 900;
const MAX_TOWERS = 300;
const MAX_Z = 400;
const MAX_LINES = 400;
const MAX_DOTS = 2000;
const MAX_EDGE = 400;

const HEAD: Record<string, number> = { rifle: 0x3f7fbf, flame: 0xd9531e, grenade: 0x5b7f2e, sniper: 0x6b5bb0, tesla: 0x2fb5c9 };

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.frustumCulled = false; m.count = 0;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.setColorAt(0, new THREE.Color(0xffffff));
  return m;
}

export interface TdRouteView { path: { x: number; z: number }[]; spawns: number[]; exits: number[]; layout: number }
export interface TdGhost { kind: PieceKind; x: number; z: number; ok: boolean }

/**
 * Classic tower-defence visuals: walls, towers (turrets turn to their target),
 * the route the zombies will walk, entrance/exit, health bars, and weapon
 * effects (tracers, flame jets, tesla arcs, grenades and explosions).
 */
export class TdFx {
  group = new THREE.Group();
  private walls: THREE.InstancedMesh;
  private bands: THREE.InstancedMesh;
  private bases: THREE.InstancedMesh;
  private heads: THREE.InstancedMesh;
  private barrels: THREE.InstancedMesh;
  private pips: THREE.InstancedMesh;
  private flames: THREE.InstancedMesh;
  private burns: THREE.InstancedMesh;
  private grenades: THREE.InstancedMesh;
  private booms: THREE.InstancedMesh;
  private hpBg: THREE.InstancedMesh;
  private hpFill: THREE.InstancedMesh;
  private dots: THREE.InstancedMesh;
  private edges: THREE.InstancedMesh;
  private ghost: THREE.Mesh;
  private ring: THREE.Mesh;
  private lineGeo: THREE.BufferGeometry;
  private lines: { a: THREE.Vector3; b: THREE.Vector3; t: number; color: THREE.Color }[] = [];
  private seenFire = new Map<number, number>();
  private flameAt = new Map<number, number>();
  private seenBooms = new Set<number>();
  private boomList: { x: number; z: number; r: number; t: number }[] = [];
  private routeView: TdRouteView | null = null;
  /** Sound cues since last frame. */
  newShots: THREE.Vector3[] = [];
  newBooms: THREE.Vector3[] = [];
  newZaps: THREE.Vector3[] = [];
  newFlames: THREE.Vector3[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor() {
    const std = (o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false } as const;
    this.walls = instanced(new THREE.BoxGeometry(0.94, 0.7, 0.94).translate(0, 0.35, 0), std({ emissive: 0x3a3428 }), MAX_PIECES);
    this.walls.castShadow = true; this.walls.receiveShadow = true;
    this.bands = instanced(new THREE.BoxGeometry(0.96, 0.12, 0.96).translate(0, 0.52, 0), std({ color: 0xe2672e, emissive: 0x3a1508 }), MAX_PIECES);
    this.bases = instanced(new THREE.CylinderGeometry(0.38, 0.44, 0.4, 8).translate(0, 0.2, 0), std({ color: 0x9aa0aa, emissive: 0x23262b }), MAX_TOWERS);
    this.bases.castShadow = true;
    this.heads = instanced(new THREE.BoxGeometry(0.46, 0.3, 0.46).translate(0, 0.55, 0), std({ emissive: 0x202020 }), MAX_TOWERS);
    this.heads.castShadow = true;
    this.barrels = instanced(new THREE.BoxGeometry(0.1, 0.1, 0.5).translate(0, 0.58, 0.38), std({ color: 0x222428, metalness: 0.5 }), MAX_TOWERS);
    this.pips = instanced(new THREE.BoxGeometry(0.09, 0.09, 0.09), new THREE.MeshBasicMaterial({ color: 0xffd76a }), MAX_TOWERS * 3);
    this.flames = instanced(new THREE.ConeGeometry(0.5, 1, 10, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...add, side: THREE.DoubleSide }), MAX_TOWERS);
    this.burns = instanced(new THREE.BoxGeometry(0.18, 0.3, 0.18), new THREE.MeshBasicMaterial({ ...add }), MAX_Z);
    this.grenades = instanced(new THREE.SphereGeometry(0.1, 8, 6), std({ color: 0x2f3a22 }), 120);
    this.booms = instanced(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ ...add }), 24);
    const bar = new THREE.PlaneGeometry(1, 0.09);
    this.hpBg = instanced(bar.clone(), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6, depthWrite: false }), MAX_Z);
    this.hpFill = instanced(bar.clone().translate(0.5, 0, 0.001), new THREE.MeshBasicMaterial({ depthWrite: false, transparent: true }), MAX_Z);
    this.hpBg.renderOrder = 6; this.hpFill.renderOrder = 7;
    this.dots = instanced(new THREE.CircleGeometry(0.12, 8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...add }), MAX_DOTS);
    this.edges = instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...add, opacity: 0.55 }), MAX_EDGE);
    this.ghost = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.7, 0.96).translate(0, 0.35, 0), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.45, depthWrite: false }));
    this.ghost.visible = false;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x7fd3ff, transparent: true, opacity: 0.8, depthWrite: false }));
    this.ring.visible = false;
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_LINES * 6), 3));
    this.lineGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_LINES * 6), 3));
    const lineMesh = new THREE.LineSegments(this.lineGeo, new THREE.LineBasicMaterial({ vertexColors: true, ...add }));
    lineMesh.frustumCulled = false;
    for (const x of [this.flames, this.booms, this.burns]) x.renderOrder = 5;
    this.group.add(this.walls, this.bands, this.bases, this.heads, this.barrels, this.pips, this.flames, this.burns, this.grenades, this.booms, this.hpBg, this.hpFill, this.dots, this.edges, this.ghost, this.ring, lineMesh);
  }

  reset() { this.lines = []; this.seenFire.clear(); this.flameAt.clear(); this.seenBooms.clear(); this.boomList = []; this.routeView = null; }
  setRoute(r: TdRouteView | null) { this.routeView = r; }

  private ground(st: SimState, x: number, z: number) {
    const w = st.world;
    const t = w.tiles[Math.min(w.height - 1, Math.max(0, z)) * w.width + Math.min(w.width - 1, Math.max(0, x))];
    return TILE_HEIGHT[t] ?? 0;
  }
  private towerY(st: SimState, x: number, z: number): number {
    const b = st.world.buildings.find((bb: Building) => x >= bb.x && x < bb.x + bb.w && z >= bb.z && z < bb.z + bb.d);
    return b ? roofY(b) - (b.kind === 'house' ? 0.55 : 0.8) : this.ground(st, x, z);
  }

  update(st: SimState, time: number, tickAlpha: number, camera: THREE.Camera, zombiePos: (key: number) => THREE.Vector3 | undefined, selected: number | null, ghost: TdGhost | null) {
    const td = st.td;
    this.newShots = []; this.newBooms = []; this.newZaps = []; this.newFlames = [];
    const W = st.world.width, H = st.world.height;
    let nW = 0, nT = 0, nP = 0, nF = 0, nB = 0, nG = 0, nZ = 0, nD = 0, nE = 0, nX = 0;
    if (td) {
      for (const p of td.pieces) {
        const cx = p.x + 0.5 - W / 2, cz = p.z + 0.5 - H / 2;
        if (p.kind === 'wall') {
          if (nW >= MAX_PIECES) continue;
          const y = this.ground(st, p.x, p.z);
          this.m.compose(this.v.set(cx, y, cz), this.q.identity(), this.s.set(1, 1, 1));
          this.walls.setMatrixAt(nW, this.m);
          this.walls.setColorAt(nW, this.c.setHex(((p.x + p.z) & 1) ? 0xe2dccd : 0xd2cbb9));
          this.bands.setMatrixAt(nW, this.m); this.bands.setColorAt(nW, this.c.setHex(((p.x + p.z) & 1) ? 0xffffff : 0xffd2b0)); nW++;
          continue;
        }
        if (nT >= MAX_TOWERS) continue;
        const y = this.towerY(st, p.x, p.z);
        const aim = p.fire ? Math.atan2(p.fire.x - p.x - 0.5, p.fire.z - p.z - 0.5) : p.id;
        const sc = 1 + (p.level - 1) * 0.12;
        this.m.compose(this.v.set(cx, y, cz), this.q.identity(), this.s.set(sc, sc, sc));
        this.bases.setMatrixAt(nT, this.m);
        this.m.compose(this.v.set(cx, y, cz), this.q.setFromEuler(this.e.set(0, aim, 0)), this.s.set(sc, sc, sc));
        this.heads.setMatrixAt(nT, this.m); this.heads.setColorAt(nT, this.c.setHex(HEAD[p.kind]));
        this.barrels.setMatrixAt(nT, this.m);
        for (let k = 0; k < p.level; k++) {
          this.m.compose(this.v.set(cx - 0.22 + k * 0.14, y + 0.43 * sc, cz + 0.36), this.q.identity(), this.s.set(1, 1, 1));
          this.pips.setMatrixAt(nP++, this.m);
        }
        nT++;
        // New shot → effect.
        const muzzle = new THREE.Vector3(cx + Math.sin(aim) * 0.6 * sc, y + 0.58 * sc, cz + Math.cos(aim) * 0.6 * sc);
        if (p.fire && this.seenFire.get(p.id) !== p.fire.tick) {
          const fresh = this.seenFire.has(p.id) || st.tick - p.fire.tick < 3;
          this.seenFire.set(p.id, p.fire.tick);
          if (fresh) {
            const to = new THREE.Vector3(p.fire.x - W / 2, 0.5, p.fire.z - H / 2);
            if (p.kind === 'rifle' || p.kind === 'sniper') { this.line(muzzle, to, time, p.kind === 'sniper' ? 0xffffff : 0xffe39a); this.newShots.push(muzzle); }
            else if (p.kind === 'tesla') {
              let from = new THREE.Vector3(cx, y + 0.8, cz);
              for (const c of p.fire.chain ?? []) { const b = new THREE.Vector3(c.x - W / 2, 0.5, c.z - H / 2); this.bolt(from, b, time); from = b; }
              this.newZaps.push(from);
            } else if (p.kind === 'flame') { this.flameAt.set(p.id, time); this.newFlames.push(muzzle); }
          }
        }
        const ft = this.flameAt.get(p.id);
        if (p.kind === 'flame' && ft !== undefined && time - ft < 0.25 && nF < MAX_TOWERS) {
          const len = TOWERS.flame.range[p.level - 1];
          const flick = 0.85 + Math.sin(time * 40 + p.id) * 0.15;
          this.m.compose(muzzle, this.q.setFromEuler(this.e.set(0.12, aim, 0)), this.s.set(len * 0.45 * flick, len * 0.3, len * flick));
          this.flames.setMatrixAt(nF, this.m); this.flames.setColorAt(nF, this.c.setRGB(1.6, 0.6, 0.12)); nF++;
        }
      }
      // Grenades in flight (arc).
      for (const g of td.projectiles) {
        if (nG >= 120) break;
        const k = Math.min(1, Math.max(0, (st.tick + tickAlpha - g.t0) / (g.t1 - g.t0)));
        const x = g.x0 + (g.x1 - g.x0) * k, z = g.z0 + (g.z1 - g.z0) * k, yy = 0.8 + Math.sin(k * Math.PI) * 2.5;
        this.m.compose(this.v.set(x - W / 2, yy, z - H / 2), this.q.identity(), this.s.set(1, 1, 1));
        this.grenades.setMatrixAt(nG++, this.m);
      }
      for (const b of td.booms) {
        if (this.seenBooms.has(b.tick * 100000 + Math.round(b.x * 100))) continue;
        this.seenBooms.add(b.tick * 100000 + Math.round(b.x * 100));
        if (st.tick - b.tick < 4) { this.boomList.push({ x: b.x, z: b.z, r: b.r, t: time }); this.newBooms.push(new THREE.Vector3(b.x - W / 2, 0.5, b.z - H / 2)); }
      }
      // Zombies: health bars and flames on burning ones.
      const camQ = camera.quaternion;
      for (const zb of st.zombies) {
        if (!zb.td || nZ >= MAX_Z) continue;
        const pos = zombiePos(-(zb.id + 1));
        if (!pos) continue;
        const size = ZTYPES[zb.td.type].size;
        const hpk = Math.max(0, (zb.hp ?? 0) / zb.td.maxHp);
        const width = zb.td.type === 'boss' ? 1.4 : zb.td.type === 'brute' ? 0.9 : 0.6;
        const top = pos.y + 0.95 * size + 0.2;
        this.m.compose(this.v.set(pos.x, top, pos.z), camQ, this.s.set(width, 1, 1));
        this.hpBg.setMatrixAt(nZ, this.m);
        // Fill anchored at the bar's left edge.
        const left = new THREE.Vector3(-width / 2, 0, 0).applyQuaternion(camQ);
        this.m.compose(this.v.set(pos.x + left.x, top + left.y, pos.z + left.z), camQ, this.s.set(width * hpk, 1, 1));
        this.hpFill.setMatrixAt(nZ, this.m);
        this.hpFill.setColorAt(nZ, this.c.setHex(hpk > 0.6 ? 0x5ad17a : hpk > 0.3 ? 0xf4c84a : 0xef5b5b));
        nZ++;
        if (zb.td.burnUntil > st.tick && nB < MAX_Z) {
          const fl = 0.7 + Math.sin(time * 30 + zb.id) * 0.3;
          this.m.compose(this.v.set(pos.x, pos.y + 0.55 * size, pos.z), this.q.setFromEuler(this.e.set(0, time * 5 + zb.id, 0)), this.s.set(size * fl, size * fl * 1.6, size * fl));
          this.burns.setMatrixAt(nB, this.m); this.burns.setColorAt(nB, this.c.setRGB(1.5, 0.55, 0.1)); nB++;
        }
      }
      // Route preview: pulsing dots flowing toward the exit, entrance/exit glow.
      const rv = this.routeView;
      if (rv && !td.outcome) {
        for (let i = 0; i < rv.path.length && nD < MAX_DOTS; i++) {
          const p = rv.path[i];
          const pulse = 0.5 + 0.5 * Math.sin(i * 0.8 - time * 6);
          this.m.compose(this.v.set(p.x + 0.5 - W / 2, this.ground(st, p.x, p.z) + 0.06, p.z + 0.5 - H / 2), this.q.identity(), this.s.setScalar(0.6 + pulse * 0.6));
          this.dots.setMatrixAt(nD, this.m); this.dots.setColorAt(nD, this.c.setRGB(1.2 * pulse + 0.3, 0.35 * pulse + 0.1, 0.1)); nD++;
        }
        const glow = 0.6 + Math.sin(time * 3) * 0.25;
        for (const [list, col] of [[rv.spawns, [1.4, 0.15, 0.1]], [rv.exits, [0.15, 1.2, 0.35]]] as const) {
          for (const i of list) {
            if (nE >= MAX_EDGE) break;
            const x = i % W, z = (i / W) | 0;
            this.m.compose(this.v.set(x + 0.5 - W / 2, this.ground(st, x, z) + 0.05, z + 0.5 - H / 2), this.q.identity(), this.s.set(1, 1, 1));
            this.edges.setMatrixAt(nE, this.m); this.edges.setColorAt(nE, this.c.setRGB(col[0] * glow, col[1] * glow, col[2] * glow)); nE++;
          }
        }
      }
    }
    // Explosions.
    this.boomList = this.boomList.filter((b) => time - b.t < 0.5);
    for (const b of this.boomList) {
      const k = (time - b.t) / 0.5, f = (1 - k) * (1 - k);
      this.m.compose(this.v.set(b.x - W / 2, 0.4, b.z - H / 2), this.q.identity(), this.s.setScalar(b.r * (0.4 + k * 0.8)));
      this.booms.setMatrixAt(nX, this.m); this.booms.setColorAt(nX, this.c.setRGB(1.6 * f, 0.7 * f, 0.15 * f)); nX++;
    }
    for (const [mesh, n] of [[this.walls, nW], [this.bands, nW], [this.bases, nT], [this.heads, nT], [this.barrels, nT], [this.pips, nP], [this.flames, nF], [this.burns, nB], [this.grenades, nG], [this.booms, nX], [this.hpBg, nZ], [this.hpFill, nZ], [this.dots, nD], [this.edges, nE]] as const) this.flush(mesh, n);

    // Tracers and arcs.
    this.lines = this.lines.filter((l) => time - l.t < 0.1);
    const pos = this.lineGeo.getAttribute('position') as THREE.BufferAttribute, col = this.lineGeo.getAttribute('color') as THREE.BufferAttribute;
    const nl = Math.min(MAX_LINES, this.lines.length);
    for (let i = 0; i < nl; i++) {
      const l = this.lines[i];
      pos.setXYZ(i * 2, l.a.x, l.a.y, l.a.z); pos.setXYZ(i * 2 + 1, l.b.x, l.b.y, l.b.z);
      col.setXYZ(i * 2, l.color.r, l.color.g, l.color.b); col.setXYZ(i * 2 + 1, l.color.r, l.color.g, l.color.b);
    }
    pos.needsUpdate = true; col.needsUpdate = true;
    this.lineGeo.setDrawRange(0, nl * 2);

    // Selected tower's range, and the placement ghost.
    const sp = selected !== null && td ? td.pieces.find((p) => p.id === selected) : undefined;
    const g = ghost;
    const ringFor = sp && sp.kind !== 'wall' ? { x: sp.x, z: sp.z, r: TOWERS[sp.kind].range[sp.level - 1] } : g && g.kind !== 'wall' ? { x: g.x, z: g.z, r: TOWERS[g.kind].range[0] } : null;
    this.ring.visible = !!ringFor;
    if (ringFor) { this.ring.position.set(ringFor.x + 0.5 - W / 2, 0.12, ringFor.z + 0.5 - H / 2); this.ring.scale.set(ringFor.r, 1, ringFor.r); }
    this.ghost.visible = !!g;
    if (g) {
      this.ghost.position.set(g.x + 0.5 - W / 2, td ? this.towerY(st, g.x, g.z) : 0, g.z + 0.5 - H / 2);
      this.ghost.scale.set(1, g.kind === 'wall' ? 1 : 1.3, 1);
      (this.ghost.material as THREE.MeshBasicMaterial).color.setHex(g.ok ? 0x5ad17a : 0xef5b5b);
    }
  }

  private line(a: THREE.Vector3, b: THREE.Vector3, t: number, hex: number) {
    this.lines.push({ a: a.clone(), b: b.clone(), t, color: new THREE.Color(hex).multiplyScalar(1.5) });
    if (this.lines.length > MAX_LINES) this.lines.shift();
  }
  /** Jagged lightning between two points. */
  private bolt(a: THREE.Vector3, b: THREE.Vector3, t: number) {
    let prev = a.clone();
    const n = 5;
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      const p = a.clone().lerp(b, k);
      if (i < n) p.add(new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.5));
      this.lines.push({ a: prev, b: p.clone(), t, color: new THREE.Color(0.6, 1.4, 2.2) });
      prev = p;
    }
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
  }

  private flush(m: THREE.InstancedMesh, n: number) {
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
}
