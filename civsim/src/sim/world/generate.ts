import { Rng, hashString } from '../core/rng';
import { Tile } from '../core/types';
import type { Building, BuildingKind, Facing, Prop, PropKind, Road, World } from '../core/types';
import { fbm } from './noise';

interface Rect { x: number; z: number; w: number; d: number }
interface Block extends Rect { i: number; j: number; dist: number }

const V_NAMES = ['Oak', 'Elm', 'Cedar', 'Birch', 'Willow', 'Aspen', 'Juniper', 'Hazel', 'Linden'];
const H_NAMES = ['Main', 'Market', 'Church', 'Mill', 'Harbor', 'Station', 'Bridge', 'Garden', 'River'];

/** Props that occupy their tile for navigation. */
export const BLOCKING_PROPS: ReadonlySet<PropKind> = new Set<PropKind>(['tree', 'pine', 'rock', 'car', 'fountain', 'bench', 'crate', 'swing', 'bush']);

const BUSINESS_NAMES: Record<string, string[]> = {
  cafe: ['Bean There Café', 'Morning Ritual', 'The Copper Cup', 'Little Roast'],
  diner: ["Rosie's Diner", 'Blue Plate Grill', 'Starlight Diner', 'Corner Griddle'],
  shop: ['Hardware & Co.', 'Pages Bookshop', 'Thread & Needle', 'Bloom Florist', 'Gadget Hut', 'Pharmacy Plus'],
  office: ['Civic Tower', 'Lakeside Offices', 'Summit Plaza', 'Ledger Building'],
};

const BASE: Record<BuildingKind, { cap: number; hours: [number, number] | null; food: number; med: number; sup: number }> = {
  house: { cap: 6, hours: null, food: 30, med: 3, sup: 5 },
  apartment: { cap: 24, hours: null, food: 60, med: 6, sup: 10 },
  hospital: { cap: 60, hours: null, food: 80, med: 300, sup: 60 },
  police: { cap: 30, hours: null, food: 40, med: 30, sup: 120 },
  firestation: { cap: 20, hours: null, food: 40, med: 30, sup: 100 },
  school: { cap: 120, hours: [7, 16], food: 80, med: 10, sup: 20 },
  supermarket: { cap: 50, hours: [7, 22], food: 900, med: 40, sup: 120 },
  warehouse: { cap: 30, hours: [6, 18], food: 400, med: 50, sup: 600 },
  cafe: { cap: 18, hours: [6, 18], food: 120, med: 0, sup: 5 },
  diner: { cap: 24, hours: [7, 22], food: 200, med: 0, sup: 5 },
  shop: { cap: 14, hours: [9, 19], food: 10, med: 15, sup: 80 },
  office: { cap: 60, hours: [8, 18], food: 20, med: 5, sup: 20 },
};

/** The food a building is stocked with when the town is built (and restocked toward by deliveries). */
export function baseFood(kind: BuildingKind): number { return BASE[kind].food; }

