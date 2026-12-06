import * as THREE from 'three';
import type { Building, World } from '../sim/core/types';
import { hash2 } from '../sim/core/rng';
import { VoxelBuilder, shade } from './voxel';
import { FLOOR_H, HOUSE_ROOFS, HOUSE_WALLS, TRIM } from './palette';
import { makeGlowMesh, type GlowInstance } from './glow';

const BASE_Y = 0.1;

/** Local building frame: u runs along the front, v goes from the front inward. */
class Frame {
  W: number; D: number;
  private ox: number; private oz: number;
  private du: [number, number]; private dv: [number, number];
  constructor(public vb: VoxelBuilder, b: Building, world: World, inset = 0.06) {
    const x0 = b.x - world.width / 2 + inset, z0 = b.z - world.height / 2 + inset;
    const x1 = b.x + b.w - world.width / 2 - inset, z1 = b.z + b.d - world.height / 2 - inset;
    switch (b.facing) {
      case 'n': this.ox = x0; this.oz = z0; this.du = [1, 0]; this.dv = [0, 1]; this.W = x1 - x0; this.D = z1 - z0; break;
      case 's': this.ox = x1; this.oz = z1; this.du = [-1, 0]; this.dv = [0, -1]; this.W = x1 - x0; this.D = z1 - z0; break;
      case 'w': this.ox = x0; this.oz = z1; this.du = [0, -1]; this.dv = [1, 0]; this.W = z1 - z0; this.D = x1 - x0; break;
      default: this.ox = x1; this.oz = z0; this.du = [0, 1]; this.dv = [-1, 0]; this.W = z1 - z0; this.D = x1 - x0; break;
    }
  }
  p(u: number, y: number, v: number): number[] {
    return [this.ox + this.du[0] * u + this.dv[0] * v, y, this.oz + this.du[1] * u + this.dv[1] * v];
  }
  box(u0: number, y0: number, v0: number, u1: number, y1: number, v1: number, color: number | THREE.Color, ao?: number) {
    const a = this.p(u0, y0, v0), b = this.p(u1, y1, v1);
    this.vb.box(Math.min(a[0], b[0]), y0, Math.min(a[2], b[2]), Math.max(a[0], b[0]), y1, Math.max(a[2], b[2]), color, { ao });
  }
  /** World rotation (Y) of the outward normal of the given local face. */
  rot(face: 'front' | 'back' | 'left' | 'right'): number {
    const n = face === 'front' ? [-this.dv[0], -this.dv[1]] : face === 'back' ? this.dv : face === 'left' ? [-this.du[0], -this.du[1]] : this.du;
    return Math.atan2(n[0], n[1]);
  }
  /** True if (a,b,c) winds with its normal pointing back toward the building centre. */
  private inward(a: number[], b: number[], c: number[], centroid: number[]): boolean {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const d = [centroid[0] - this.W / 2, centroid[1], centroid[2] - this.D / 2];
    return n[0] * d[0] + n[1] * d[1] + n[2] * d[2] < 0;
  }
  quad(a: number[], b: number[], c: number[], d: number[], color: number | THREE.Color) {
    const cen = [0, 1, 2].map((i) => (a[i] + b[i] + c[i] + d[i]) / 4);
    if (this.inward(a, b, c, cen)) [a, b, c, d] = [d, c, b, a];
    this.vb.quad(this.p(a[0], a[1], a[2]), this.p(b[0], b[1], b[2]), this.p(c[0], c[1], c[2]), this.p(d[0], d[1], d[2]), color);
  }
  tri(a: number[], b: number[], c: number[], color: number | THREE.Color) {
    const cen = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3);
    if (this.inward(a, b, c, cen)) [a, b, c] = [c, b, a];
    this.vb.tri(this.p(a[0], a[1], a[2]), this.p(b[0], b[1], b[2]), this.p(c[0], c[1], c[2]), color);
  }
}

interface Ctx { world: World; vb: VoxelBuilder; windows: GlowInstance[]; lights: GlowInstance[] }

