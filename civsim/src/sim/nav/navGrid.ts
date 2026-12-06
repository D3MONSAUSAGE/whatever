import { Tile } from '../core/types';
import type { World } from '../core/types';
import { BLOCKING_PROPS } from '../world/generate';

/** Movement cost per tile type; 0 = not walkable. */
const COST: Record<number, number> = {
  [Tile.Grass]: 2, [Tile.Road]: 6, [Tile.Sidewalk]: 1, [Tile.Yard]: 1.8, [Tile.Building]: 0,
  [Tile.Park]: 1.4, [Tile.Water]: 0, [Tile.Path]: 1, [Tile.Plaza]: 1, [Tile.Forest]: 3,
  [Tile.Sand]: 2, [Tile.Crosswalk]: 1.2, [Tile.Parking]: 1.3, [Tile.Playground]: 1.3,
};

/** Derived, never saved: rebuilt from World whenever a world is loaded. */
export class NavGrid {
  readonly w: number;
  readonly h: number;
  readonly cost: Float32Array;

  constructor(world: World) {
    this.w = world.width; this.h = world.height;
    this.cost = new Float32Array(this.w * this.h);
    for (let i = 0; i < world.tiles.length; i++) this.cost[i] = COST[world.tiles[i]] ?? 0;
    for (const p of world.props) if (BLOCKING_PROPS.has(p.kind)) this.cost[p.z * this.w + p.x] = 0;
    for (const b of world.buildings) this.cost[b.door.z * this.w + b.door.x] = Math.max(1, this.cost[b.door.z * this.w + b.door.x]);
  }

  walkable(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.w && z < this.h && this.cost[z * this.w + x] > 0;
  }

  /** Connected-component labels over walkable tiles (4-neighbour). */
  components(): Int32Array {
    const lab = new Int32Array(this.w * this.h).fill(-1);
    let next = 0;
    const stack: number[] = [];
    for (let i = 0; i < lab.length; i++) {
      if (lab[i] !== -1 || this.cost[i] === 0) continue;
      lab[i] = next; stack.push(i);
      while (stack.length) {
        const c = stack.pop()!;
        const x = c % this.w, z = (c / this.w) | 0;
        const nb = [x > 0 ? c - 1 : -1, x < this.w - 1 ? c + 1 : -1, z > 0 ? c - this.w : -1, z < this.h - 1 ? c + this.w : -1];
        for (const n of nb) if (n >= 0 && lab[n] === -1 && this.cost[n] > 0) { lab[n] = next; stack.push(n); }
      }
      next++;
    }
    return lab;
  }
}