export function generateWorld(seed: string, size: number, rng: Rng): World {
  const W = size, H = size;
  const tiles = new Array<number>(W * H).fill(Tile.Grass);
  const blocked = new Uint8Array(W * H); // cells taken by a prop
  const inB = (x: number, z: number) => x >= 0 && z >= 0 && x < W && z < H;
  const get = (x: number, z: number) => (inB(x, z) ? tiles[z * W + x] : -1);
  const set = (x: number, z: number, t: Tile) => { if (inB(x, z)) tiles[z * W + x] = t; };
  const seedNum = hashString(seed);
  const props: Prop[] = [];
  const buildings: Building[] = [];
  const parks: Rect[] = [];

  const addProp = (kind: PropKind, x: number, z: number, variant = 0, scale = 1, rot?: number): boolean => {
    if (!inB(x, z) || blocked[z * W + x]) return false;
    blocked[z * W + x] = 1;
    props.push({ kind, x, z, variant, scale, rot: rot ?? rng.int(0, 3) * (Math.PI / 2) });
    return true;
  };

  // ---------------------------------------------------------------- road grid
  const margin = Math.max(10, Math.round(size * 0.13));
  const lines = (): number[] => {
    const out: number[] = [];
    let p = 0;
    while (p + 2 <= size - margin * 2) { out.push(p); p += rng.int(13, 16); }
    const span = out[out.length - 1] + 2;
    const off = Math.floor((size - span) / 2);
    return out.map((v) => v + off);
  };
  const xs = lines();
  const zs = lines();
  const town = { x0: xs[0], z0: zs[0], x1: xs[xs.length - 1] + 1, z1: zs[zs.length - 1] + 1 };
  const vNames = rng.shuffle([...V_NAMES]);
  const hNames = rng.shuffle([...H_NAMES]);
  const roads: Road[] = [];
  const midH = Math.floor(zs.length / 2);
  const midV = Math.floor(xs.length / 2);

  xs.forEach((x, k) => {
    const from = k === midV ? 0 : town.z0;
    roads.push({ axis: 'v', at: x, from, to: town.z1, name: `${vNames[k % vNames.length]} Ave` });
  });
  zs.forEach((z, k) => {
    const ext = k === midH;
    roads.push({ axis: 'h', at: z, from: ext ? 0 : town.x0, to: ext ? W - 1 : town.x1, name: `${hNames[k % hNames.length]} St` });
  });
  for (const r of roads) {
    for (let t = r.from; t <= r.to; t++) {
      if (r.axis === 'v') { set(r.at, t, Tile.Road); set(r.at + 1, t, Tile.Road); }
      else { set(t, r.at, Tile.Road); set(t, r.at + 1, Tile.Road); }
    }
  }
  // Sidewalks around every in-town road tile.
  for (let z = town.z0 - 1; z <= town.z1 + 1; z++) {
    for (let x = town.x0 - 1; x <= town.x1 + 1; x++) {
      if (get(x, z) === Tile.Road) continue;
      let near = false;
      for (let dz = -1; dz <= 1 && !near; dz++) for (let dx = -1; dx <= 1; dx++) if (get(x + dx, z + dz) === Tile.Road) { near = true; break; }
      if (near && inB(x, z)) set(x, z, Tile.Sidewalk);
    }
  }
  // Crosswalks: road tiles that continue a sidewalk line across a road.
  for (const xr of xs) for (const zr of zs) {
    for (const z of [zr - 1, zr + 2]) for (const x of [xr, xr + 1]) if (get(x, z) === Tile.Road && z >= town.z0 && z <= town.z1) set(x, z, Tile.Crosswalk);
    for (const x of [xr - 1, xr + 2]) for (const z of [zr, zr + 1]) if (get(x, z) === Tile.Road && x >= town.x0 && x <= town.x1) set(x, z, Tile.Crosswalk);
  }

  // ---------------------------------------------------------------- nature
  const inTownPad = (x: number, z: number, pad: number) => x >= town.x0 - pad && x <= town.x1 + pad && z >= town.z0 - pad && z <= town.z1 + pad;
  // Lake in a random corner.
  const corner = rng.int(0, 3);
  const lcx = corner % 2 === 0 ? rng.int(6, 11) : W - 1 - rng.int(6, 11);
  const lcz = corner < 2 ? rng.int(6, 11) : H - 1 - rng.int(6, 11);
  const lrx = rng.range(7, 11), lrz = rng.range(6, 10);
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
    if (inTownPad(x, z, 2) || get(x, z) === Tile.Road) continue;
    const dx = (x - lcx) / lrx, dz = (z - lcz) / lrz;
    const d = Math.sqrt(dx * dx + dz * dz) + (fbm(x, z, 6, seedNum + 5) - 0.5) * 0.55;
    if (d < 1) set(x, z, Tile.Water);
    else if (d < 1.22) set(x, z, Tile.Sand);
    else if (fbm(x, z, 11, seedNum) > 0.55 && !inTownPad(x, z, 3)) set(x, z, Tile.Forest);
  }
  // Keep shores off the country roads.
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) if (get(x, z) === Tile.Road) {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const t = get(x + dx, z + dz);
      if (t === Tile.Water || t === Tile.Forest) set(x + dx, z + dz, Tile.Grass);
    }
  }

  // ---------------------------------------------------------------- blocks
  const cx = (town.x0 + town.x1) / 2, cz = (town.z0 + town.z1) / 2;
  const blocks: Block[] = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const x = xs[i] + 3, z = zs[j] + 3;
    const w = xs[i + 1] - 2 - x + 1, d = zs[j + 1] - 2 - z + 1;
    blocks.push({ i, j, x, z, w, d, dist: Math.hypot(x + w / 2 - cx, z + d / 2 - cz) });
  }
  blocks.sort((a, b) => a.dist - b.dist || a.i - b.i || a.j - b.j);

  const streetFor = (b: Block, facing: Facing): string => {
    if (facing === 'n') return roads.find((r) => r.axis === 'h' && r.at === zs[b.j])!.name;
    if (facing === 's') return roads.find((r) => r.axis === 'h' && r.at === zs[b.j + 1])!.name;
    if (facing === 'w') return roads.find((r) => r.axis === 'v' && r.at === xs[b.i])!.name;
    return roads.find((r) => r.axis === 'v' && r.at === xs[b.i + 1])!.name;
  };
  const streetNumbers = new Map<string, number>();
  const nextNumber = (street: string) => {
    const n = (streetNumbers.get(street) ?? 0) + 2 + rng.int(0, 1) * 2;
    streetNumbers.set(street, n);
    return n;
  };

  /** Map lot-local (u along the front, v depth from the front) to world tiles. */
  const toWorld = (lot: Rect, f: Facing, u: number, v: number): [number, number] => {
    switch (f) {
      case 'n': return [lot.x + u, lot.z + v];
      case 's': return [lot.x + lot.w - 1 - u, lot.z + lot.d - 1 - v];
      case 'w': return [lot.x + v, lot.z + lot.d - 1 - u];
      case 'e': return [lot.x + lot.w - 1 - v, lot.z + u];
    }
  };
  const lotDims = (lot: Rect, f: Facing) => (f === 'n' || f === 's' ? { F: lot.w, D: lot.d } : { F: lot.d, D: lot.w });

  const placeBuilding = (
    kind: BuildingKind, name: string, lot: Rect, f: Facing,
    opts: { front: number; back: number; left: number; right: number; floors: number; yard?: Tile; frontTile?: Tile },
  ): Building => {
    const { F, D } = lotDims(lot, f);
    const yard = opts.yard ?? Tile.Yard;
    for (let v = 0; v < D; v++) for (let u = 0; u < F; u++) {
      const [x, z] = toWorld(lot, f, u, v);
      set(x, z, v < opts.front && opts.frontTile !== undefined ? opts.frontTile : yard);
    }
    const u0 = opts.left, u1 = F - 1 - opts.right, v0 = opts.front, v1 = D - 1 - opts.back;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const [x, z] = toWorld(lot, f, u, v);
      set(x, z, Tile.Building);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const du = Math.floor((u0 + u1) / 2);
    const [dx, dz] = toWorld(lot, f, du, v0 - 1);
    for (let v = 0; v < v0; v++) {
      const [px, pz] = toWorld(lot, f, du, v);
      if (opts.frontTile === undefined || opts.frontTile === Tile.Yard) set(px, pz, Tile.Path);
      blocked[pz * W + px] = 1; // keep walkway clear of props
    }
    const base = BASE[kind];
    const b: Building = {
      id: buildings.length, kind, name,
      x: minX, z: minZ, w: maxX - minX + 1, d: maxZ - minZ + 1,
      floors: opts.floors, facing: f, door: { x: dx, z: dz },
      capacity: kind === 'apartment' ? opts.floors * 6 : base.cap,
      occupants: [],
      resources: { food: base.food, medicine: base.med, supplies: base.sup },
      hours: base.hours, accessible: true, style: rng.int(0, 1023),
    };
    buildings.push(b);
    return b;
  };

  const lotLocal = (lot: Rect, f: Facing, fn: (x: number, z: number, u: number, v: number) => void) => {
    const { F, D } = lotDims(lot, f);
    for (let v = 0; v < D; v++) for (let u = 0; u < F; u++) { const [x, z] = toWorld(lot, f, u, v); fn(x, z, u, v); }
  };

  const facingToward = (b: Rect): Facing => {
    const mx = b.x + b.w / 2, mz = b.z + b.d / 2;
    const dx = cx - mx, dz = cz - mz;
    if (Math.abs(dx) < 1 && Math.abs(dz) < 1) return 'n';
    return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'e' : 'w') : (dz > 0 ? 's' : 'n');
  };

  const splitWidths = (total: number, min: number, max: number): number[] => {
    const out: number[] = [];
    let rem = total;
    while (rem > 0) {
      if (rem <= max) { out.push(rem); break; }
      const w = rng.int(min, Math.min(max, rem - min));
      out.push(w); rem -= w;
    }
    return out;
  };

  // Residential / commercial rows: lots on the north and south edges of a block.
  const rowLots = (b: Block, minW: number, maxW: number): { lot: Rect; f: Facing }[] => {
    const out: { lot: Rect; f: Facing }[] = [];
    const dn = Math.floor(b.d / 2);
    const rows: [Facing, number, number][] = [['n', b.z, dn], ['s', b.z + dn, b.d - dn]];
    for (const [f, z, d] of rows) {
      let x = b.x;
      for (const w of splitWidths(b.w, minW, maxW)) { out.push({ lot: { x, z, w, d }, f }); x += w; }
    }
    return out;
  };

  const decorateYard = (lot: Rect, f: Facing, density: number) => {
    lotLocal(lot, f, (x, z, _u, v) => {
      if (get(x, z) !== Tile.Yard || blocked[z * W + x]) return;
      const r = rng.next();
      if (v === 0) { if (r < 0.18) addProp('flowers', x, z, rng.int(0, 3)); return; }
      if (r < density * 0.45) addProp('tree', x, z, rng.int(0, 3), rng.range(0.8, 1.1));
      else if (r < density) addProp('bush', x, z, rng.int(0, 2), rng.range(0.8, 1.2));
      else if (r < density + 0.12) addProp('flowers', x, z, rng.int(0, 3));
    });
  };

  const residential = (b: Block, apartments: boolean) => {
    for (const { lot, f } of rowLots(b, apartments ? Math.ceil(b.w / 2) - 1 : 4, apartments ? b.w : 6)) {
      const { F, D } = lotDims(lot, f);
      const street = streetFor(b, f);
      if (apartments) {
        const floors = rng.int(3, 5);
        placeBuilding('apartment', `${nextNumber(street)} ${street} Apartments`, lot, f,
          { front: 2, back: Math.max(0, D - 2 - 4), left: 1, right: 1, floors, frontTile: Tile.Plaza });
        decorateYard(lot, f, 0.3);
        continue;
      }
      const hw = rng.int(3, Math.min(5, F - 1));
      const left = rng.int(0, F - hw);
      const front = D >= 6 ? 2 : 1;
      const hd = Math.min(D - front, rng.int(3, 4));
      const bld = placeBuilding('house', `${nextNumber(street)} ${street}`, lot, f,
        { front, back: D - front - hd, left, right: F - hw - left, floors: rng.chance(0.4) ? 2 : 1 });
      // mailbox beside the walkway
      const [mx, mz] = toWorld(lot, f, Math.max(0, Math.min(F - 1, Math.floor((left + left + hw - 1) / 2) + 1)), 0);
      if (rng.chance(0.7) && get(mx, mz) === Tile.Yard) addProp('mailbox', mx, mz, 0, 1, 0);
      // parked car in a side gap wide enough
      const gapU = left >= 2 ? 0 : F - hw - left >= 2 ? F - 1 : -1;
      if (gapU >= 0 && rng.chance(0.65)) {
        const [cx2, cz2] = toWorld(lot, f, gapU, Math.min(D - 1, front));
        addProp('car', cx2, cz2, rng.int(0, 7), 1, f === 'n' || f === 's' ? 0 : Math.PI / 2);
      }
      void bld;
      decorateYard(lot, f, 0.28);
    }
  };

  const commercial = (b: Block) => {
    const kinds: BuildingKind[] = ['cafe', 'diner', 'shop', 'office', 'shop', 'cafe', 'office', 'shop'];
    const used = new Map<string, number>();
    for (const { lot, f } of rowLots(b, 4, 6)) {
      const { F, D } = lotDims(lot, f);
      const kind = rng.pick(kinds);
      const names = BUSINESS_NAMES[kind];
      const k = used.get(kind) ?? rng.int(0, names.length - 1);
      used.set(kind, k + 1);
      const floors = kind === 'office' ? rng.int(4, 7) : rng.int(1, 2);
      placeBuilding(kind, names[k % names.length], lot, f,
        { front: 1, back: Math.max(0, D - 1 - Math.min(D - 1, 4)), left: F > 4 ? 1 : 0, right: 0, floors, frontTile: Tile.Plaza });
      decorateYard(lot, f, 0.15);
    }
  };

  const civic = (b: Block, kind: BuildingKind, name: string, floors: number) => {
    const f = facingToward(b);
    const { F, D } = lotDims(b, f);
    let front = 2, back = 1, side = 1;
    let frontTile: Tile = Tile.Plaza;
    if (kind === 'supermarket' || kind === 'warehouse') { front = Math.max(3, Math.floor(D * 0.45)); frontTile = Tile.Parking; }
    if (kind === 'school') { back = Math.max(1, Math.floor(D * 0.35)); }
    if (kind === 'hospital') { front = 3; frontTile = Tile.Parking; }
    const bld = placeBuilding(kind, name, b, f, { front, back, left: side, right: side, floors, frontTile, yard: Tile.Yard });
    // Parking rows with cars.
    if (frontTile === Tile.Parking) {
      lotLocal(b, f, (x, z, u, v) => {
        if (v < front - 1 && v >= 0 && get(x, z) === Tile.Parking && u % 2 === 0 && u !== Math.floor(F / 2) && rng.chance(0.45))
          addProp('car', x, z, rng.int(0, 7), 1, f === 'n' || f === 's' ? Math.PI / 2 : 0);
      });
    }
    if (kind === 'school') {
      lotLocal(b, f, (x, z, _u, v) => {
        if (v >= D - back && get(x, z) === Tile.Yard) set(x, z, Tile.Playground);
      });
      lotLocal(b, f, (x, z, u, v) => {
        if (v === D - 1 && u === 2) addProp('swing', x, z, 0, 1, f === 'n' || f === 's' ? 0 : Math.PI / 2);
        else if (get(x, z) === Tile.Playground && v === D - 1 && rng.chance(0.25)) addProp('tree', x, z, rng.int(0, 3));
      });
    }
    if (kind === 'warehouse') {
      lotLocal(b, f, (x, z) => { if (get(x, z) === Tile.Yard && rng.chance(0.25)) addProp('crate', x, z, rng.int(0, 2)); });
    }
    decorateYard(b, f, 0.25);
    return bld;
  };

  const civicPair = (b: Block, kinds: [BuildingKind, string, number][]) => {
    const half = Math.floor(b.w / 2);
    const lots: Rect[] = [{ x: b.x, z: b.z, w: half, d: b.d }, { x: b.x + half, z: b.z, w: b.w - half, d: b.d }];
    lots.forEach((lot, k) => {
      const [kind, name, floors] = kinds[k];
      const f: Facing = rng.chance(0.5) ? 'n' : 's';
      const { D } = lotDims(lot, f);
      placeBuilding(kind, name, lot, f, { front: 2, back: Math.max(1, D - 2 - 6), left: 1, right: 1, floors, frontTile: Tile.Plaza });
      decorateYard(lot, f, 0.25);
    });
  };

  const park = (b: Block) => {
    parks.push({ x: b.x, z: b.z, w: b.w, d: b.d });
    for (let z = b.z; z < b.z + b.d; z++) for (let x = b.x; x < b.x + b.w; x++) set(x, z, Tile.Park);
    const mx = b.x + Math.floor(b.w / 2), mz = b.z + Math.floor(b.d / 2);
    for (let x = b.x; x < b.x + b.w; x++) set(x, mz, Tile.Path);
    for (let z = b.z; z < b.z + b.d; z++) set(mx, z, Tile.Path);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) set(mx + dx, mz + dz, Tile.Plaza);
    addProp('fountain', mx, mz, 0, 1, 0);
    // Pond in one quadrant if there is room.
    const qx = rng.chance(0.5) ? b.x + 1 : mx + 2, qz = rng.chance(0.5) ? b.z + 1 : mz + 2;
    const pw = Math.min(3, mx - b.x - 2), pd = Math.min(2, mz - b.z - 2);
    if (pw >= 2 && pd >= 2) for (let z = qz; z < qz + pd; z++) for (let x = qx; x < qx + pw; x++) { set(x, z, Tile.Water); blocked[z * W + x] = 1; }
    for (let z = b.z; z < b.z + b.d; z++) for (let x = b.x; x < b.x + b.w; x++) {
      const t = get(x, z);
      if (t !== Tile.Park) continue;
      const nextToPath = get(x + 1, z) === Tile.Path || get(x - 1, z) === Tile.Path || get(x, z + 1) === Tile.Path || get(x, z - 1) === Tile.Path;
      const r = rng.next();
      if (nextToPath) {
        if (r < 0.22) addProp('bench', x, z, 0, 1, get(x + 1, z) === Tile.Path ? Math.PI / 2 : get(x - 1, z) === Tile.Path ? -Math.PI / 2 : get(x, z + 1) === Tile.Path ? 0 : Math.PI);
        else if (r < 0.4) addProp('flowers', x, z, rng.int(0, 3));
      } else if (r < 0.2) addProp(rng.chance(0.75) ? 'tree' : 'pine', x, z, rng.int(0, 3), rng.range(0.85, 1.25));
      else if (r < 0.3) addProp('bush', x, z, rng.int(0, 2));
      else if (r < 0.42) addProp('flowers', x, z, rng.int(0, 3));
    }
  };

  // ---------------------------------------------------------------- assign blocks
  const pool = [...blocks];
  const take = (pred: (b: Block) => boolean = () => true, fromEnd = false): Block | undefined => {
    const list = fromEnd ? [...pool].reverse() : pool;
    const b = list.find(pred);
    if (!b) return undefined;
    if (b) pool.splice(pool.indexOf(b), 1);
    return b;
  };
  const reserve = Math.max(2, Math.floor(blocks.length * 0.35)); // keep blocks for homes
  const civicOK = () => pool.length > reserve;
  const mids = () => rng.shuffle(pool.slice(0, Math.max(1, pool.length - 2)));
  const pickMid = (): Block => { const c = mids()[0]; pool.splice(pool.indexOf(c), 1); return c; };
  park(take()!);
  const centre = civicOK() ? take()! : null; // most central remaining block → shops
  // Required civic buildings always get a block.
  civic(take(() => true, true)!, 'warehouse', 'Northside Warehouse', 2);
  civic(pickMid(), 'hospital', 'St. Mercy Hospital', 3);
  civic(pickMid(), 'school', 'Lakeview School', 2);
  civic(pickMid(), 'supermarket', 'FreshMart Supermarket', 1);
  civicPair(pickMid(), [['police', 'Police Station', 2], ['firestation', 'Fire Station', 2]]);
  if (centre) commercial(centre);
  if (civicOK() && blocks.length >= 12) commercial(pickMid());
  if (civicOK() && blocks.length >= 14) park(pickMid());
  let apartmentsLeft = blocks.length >= 12 ? 2 : 1;
  for (const b of pool) residential(b, apartmentsLeft-- > 0 && rng.chance(0.6));

  // ---------------------------------------------------------------- props: street & nature
  for (const xr of xs) for (const zr of zs) {
    for (const [x, z] of [[xr - 1, zr - 1], [xr + 2, zr + 2], [xr - 1, zr + 2], [xr + 2, zr - 1]] as [number, number][]) {
      if (get(x, z) === Tile.Sidewalk && rng.chance(0.75)) addProp('lamp', x, z, 0, 1, 0);
    }
  }
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
    const t = get(x, z);
    if (t === Tile.Sidewalk && !blocked[z * W + x] && rng.chance(0.012)) addProp('hydrant', x, z, 0, 1, 0);
    if (inTownPad(x, z, 1)) continue;
    const r = rng.next();
    if (t === Tile.Forest) {
      if (r < 0.5) addProp(rng.chance(0.55) ? 'pine' : 'tree', x, z, rng.int(0, 3), rng.range(0.8, 1.5));
      else if (r < 0.58) addProp('bush', x, z, rng.int(0, 2));
      else if (r < 0.62) addProp('rock', x, z, rng.int(0, 2), rng.range(0.6, 1.2));
    } else if (t === Tile.Grass) {
      const nearRoad = get(x + 1, z) === Tile.Road || get(x - 1, z) === Tile.Road || get(x, z + 1) === Tile.Road || get(x, z - 1) === Tile.Road;
      if (nearRoad) continue;
      if (r < 0.05) addProp(rng.chance(0.5) ? 'tree' : 'pine', x, z, rng.int(0, 3), rng.range(0.8, 1.3));
      else if (r < 0.07) addProp('rock', x, z, rng.int(0, 2), rng.range(0.5, 1));
      else if (r < 0.12) addProp('flowers', x, z, rng.int(0, 3));
    } else if (t === Tile.Sand && r < 0.05) addProp('rock', x, z, rng.int(0, 2), rng.range(0.4, 0.8));
  }

  return { seed, width: W, height: H, tiles, buildings, props, parks, roads, town };
}