function windowAt(ctx: Ctx, f: Frame, b: Building, face: 'front' | 'back' | 'left' | 'right', along: number, y: number, w = 0.4, h = 0.46, frame = TRIM) {
  const out = 0.04;
  let u: number, v: number;
  switch (face) {
    case 'front': u = along; v = -out; break;
    case 'back': u = along; v = f.D + out; break;
    case 'left': u = -out; v = along; break;
    default: u = f.W + out; v = along; break;
  }
  // Frame (baked) then glass (instanced, can glow).
  const fw = w + 0.1, fh = h + 0.1, ft = 0.05;
  if (face === 'front' || face === 'back') f.box(u - fw / 2, y - fh / 2, v - ft, u + fw / 2, y + fh / 2, v + ft, frame, 0);
  else f.box(u - ft, y - fh / 2, v - fw / 2, u + ft, y + fh / 2, v + fw / 2, frame, 0);
  const [x, , z] = f.p(u + (face === 'left' ? -0.025 : face === 'right' ? 0.025 : 0), y, v + (face === 'front' ? -0.025 : face === 'back' ? 0.025 : 0));
  ctx.windows.push({ x, y, z, sx: w, sy: h, sz: 0.06, rotY: f.rot(face), color: 0xffd27a, building: b.id });
}

function windowRow(ctx: Ctx, f: Frame, b: Building, y: number, opts: { spacing?: number; w?: number; h?: number; skipDoor?: boolean; faces?: ('front' | 'back' | 'left' | 'right')[]; frame?: number } = {}) {
  const sp = opts.spacing ?? 0.9;
  for (const face of opts.faces ?? ['front', 'back', 'left', 'right'] as const) {
    const len = face === 'front' || face === 'back' ? f.W : f.D;
    const n = Math.max(1, Math.floor((len - 0.3) / sp));
    const start = (len - (n - 1) * sp) / 2;
    for (let i = 0; i < n; i++) {
      const a = start + i * sp;
      if (opts.skipDoor && face === 'front' && Math.abs(a - f.W / 2) < 0.45) continue;
      windowAt(ctx, f, b, face, a, y, opts.w, opts.h, opts.frame);
    }
  }
}

function door(f: Frame, color: number, w = 0.42, h = 0.62, frame = TRIM) {
  const c = f.W / 2;
  f.box(c - w / 2 - 0.06, BASE_Y, -0.05, c + w / 2 + 0.06, BASE_Y + h + 0.06, 0.02, frame, 0);
  f.box(c - w / 2, BASE_Y, -0.07, c + w / 2, BASE_Y + h, 0.0, color, 0.1);
  f.box(c + w / 2 - 0.1, BASE_Y + h * 0.45, -0.1, c + w / 2 - 0.05, BASE_Y + h * 0.52, -0.06, 0xe9c46a, 0);
}

function gableRoof(f: Frame, y: number, color: number, wallColor: number, overhang = 0.18) {
  const alongU = f.W >= f.D;
  const span = alongU ? f.D : f.W;
  const rh = Math.min(1.1, span * 0.42);
  const o = overhang;
  const top = y + rh;
  const dark = shade(color, 0.82);
  if (alongU) {
    const m = f.D / 2;
    f.quad([-o, y - 0.08, -o], [f.W + o, y - 0.08, -o], [f.W + o, top, m], [-o, top, m], color);
    f.quad([f.W + o, y - 0.08, f.D + o], [-o, y - 0.08, f.D + o], [-o, top, m], [f.W + o, top, m], dark);
    f.tri([0, y, 0], [0, y, f.D], [0, top - 0.02, m], wallColor);
    f.tri([f.W, y, f.D], [f.W, y, 0], [f.W, top - 0.02, m], wallColor);
    f.box(-o - 0.02, top - 0.05, m - 0.07, f.W + o + 0.02, top + 0.06, m + 0.07, shade(color, 0.6), 0);
  } else {
    const m = f.W / 2;
    f.quad([-o, y - 0.08, f.D + o], [-o, y - 0.08, -o], [m, top, -o], [m, top, f.D + o], color);
    f.quad([f.W + o, y - 0.08, -o], [f.W + o, y - 0.08, f.D + o], [m, top, f.D + o], [m, top, -o], dark);
    f.tri([0, y, 0], [f.W, y, 0], [m, top - 0.02, 0], wallColor);
    f.tri([f.W, y, f.D], [0, y, f.D], [m, top - 0.02, f.D], wallColor);
    f.box(m - 0.07, top - 0.05, -o - 0.02, m + 0.07, top + 0.06, f.D + o + 0.02, shade(color, 0.6), 0);
  }
  return top;
}

