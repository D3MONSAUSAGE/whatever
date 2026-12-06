import { Tile } from '../core/types';
import type { World } from '../core/types';
import { NavGrid } from '../nav/navGrid';

export interface ValidationReport { ok: boolean; errors: string[]; stats: Record<string, number> }

/** Structural checks on a generated world. Pure and cheap enough to run on every generation. */
export function validateWorld(world: World, nav = new NavGrid(world)): ValidationReport {
  const errors: string[] = [];
  const W = world.width;
  const labels = nav.components();
  const at = (x: number, z: number) => world.tiles[z * W + x];
  let mainLabel = -1;
  for (const b of world.buildings) {
    const { x, z } = b.door;
    if (!nav.walkable(x, z)) { errors.push(`${b.name}: door tile (${x},${z}) not walkable`); continue; }
    const adj = [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]].some(([ax, az]) => ax >= b.x && ax < b.x + b.w && az >= b.z && az < b.z + b.d);
    if (!adj) errors.push(`${b.name}: door not adjacent to footprint`);
    const l = labels[z * W + x];
    if (mainLabel === -1) mainLabel = l;
    else if (l !== mainLabel) errors.push(`${b.name}: door unreachable from the rest of town`);
    for (let zz = b.z; zz < b.z + b.d; zz++) for (let xx = b.x; xx < b.x + b.w; xx++) if (at(xx, zz) !== Tile.Building) errors.push(`${b.name}: footprint tile (${xx},${zz}) overwritten`);
  }
  const need = ['house', 'hospital', 'police', 'school', 'supermarket', 'warehouse'];
  for (const k of need) if (!world.buildings.some((b) => b.kind === k)) errors.push(`missing building kind: ${k}`);
  if (!world.parks.length) errors.push('no park');
  const count = (t: Tile) => world.tiles.filter((v) => v === t).length;
  return {
    ok: errors.length === 0,
    errors,
    stats: { buildings: world.buildings.length, props: world.props.length, roads: count(Tile.Road) + count(Tile.Crosswalk), water: count(Tile.Water) },
  };
}
