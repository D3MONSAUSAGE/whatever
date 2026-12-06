import { Tile } from '../sim/core/types';

/** World-space height of each tile's top surface. */
export const TILE_HEIGHT: Record<number, number> = {
  [Tile.Grass]: 0.06, [Tile.Road]: 0, [Tile.Sidewalk]: 0.1, [Tile.Yard]: 0.08, [Tile.Building]: 0.1,
  [Tile.Park]: 0.08, [Tile.Water]: -0.35, [Tile.Path]: 0.09, [Tile.Plaza]: 0.1, [Tile.Forest]: 0.06,
  [Tile.Sand]: 0.02, [Tile.Crosswalk]: 0, [Tile.Parking]: 0.02, [Tile.Playground]: 0.09,
};

export const TILE_COLOR: Record<number, number> = {
  [Tile.Grass]: 0x86c95a, [Tile.Road]: 0x4b4f5c, [Tile.Sidewalk]: 0xd4cfc4, [Tile.Yard]: 0x95d36a,
  [Tile.Building]: 0xb9b2a6, [Tile.Park]: 0x7fcc5c, [Tile.Water]: 0xc9b27c, [Tile.Path]: 0xe6d3a3,
  [Tile.Plaza]: 0xe0d9ca, [Tile.Forest]: 0x5f9e45, [Tile.Sand]: 0xedd9a3, [Tile.Crosswalk]: 0x4b4f5c,
  [Tile.Parking]: 0x5d616d, [Tile.Playground]: 0xe0855a,
};

export const FLOOR_H = 0.95;

export const HOUSE_WALLS = [0xf4e3c3, 0xf7c9a9, 0xbfe3d0, 0xbcd7f0, 0xd9c8ef, 0xfbe7a1, 0xf2b5a7, 0xe9e4da, 0xc7e8b5];
export const HOUSE_ROOFS = [0xc4553b, 0x4f6d8f, 0x3f7d5a, 0x5a4a5e, 0xa8432f, 0x6b4f3a, 0x2f4858];
export const TRIM = 0xfaf7f0;
export const CAR_COLORS = [0xe63946, 0x1d70b8, 0xf4a261, 0x2a9d8f, 0xf1faee, 0x264653, 0xffd166, 0x8338ec];
export const LEAF = [0x4caf50, 0x5cbf3a, 0x3f9b3a, 0x7ac74f, 0x2e8b57];
export const LEAF_AUTUMN = [0xe9a23b, 0xd8572a, 0xf2c14e];
export const PINE = [0x2f6b3c, 0x2a5e3a, 0x3b7a44, 0x24553a];
export const FLOWERS = [0xff5d8f, 0xffd23f, 0xffffff, 0xb388eb, 0xff8c42];