function flatRoof(f: Frame, y: number, roof: number, parapet: number, r: number, details = true) {
  f.box(0, y, 0, f.W, y + 0.04, f.D, roof, 0);
  const p = 0.12, ph = 0.18;
  f.box(-0.03, y, -0.03, f.W + 0.03, y + ph, p, parapet);
  f.box(-0.03, y, f.D - p, f.W + 0.03, y + ph, f.D + 0.03, parapet);
  f.box(-0.03, y, p, p, y + ph, f.D - p, parapet);
  f.box(f.W - p, y, p, f.W + 0.03, y + ph, f.D - p, parapet);
  if (!details) return;
  const n = 1 + Math.floor(r * 3);
  for (let i = 0; i < n; i++) {
    const u = 0.5 + ((i * 0.37 + r) % 1) * (f.W - 1.2), v = 0.5 + ((i * 0.61 + r * 1.7) % 1) * (f.D - 1.2);
    f.box(u, y, v, u + 0.45, y + 0.28, v + 0.35, 0xc9ccd1);
    f.box(u + 0.08, y + 0.28, v + 0.08, u + 0.37, y + 0.31, v + 0.27, 0x8d939b, 0);
  }
}

function floorBands(f: Frame, floors: number, color: number) {
  for (let k = 1; k < floors; k++) {
    const y = BASE_Y + k * FLOOR_H;
    f.box(-0.03, y - 0.04, -0.03, f.W + 0.03, y + 0.04, f.D + 0.03, color, 0);
  }
}

function corners(f: Frame, top: number, color: number) {
  const t = 0.09;
  for (const [u, v] of [[0, 0], [f.W, 0], [0, f.D], [f.W, f.D]]) f.box(u - t, BASE_Y, v - t, u + t, top, v + t, color, 0.1);
}

function awning(f: Frame, u0: number, u1: number, y: number, depth: number, a: number, b: number) {
  const n = Math.max(2, Math.round((u1 - u0) / 0.22));
  const w = (u1 - u0) / n;
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? a : b;
    f.quad([u0 + i * w, y - 0.22, -depth], [u0 + (i + 1) * w, y - 0.22, -depth], [u0 + (i + 1) * w, y, 0], [u0 + i * w, y, 0], c);
    f.box(u0 + i * w, y - 0.3, -depth - 0.01, u0 + (i + 1) * w, y - 0.22, -depth + 0.02, c, 0);
  }
}

function sign(f: Frame, y: number, w: number, color: number, text: number) {
  const c = f.W / 2;
  f.box(c - w / 2, y, -0.1, c + w / 2, y + 0.26, 0.0, color);
  for (let i = 0; i < 4; i++) {
    const s = c - w / 2 + 0.15 + i * ((w - 0.3) / 4);
    f.box(s, y + 0.08, -0.12, s + (w - 0.3) / 4 - 0.07, y + 0.18, -0.1, text, 0);
  }
}

function flag(ctx: Ctx, f: Frame, u: number, v: number, h: number, color: number) {
  f.box(u - 0.03, BASE_Y, v - 0.03, u + 0.03, BASE_Y + h, v + 0.03, 0xeeeeee, 0);
  f.box(u + 0.03, BASE_Y + h - 0.32, v - 0.01, u + 0.45, BASE_Y + h - 0.04, v + 0.01, color, 0);
  void ctx;
}

// ------------------------------------------------------------------ kinds

