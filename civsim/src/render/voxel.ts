import * as THREE from 'three';

const tmp = new THREE.Color();

/**
 * Accumulates boxes, quads and triangles with per-vertex colours into a single
 * BufferGeometry (one draw call). Applies a cheap baked "ambient occlusion"
 * gradient: vertices near the bottom of a box are slightly darker.
 */
export class VoxelBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  private v(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color, shade: number) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
  }

  /** Axis-aligned box from min corner to max corner. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number | THREE.Color, opts: { ao?: number; skipBottom?: boolean } = {}) {
    const c = color instanceof THREE.Color ? color : tmp.setHex(color);
    const ao = opts.ao ?? 0.18;
    const lo = 1 - ao;
    const faces: [number, number, number, number[][]][] = [
      [0, 1, 0, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]],
      [0, 0, 1, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
      [0, 0, -1, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
      [1, 0, 0, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]],
      [-1, 0, 0, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
    ];
    if (!opts.skipBottom) faces.push([0, -1, 0, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]]);
    for (const [nx, ny, nz, vs] of faces) {
      const base = this.pos.length / 3;
      for (const [x, y, z] of vs) this.v(x, y, z, nx, ny, nz, c, ny === 0 && y === y0 ? lo : 1);
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  /** Box by centre/size convenience. */
  cbox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: number | THREE.Color, opts?: { ao?: number; skipBottom?: boolean }) {
    this.box(cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, color, opts);
  }

  /** Planar quad (counter-clockwise when viewed from the front). */
  quad(a: number[], b: number[], c: number[], d: number[], color: number | THREE.Color, shades: [number, number, number, number] = [1, 1, 1, 1]) {
    const col = color instanceof THREE.Color ? color : tmp.setHex(color);
    const n = normalOf(a, b, c);
    const base = this.pos.length / 3;
    [a, b, c, d].forEach((p, i) => this.v(p[0], p[1], p[2], n[0], n[1], n[2], col, shades[i]));
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  tri(a: number[], b: number[], c: number[], color: number | THREE.Color) {
    const col = color instanceof THREE.Color ? color : tmp.setHex(color);
    const n = normalOf(a, b, c);
    const base = this.pos.length / 3;
    [a, b, c].forEach((p) => this.v(p[0], p[1], p[2], n[0], n[1], n[2], col, 1));
    this.idx.push(base, base + 1, base + 2);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

function normalOf(a: number[], b: number[], c: number[]): number[] {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** Multiply a hex colour's brightness, returning a THREE.Color. */
export function shade(hex: number, f: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(f);
}
/** Deterministic small colour jitter for natural variation. */
export function jitter(hex: number, amount: number, r: number): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return c.setHSL(hsl.h + (r - 0.5) * amount * 0.15, hsl.s, Math.min(1, Math.max(0, hsl.l + (r - 0.5) * amount)));
}
