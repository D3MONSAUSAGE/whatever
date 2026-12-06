import type { NavGrid } from './navGrid';

const SQRT2 = Math.SQRT2;
const DIRS: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2]];

/** Reusable scratch buffers so pathfinding does not allocate per call. */
let gScore: Float32Array | null = null;
let came: Int32Array | null = null;
let stamp: Uint32Array | null = null;
let closedStamp: Uint32Array | null = null;
let gen = 0;

/** Binary min-heap of node indices keyed by f. */
class Heap {
  idx: number[] = []; f: number[] = [];
  push(i: number, f: number) {
    const a = this.idx, b = this.f;
    let n = a.length; a.push(i); b.push(f);
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (b[p] <= f) break;
      a[n] = a[p]; b[n] = b[p]; n = p;
    }
    a[n] = i; b[n] = f;
  }
  pop(): number {
    const a = this.idx, b = this.f;
    const top = a[0];
    const li = a.pop()!, lf = b.pop()!;
    if (a.length) {
      let n = 0;
      for (;;) {
        const l = 2 * n + 1, r = l + 1;
        let m = n, mf = lf;
        if (l < a.length && b[l] < mf) { m = l; mf = b[l]; }
        if (r < a.length && b[r] < mf) { m = r; mf = b[r]; }
        if (m === n) break;
        a[n] = a[m]; b[n] = b[m]; n = m;
      }
      a[n] = li; b[n] = lf;
    }
    return top;
  }
  get size() { return this.idx.length; }
}

/**
 * A* over the nav grid with octile moves (no corner cutting). Deterministic:
 * fixed neighbour order and strict heap comparisons. Returns tile path including
 * start and goal, or null if unreachable.
 */
export function findPath(grid: NavGrid, sx: number, sz: number, gx: number, gz: number, maxExpand = 40000): { x: number; z: number }[] | null {
  const W = grid.w, N = grid.w * grid.h;
  if (!grid.walkable(gx, gz)) return null;
  if (!gScore || gScore.length !== N) {
    gScore = new Float32Array(N); came = new Int32Array(N); stamp = new Uint32Array(N); closedStamp = new Uint32Array(N);
  }
  gen++;
  const g = gScore, cf = came!, st = stamp!, cl = closedStamp!;
  const start = sz * W + sx, goal = gz * W + gx;
  const h = (x: number, z: number) => {
    const dx = Math.abs(x - gx), dz = Math.abs(z - gz);
    return (dx + dz) + (SQRT2 - 2) * Math.min(dx, dz);
  };
  const heap = new Heap();
  g[start] = 0; st[start] = gen; cf[start] = -1;
  heap.push(start, h(sx, sz));
  let expanded = 0;
  while (heap.size) {
    const c = heap.pop();
    if (cl[c] === gen) continue;
    cl[c] = gen;
    if (c === goal) break;
    if (++expanded > maxExpand) return null;
    const x = c % W, z = (c / W) | 0;
    for (const [dx, dz, m] of DIRS) {
      const nx = x + dx, nz = z + dz;
      if (!grid.walkable(nx, nz)) continue;
      if (dx !== 0 && dz !== 0 && (!grid.walkable(x + dx, z) || !grid.walkable(x, z + dz))) continue;
      const n = nz * W + nx;
      if (cl[n] === gen) continue;
      const cost = g[c] + m * (grid.cost[n] + grid.cost[c]) * 0.5;
      if (st[n] !== gen || cost < g[n]) {
        st[n] = gen; g[n] = cost; cf[n] = c;
        heap.push(n, cost + h(nx, nz));
      }
    }
  }
  if (cl[goal] !== gen) return null;
  const out: { x: number; z: number }[] = [];
  for (let c = goal; c !== -1; c = cf[c]) out.push({ x: c % W, z: (c / W) | 0 });
  return out.reverse();
}