function house(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = HOUSE_WALLS[b.style % HOUSE_WALLS.length];
  const roof = HOUSE_ROOFS[(b.style >> 3) % HOUSE_ROOFS.length];
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(-0.06, 0.06, -0.06, f.W + 0.06, BASE_Y + 0.08, f.D + 0.06, 0xa8a196);
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  corners(f, top, TRIM);
  floorBands(f, b.floors, TRIM);
  door(f, [0x8b4a2b, 0x2f5d8c, 0xc0392b, 0x2d6a4f][b.style % 4]);
  // porch roof + step
  const c = f.W / 2;
  f.box(c - 0.45, BASE_Y + 0.72, -0.35, c + 0.45, BASE_Y + 0.79, 0.02, shade(roof, 0.9));
  f.box(c - 0.38, 0.06, -0.28, c + 0.38, BASE_Y + 0.04, 0.0, 0xcfc8bb);
  for (let k = 0; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.5, { skipDoor: k === 0, spacing: 1.0 });
  // flower boxes under the front ground-floor windows
  const roofTop = gableRoof(f, top, roof, wall);
  if (r > 0.35) {
    const u = f.W * (r > 0.7 ? 0.22 : 0.75);
    const v = f.D * 0.35;
    f.box(u - 0.12, top, v - 0.12, u + 0.12, roofTop + 0.1, v + 0.12, 0xa0522d);
    f.box(u - 0.15, roofTop + 0.1, v - 0.15, u + 0.15, roofTop + 0.16, v + 0.15, 0x5b3a29, 0);
  }
}

function apartment(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = [0xd98e73, 0xe8dcc6, 0xc9b8a3, 0xa7c4d4, 0xe3b58f][b.style % 5];
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  floorBands(f, b.floors, shade(wall, 0.85).getHex());
  corners(f, top, shade(wall, 0.8).getHex());
  door(f, 0x3d405b, 0.6);
  f.box(f.W / 2 - 0.6, BASE_Y + 0.75, -0.45, f.W / 2 + 0.6, BASE_Y + 0.82, 0.0, 0x6d6875);
  for (let k = 0; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.5, { skipDoor: k === 0, spacing: 0.85 });
  // balconies
  for (let k = 1; k < b.floors; k++) {
    for (let a = 0.9; a < f.W - 0.6; a += 1.7) {
      const y = BASE_Y + k * FLOOR_H + 0.06;
      f.box(a - 0.35, y, -0.35, a + 0.35, y + 0.06, 0, 0xd8d8d8);
      f.box(a - 0.35, y + 0.06, -0.37, a + 0.35, y + 0.3, -0.33, 0x5c677d, 0);
    }
  }
  flatRoof(f, top, 0x8f8a84, shade(wall, 0.8).getHex(), r);
  // water tower
  const u = f.W * 0.7, v = f.D * 0.6;
  for (const [du, dv] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]) f.box(u + du - 0.03, top, v + dv - 0.03, u + du + 0.03, top + 0.4, v + dv + 0.03, 0x5b4636, 0);
  f.box(u - 0.08, top + 0.4, v - 0.08, u + 0.58, top + 0.95, v + 0.58, 0x9c6b46);
  f.box(u - 0.12, top + 0.95, v - 0.12, u + 0.62, top + 1.05, v + 0.62, 0x6b4a32, 0);
}

function hospital(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = 0xf4f6f8;
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  floorBands(f, b.floors, 0x7fb7e6);
  for (let k = 0; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.5, { skipDoor: k === 0, spacing: 0.75, w: 0.5, frame: 0xdfe7ef });
  // entrance canopy
  const c = f.W / 2;
  f.box(c - 1.2, BASE_Y + 0.8, -1.1, c + 1.2, BASE_Y + 0.9, 0, 0xe8edf2);
  f.box(c - 1.2, BASE_Y + 0.9, -1.1, c + 1.2, BASE_Y + 0.96, -1.0, 0xe63946, 0);
  for (const u of [c - 1.1, c + 1.05]) f.box(u, BASE_Y, -1.05, u + 0.08, BASE_Y + 0.8, -0.97, 0xcfd6dd, 0);
  door(f, 0x7fb7e6, 0.9, 0.7);
  // red cross sign on the facade
  const y = top - 0.55;
  f.box(c - 0.42, y - 0.42, -0.1, c + 0.42, y + 0.42, 0.0, 0xffffff);
  f.box(c - 0.32, y - 0.1, -0.13, c + 0.32, y + 0.1, -0.1, 0xe63946, 0);
  f.box(c - 0.1, y - 0.32, -0.13, c + 0.1, y + 0.32, -0.1, 0xe63946, 0);
  flatRoof(f, top, 0xb7bcc2, 0xe3e8ed, r, false);
  // helipad
  const hu = f.W * 0.6, hv = f.D * 0.55, hs = Math.min(f.W, f.D) * 0.32;
  f.box(hu - hs, top + 0.04, hv - hs, hu + hs, top + 0.08, hv + hs, 0x4b5563, 0);
  f.box(hu - hs * 0.45, top + 0.08, hv - hs * 0.55, hu - hs * 0.3, top + 0.1, hv + hs * 0.55, 0xffffff, 0);
  f.box(hu + hs * 0.3, top + 0.08, hv - hs * 0.55, hu + hs * 0.45, top + 0.1, hv + hs * 0.55, 0xffffff, 0);
  f.box(hu - hs * 0.3, top + 0.08, hv - 0.07, hu + hs * 0.3, top + 0.1, hv + 0.07, 0xffffff, 0);
  const [lx, , lz] = f.p(c, 0, -0.15);
  ctx.lights.push({ x: lx, y: y, z: lz, sx: 0.01, sy: 0.01, sz: 0.01, rotY: 0, color: 0xff3344, building: b.id });
}

