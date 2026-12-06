import * as THREE from 'three';
import { Tile } from '../sim/core/types';
import type { World } from '../sim/core/types';
import { hash2 } from '../sim/core/rng';
import { fbm } from '../sim/world/noise';
import { VoxelBuilder, jitter, shade } from './voxel';
import { TILE_COLOR, TILE_HEIGHT } from './palette';

export const SLAB_TOP = -0.45;
const DIRT = 0x8b6a47;

/** Static ground: tile tops, step sides, markings and the floating diorama slab. */
export function buildTerrain(world: World): { ground: THREE.Mesh; water: THREE.Mesh; waterUniforms: { uTime: { value: number } } } {
  const W = world.width, H = world.height;
  const ox = -W / 2, oz = -H / 2;
  const t = (x: number, z: number) => (x < 0 || z < 0 || x >= W || z >= H ? -1 : world.tiles[z * W + x]);
  const ht = (x: number, z: number) => { const k = t(x, z); return k < 0 ? SLAB_TOP : TILE_HEIGHT[k]; };
  const vb = new VoxelBuilder();
  const seed = world.seed.length * 31;

  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
    const k = t(x, z);
    const h = TILE_HEIGHT[k];
    const r = hash2(x, z, seed);
    let col: THREE.Color;
    switch (k) {
      case Tile.Grass: case Tile.Forest: case Tile.Park: case Tile.Yard: {
        const n = fbm(x, z, 7, seed);
        col = jitter(TILE_COLOR[k], 0.07, r).multiplyScalar(0.92 + n * 0.16);
        break;
      }
      case Tile.Plaza: col = shade(TILE_COLOR[k], (x + z) % 2 ? 1 : 0.94); break;
      case Tile.Sidewalk: col = shade(TILE_COLOR[k], 0.96 + r * 0.06); break;
      case Tile.Road: case Tile.Crosswalk: col = shade(TILE_COLOR[k], 0.97 + r * 0.05); break;
      default: col = jitter(TILE_COLOR[k], 0.04, r);
    }
    const x0 = x + ox, z0 = z + oz, x1 = x0 + 1, z1 = z0 + 1;
    vb.quad([x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0], col);
    // Step sides where a neighbour is lower.
    const side = (nh: number, a: number[], b: number[]) => {
      if (nh >= h - 1e-4) return;
      const deep = h - nh > 0.2;
      const c = deep ? shade(DIRT, 0.85 + r * 0.1) : shade(col.getHex(), 0.78);
      vb.quad([a[0], nh, a[1]], [b[0], nh, b[1]], [b[0], h, b[1]], [a[0], h, a[1]], c, [0.75, 0.75, 1, 1]);
    };
    side(ht(x, z + 1), [x0, z1], [x1, z1]);
    side(ht(x, z - 1), [x1, z0], [x0, z0]);
    side(ht(x + 1, z), [x1, z1], [x1, z0]);
    side(ht(x - 1, z), [x0, z0], [x0, z1]);
  }

  // ---------------------------------------------------------------- road markings
  const inter = new Set<number>();
  for (const a of world.roads) for (const b of world.roads) {
    if (a.axis !== 'v' || b.axis !== 'h') continue;
    if (b.from <= a.at + 1 && b.to >= a.at && a.from <= b.at + 1 && a.to >= b.at)
      for (const dx of [0, 1]) for (const dz of [0, 1]) inter.add((b.at + dz) * W + a.at + dx);
  }
  const Y = 0.006;
  const yellow = 0xf2c94c, white = 0xf4f4f0;
  for (const r of world.roads) {
    for (let s = r.from; s <= r.to; s++) {
      if (s % 2) continue;
      const tiles = r.axis === 'v' ? [s * W + r.at, s * W + r.at + 1] : [r.at * W + s, (r.at + 1) * W + s];
      if (tiles.some((i) => inter.has(i) || world.tiles[i] !== Tile.Road)) continue;
      if (r.axis === 'v') {
        const cx = r.at + 1 + ox, z0 = s + oz + 0.2, z1 = s + oz + 0.8;
        vb.quad([cx - 0.04, Y, z1], [cx + 0.04, Y, z1], [cx + 0.04, Y, z0], [cx - 0.04, Y, z0], yellow);
      } else {
        const cz = r.at + 1 + oz, x0 = s + ox + 0.2, x1 = s + ox + 0.8;
        vb.quad([x0, Y, cz + 0.04], [x1, Y, cz + 0.04], [x1, Y, cz - 0.04], [x0, Y, cz - 0.04], yellow);
      }
    }
  }
  const inV = (x: number) => world.roads.some((r) => r.axis === 'v' && (x === r.at || x === r.at + 1));
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
    const k = t(x, z);
    const x0 = x + ox, z0 = z + oz;
    if (k === Tile.Crosswalk) {
      // Zebra bars run parallel to traffic.
      const vertical = inV(x) && !world.roads.some((r) => r.axis === 'h' && (z === r.at || z === r.at + 1));
      for (let i = 0; i < 3; i++) {
        const o = 0.1 + i * 0.3;
        if (vertical) vb.quad([x0 + o, Y, z0 + 0.92], [x0 + o + 0.18, Y, z0 + 0.92], [x0 + o + 0.18, Y, z0 + 0.08], [x0 + o, Y, z0 + 0.08], white);
        else vb.quad([x0 + 0.08, Y, z0 + o + 0.18], [x0 + 0.92, Y, z0 + o + 0.18], [x0 + 0.92, Y, z0 + o], [x0 + 0.08, Y, z0 + o], white);
      }
    } else if (k === Tile.Parking) {
      const y = TILE_HEIGHT[k] + 0.004;
      vb.quad([x0, y, z0 + 0.9], [x0 + 0.05, y, z0 + 0.9], [x0 + 0.05, y, z0 + 0.1], [x0, y, z0 + 0.1], white);
    } else if (k === Tile.Sidewalk && (x + z) % 3 === 0) {
      // subtle paving seams
      const y = TILE_HEIGHT[k] + 0.002;
      vb.quad([x0, y, z0 + 0.02], [x0 + 1, y, z0 + 0.02], [x0 + 1, y, z0], [x0, y, z0], 0xbdb7ab);
    }
  }

  // ---------------------------------------------------------------- floating slab
  const layers: [number, number, number, number][] = [
    [SLAB_TOP, -1.2, 0, 0x7d5a3a], [-1.2, -1.35, 0.05, 0x6a4b31], [-1.35, -2.4, 0.15, 0x77727c], [-2.4, -3.3, 0.6, 0x5f5b66], [-3.3, -3.9, 1.6, 0x4c4952],
  ];
  for (const [top, bot, inset, c] of layers) {
    vb.box(ox + inset, bot, oz + inset, -ox - inset, top, -oz - inset, c, { ao: 0.25 });
  }
  // Grass lip hanging over the top edge.
  vb.box(ox - 0.04, SLAB_TOP - 0.18, oz - 0.04, -ox + 0.04, SLAB_TOP, -oz + 0.04, 0x6fae49, { ao: 0 });

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const ground = new THREE.Mesh(vb.build(), mat);
  ground.receiveShadow = true;
  ground.castShadow = true;
  ground.name = 'ground';

  // ---------------------------------------------------------------- water surface
  const wb = new VoxelBuilder();
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
    if (t(x, z) !== Tile.Water) continue;
    const x0 = x + ox, z0 = z + oz, y = -0.07;
    wb.quad([x0, y, z0 + 1], [x0 + 1, y, z0 + 1], [x0 + 1, y, z0], [x0, y, z0], 0xffffff);
  }
  const waterUniforms = { uTime: { value: 0 } };
  const wmat = new THREE.MeshStandardMaterial({ color: 0x3a9fd6, transparent: true, opacity: 0.8, roughness: 0.12, metalness: 0.1 });
  wmat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = waterUniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform float uTime;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float w = sin(vWPos.x * 2.1 + uTime * 1.3) * sin(vWPos.z * 1.7 - uTime * 1.1);
        float w2 = sin((vWPos.x + vWPos.z) * 3.7 + uTime * 2.0);
        diffuseColor.rgb += vec3(0.05, 0.08, 0.09) * w + vec3(0.12) * smoothstep(0.92, 1.0, w2 * w);`);
  };
  const water = new THREE.Mesh(wb.build(), wmat);
  water.receiveShadow = true;
  water.name = 'water';
  return { ground, water, waterUniforms };
}