function police(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = 0x34507f;
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  f.box(-0.03, top - 0.35, -0.03, f.W + 0.03, top, f.D + 0.03, 0xf2f2f2);
  corners(f, top, 0x27406a);
  for (let k = 0; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.48, { skipDoor: k === 0, spacing: 0.85 });
  door(f, 0x1f2d45, 0.6);
  sign(f, BASE_Y + 0.78, 1.4, 0xf2f2f2, 0x34507f);
  flatRoof(f, top, 0x7e8794, 0x27406a, r);
  // rooftop light bar
  const c = f.W / 2;
  const add = (du: number, color: number) => {
    const [x, , z] = f.p(c + du, 0, 0.3);
    ctx.lights.push({ x, y: top + 0.25, z, sx: 0.22, sy: 0.12, sz: 0.12, rotY: f.rot('front'), color, building: b.id });
  };
  add(-0.13, 0xff2030); add(0.13, 0x2060ff);
  flag(ctx, f, f.W + 0.5, -0.8, 2.2, 0x2a5caa);
}

function firestation(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = 0xb83227;
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  f.box(-0.03, top - 0.25, -0.03, f.W + 0.03, top, f.D + 0.03, 0xf0e6d2);
  corners(f, top, 0x8e2a20);
  // garage doors
  const n = Math.max(1, Math.floor((f.W - 0.6) / 1.1));
  for (let i = 0; i < n; i++) {
    const u = 0.4 + i * 1.1;
    f.box(u, BASE_Y, -0.04, u + 0.9, BASE_Y + 0.85, 0.0, 0xe9ecef);
    for (let s = 1; s < 5; s++) f.box(u, BASE_Y + s * 0.17, -0.06, u + 0.9, BASE_Y + s * 0.17 + 0.02, -0.04, 0xadb5bd, 0);
  }
  windowRow(ctx, f, b, BASE_Y + FLOOR_H + 0.48, { spacing: 0.85 });
  windowRow(ctx, f, b, BASE_Y + 0.5, { faces: ['back', 'left', 'right'] });
  flatRoof(f, top, 0x6c757d, 0x8e2a20, r, false);
  // hose tower
  const tu = f.W - 0.9, tv = f.D - 0.9;
  f.box(tu, top, tv, tu + 0.8, top + 1.4, tv + 0.8, wall);
  f.box(tu - 0.06, top + 1.4, tv - 0.06, tu + 0.86, top + 1.52, tv + 0.86, 0xf0e6d2);
  const [x, , z] = f.p(f.W / 2, 0, -0.06);
  ctx.lights.push({ x, y: BASE_Y + 1.0, z, sx: 0.5, sy: 0.08, sz: 0.06, rotY: f.rot('front'), color: 0xffb703, building: b.id });
}

function school(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = 0xc8693f;
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  floorBands(f, b.floors, TRIM);
  f.box(-0.04, top - 0.12, -0.04, f.W + 0.04, top, f.D + 0.04, TRIM);
  corners(f, top, 0xf1e3d3);
  for (let k = 0; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.5, { skipDoor: k === 0, spacing: 0.8, w: 0.5, h: 0.5 });
  door(f, 0x2a6f97, 0.7, 0.7);
  flatRoof(f, top, 0x7b6f68, 0xa8532f, r, false);
  // clock tower
  const c = f.W / 2;
  f.box(c - 0.55, top, 0.1, c + 0.55, top + 1.3, 1.2, wall);
  f.box(c - 0.6, top + 1.25, 0.05, c + 0.6, top + 1.33, 1.25, TRIM, 0);
  const ty = top + 1.33;
  f.quad([c - 0.62, ty, 0.03], [c + 0.62, ty, 0.03], [c, ty + 0.75, 0.65], [c - 0.0, ty + 0.75, 0.65], 0x2f4858);
  f.quad([c + 0.62, ty, 1.27], [c - 0.62, ty, 1.27], [c, ty + 0.75, 0.65], [c, ty + 0.75, 0.65], 0x24394a);
  f.tri([c + 0.62, ty, 0.03], [c + 0.62, ty, 1.27], [c, ty + 0.75, 0.65], 0x2a4153);
  f.tri([c - 0.62, ty, 1.27], [c - 0.62, ty, 0.03], [c, ty + 0.75, 0.65], 0x2a4153);
  f.box(c - 0.32, top + 0.55, 0.05, c + 0.32, top + 1.15, 0.1, 0xfffbea);
  f.box(c - 0.03, top + 0.84, 0.0, c + 0.03, top + 1.08, 0.05, 0x222222, 0);
  f.box(c - 0.03, top + 0.82, 0.0, c + 0.2, top + 0.88, 0.05, 0x222222, 0);
  flag(ctx, f, -0.6, -1.0, 2.4, 0xe63946);
}

function supermarket(ctx: Ctx, b: Building, f: Frame, r: number) {
  const wall = 0xf3f1ea;
  const top = BASE_Y + 1.35;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  f.box(-0.04, top - 0.4, -0.06, f.W + 0.04, top + 0.1, f.D + 0.04, 0x2a9d58);
  // glass storefront
  const [gx, , gz] = f.p(f.W / 2, 0, -0.03);
  ctx.windows.push({ x: gx, y: BASE_Y + 0.5, z: gz, sx: f.W - 1.0, sy: 0.75, sz: 0.06, rotY: f.rot('front'), color: 0xffffff, building: b.id });
  f.box(0.4, BASE_Y + 0.9, -0.08, f.W - 0.4, BASE_Y + 0.95, 0, 0xd6d3c8, 0);
  awning(f, 0.3, f.W - 0.3, top - 0.42, 0.45, 0x2a9d58, 0xf3f1ea);
  door(f, 0x264653, 0.8, 0.75);
  windowRow(ctx, f, b, BASE_Y + 0.55, { faces: ['left', 'right'], spacing: 1.4 });
  flatRoof(f, top + 0.1, 0xa9a59b, 0xdedbd2, r);
  // giant sign letters block
  sign(f, top + 0.12, Math.min(3.2, f.W * 0.5), 0xf7b801, 0x1f6f43);
}

function warehouse(ctx: Ctx, b: Building, f: Frame) {
  const wall = 0x8597ad;
  const top = BASE_Y + 1.8;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  for (let u = 0.15; u < f.W; u += 0.3) { f.box(u, BASE_Y, -0.04, u + 0.1, top, 0, 0x76889e, 0); f.box(u, BASE_Y, f.D, u + 0.1, top, f.D + 0.04, 0x76889e, 0); }
  for (let v = 0.15; v < f.D; v += 0.3) { f.box(-0.04, BASE_Y, v, 0, top, v + 0.1, 0x76889e, 0); f.box(f.W, BASE_Y, v, f.W + 0.04, top, v + 0.1, 0x76889e, 0); }
  const n = Math.max(1, Math.floor((f.W - 1) / 1.3));
  for (let i = 0; i < n; i++) {
    const u = 0.6 + i * 1.3;
    if (Math.abs(u + 0.5 - f.W / 2) < 0.6) continue;
    f.box(u, BASE_Y, -0.08, u + 1.0, BASE_Y + 1.1, 0, 0x3f4752);
    f.box(u - 0.1, BASE_Y + 1.1, -0.35, u + 1.1, BASE_Y + 1.18, 0, 0xf4a261);
    f.box(u - 0.05, 0.06, -0.5, u + 1.05, BASE_Y + 0.25, -0.08, 0x6c757d);
  }
  door(f, 0x2b2d42, 0.45);
  const rise = Math.min(0.7, f.D * 0.12);
  f.quad([-0.15, top, -0.15], [f.W + 0.15, top, -0.15], [f.W + 0.15, top + rise, f.D / 2], [-0.15, top + rise, f.D / 2], 0x9aa5b1);
  f.quad([f.W + 0.15, top, f.D + 0.15], [-0.15, top, f.D + 0.15], [-0.15, top + rise, f.D / 2], [f.W + 0.15, top + rise, f.D / 2], 0x87929e);
  f.tri([0, top, 0], [0, top, f.D], [0, top + rise, f.D / 2], wall);
  f.tri([f.W, top, f.D], [f.W, top, 0], [f.W, top + rise, f.D / 2], wall);
  const [x, , z] = f.p(f.W / 2, 0, -0.1);
  ctx.lights.push({ x, y: BASE_Y + 0.85, z, sx: 0.3, sy: 0.08, sz: 0.06, rotY: f.rot('front'), color: 0xffe8a3, building: b.id });
}

function commercial(ctx: Ctx, b: Building, f: Frame, r: number) {
  const pal: Record<string, number[]> = {
    cafe: [0xf6e7cb, 0xdfe7d1, 0xf4d6cc], diner: [0xe7f2f0, 0xfdf0d5], shop: [0xfff1d0, 0xd4e4f7, 0xf7d6e0, 0xe2f0cb],
  };
  const wall = (pal[b.kind] ?? pal.shop)[b.style % (pal[b.kind] ?? pal.shop).length];
  const accents = [0xd62828, 0x2a9d8f, 0x264653, 0xe76f51, 0x6a4c93, 0x1d3557];
  const accent = accents[(b.style >> 2) % accents.length];
  const top = BASE_Y + b.floors * FLOOR_H + 0.15;
  f.box(0, BASE_Y, 0, f.W, top, f.D, wall);
  if (b.kind === 'diner') {
    f.box(-0.04, BASE_Y + 0.82, -0.04, f.W + 0.04, BASE_Y + 0.92, f.D + 0.04, 0xadb5bd, 0);
    f.box(-0.04, top - 0.2, -0.04, f.W + 0.04, top, f.D + 0.04, 0x2ec4b6);
  }
  corners(f, top, shade(wall, 0.85).getHex());
  // storefront glass
  const [gx, , gz] = f.p(f.W / 2, 0, -0.03);
  ctx.windows.push({ x: gx, y: BASE_Y + 0.42, z: gz, sx: f.W - 0.8, sy: 0.5, sz: 0.06, rotY: f.rot('front'), color: 0xffffff, building: b.id });
  door(f, accent, 0.4, 0.6);
  for (let k = 1; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.5, { faces: ['front'], spacing: 0.8 });
  windowRow(ctx, f, b, BASE_Y + 0.5, { faces: ['left', 'right', 'back'], spacing: 1.0 });
  awning(f, 0.15, f.W - 0.15, BASE_Y + 0.95, 0.42, accent, 0xffffff);
  sign(f, BASE_Y + 1.0, Math.min(1.6, f.W - 0.6), accent, 0xffffff);
  flatRoof(f, top, 0x9d978d, shade(wall, 0.8).getHex(), r);
  // outdoor café tables
  if (b.kind === 'cafe' || b.kind === 'diner') {
    for (const u of [0.55, f.W - 0.55]) {
      const v = -0.75;
      f.box(u - 0.03, 0.1, v - 0.03, u + 0.03, 0.4, v + 0.03, 0x444444, 0);
      f.box(u - 0.2, 0.4, v - 0.2, u + 0.2, 0.44, v + 0.2, 0xffffff, 0);
      f.box(u - 0.02, 0.44, v - 0.02, u + 0.02, 0.85, v + 0.02, 0xcccccc, 0);
      f.box(u - 0.35, 0.85, v - 0.35, u + 0.35, 0.9, v + 0.35, accent, 0);
    }
  }
}

function office(ctx: Ctx, b: Building, f: Frame, r: number) {
  const glass = [0x2b4a6f, 0x2f5d62, 0x3d405b][b.style % 3];
  const top = BASE_Y + b.floors * FLOOR_H;
  f.box(0, BASE_Y, 0, f.W, top, f.D, glass);
  floorBands(f, b.floors, 0xd8dde3);
  corners(f, top, 0xd8dde3);
  f.box(-0.08, BASE_Y, -0.08, f.W + 0.08, BASE_Y + 0.12, f.D + 0.08, 0xd8dde3);
  for (let k = 0; k < b.floors; k++) windowRow(ctx, f, b, BASE_Y + k * FLOOR_H + 0.5, { skipDoor: k === 0, spacing: 0.55, w: 0.42, h: 0.62, frame: 0xb8c2cc });
  door(f, 0x9fb8c9, 0.6, 0.7, 0xd8dde3);
  flatRoof(f, top, 0x7d838a, 0xd8dde3, r);
  const u = f.W * 0.35, v = f.D * 0.5;
  f.box(u, top, v, u + 1.0, top + 0.6, v + 0.8, 0xbfc5cc);
  f.box(u + 0.45, top + 0.6, v + 0.35, u + 0.52, top + 2.2, v + 0.42, 0xdddddd, 0);
  const [x, , z] = f.p(u + 0.485, 0, v + 0.385);
  ctx.lights.push({ x, y: top + 2.25, z, sx: 0.1, sy: 0.1, sz: 0.1, rotY: 0, color: 0xff2a2a, building: b.id });
}

export interface BuildingMeshes { group: THREE.Group; windows: THREE.InstancedMesh; windowInfo: GlowInstance[]; lights: GlowInstance[] }

export function buildBuildings(world: World, extraLights: GlowInstance[]): BuildingMeshes {
  const vb = new VoxelBuilder();
  const ctx: Ctx = { world, vb, windows: [], lights: extraLights };
  for (const b of world.buildings) {
    const f = new Frame(vb, b, world);
    const r = hash2(b.x, b.z, b.style);
    switch (b.kind) {
      case 'house': house(ctx, b, f, r); break;
      case 'apartment': apartment(ctx, b, f, r); break;
      case 'hospital': hospital(ctx, b, f, r); break;
      case 'police': police(ctx, b, f, r); break;
      case 'firestation': firestation(ctx, b, f, r); break;
      case 'school': school(ctx, b, f, r); break;
      case 'supermarket': supermarket(ctx, b, f, r); break;
      case 'warehouse': warehouse(ctx, b, f); break;
      case 'office': office(ctx, b, f, r); break;
      default: commercial(ctx, b, f, r);
    }
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02 });
  const mesh = new THREE.Mesh(vb.build(), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'buildings';
  const windows = makeGlowMesh(ctx.windows, 'window');
  const group = new THREE.Group();
  group.add(mesh, windows);
  return { group, windows, windowInfo: ctx.windows, lights: ctx.lights };
}

/** Light windows according to real occupancy (night uniform handles day/night). */
export function updateWindowLights(meshes: BuildingMeshes, world: World) {
  const c = new THREE.Color();
  const warm = [0xffd27a, 0xffe2a8, 0xffc35c, 0xfff0c9];
  meshes.windowInfo.forEach((w, i) => {
    const b = world.buildings[w.building];
    const occ = b.occupants.length;
    const always = b.kind === 'hospital' || b.kind === 'police' || b.kind === 'firestation';
    const p = always ? 0.75 : occ > 0 ? Math.min(0.9, 0.35 + occ * 0.15) : b.kind === 'office' ? 0.08 : 0.02;
    const h = hash2(i, w.building, 7);
    c.setHex(h < p ? warm[Math.floor(h * 97) % warm.length] : 0x000000);
    meshes.windows.setColorAt(i, c);
  });
  if (meshes.windows.instanceColor) meshes.windows.instanceColor.needsUpdate = true;
}
