import type { RngState } from './rng';

export enum Tile {
  Grass = 0,
  Road = 1,
  Sidewalk = 2,
  Yard = 3,
  Building = 4,
  Park = 5,
  Water = 6,
  Path = 7,
  Plaza = 8,
  Forest = 9,
  Sand = 10,
  Crosswalk = 11,
  Parking = 12,
  Playground = 13,
}

export type BuildingKind =
  | 'house' | 'apartment' | 'hospital' | 'police' | 'school' | 'supermarket'
  | 'warehouse' | 'cafe' | 'diner' | 'office' | 'shop' | 'firestation';

export type Facing = 'n' | 's' | 'e' | 'w';

export interface Building {
  id: number;
  kind: BuildingKind;
  name: string;
  /** Footprint in tiles (top-left x,z and size). */
  x: number; z: number; w: number; d: number;
  floors: number;
  facing: Facing;
  /** Walkable tile directly in front of the entrance. */
  door: { x: number; z: number };
  capacity: number;
  occupants: number[];
  resources: { food: number; medicine: number; supplies: number };
  /** Opening hours [open, close) in hours; null = always open. */
  hours: [number, number] | null;
  accessible: boolean;
  /** Cosmetic seed + palette index chosen at generation time. */
  style: number;
}

export type PropKind = 'tree' | 'pine' | 'bush' | 'flowers' | 'lamp' | 'bench' | 'car' | 'rock' | 'fence' | 'hydrant' | 'mailbox' | 'fountain' | 'crate' | 'swing';

export interface Prop {
  kind: PropKind;
  x: number; z: number;
  rot: number;
  variant: number;
  scale: number;
}

export interface Road {
  /** 'v' = runs along z at columns at, at+1; 'h' = runs along x at rows at, at+1. */
  axis: 'v' | 'h';
  at: number;
  from: number;
  to: number;
  name: string;
}

export interface World {
  seed: string;
  width: number;
  height: number;
  /** Row-major tile grid, index = z * width + x. Stored as number[] for JSON. */
  tiles: number[];
  buildings: Building[];
  props: Prop[];
  /** Interior of every park block (for leisure destinations). */
  parks: { x: number; z: number; w: number; d: number }[];
  roads: Road[];
  /** Town bounding rectangle (roads included). */
  town: { x0: number; z0: number; x1: number; z1: number };
}

export type ActionId = 'sleep' | 'work' | 'school' | 'eat' | 'leisure' | 'stayHome' | 'shop';

export interface DecisionFactor { label: string; value: number }
export interface ScoredAction { action: ActionId; score: number; factors: DecisionFactor[]; target: number | null }
export interface DecisionRecord { tick: number; chosen: ActionId; candidates: ScoredAction[] }

export type AgeGroup = 'child' | 'adult' | 'elder';

export interface Appearance {
  skin: number; hair: number; shirt: number; pants: number; shoes: number;
  hairStyle: number; height: number;
}

export interface Relationship { id: number; kind: 'spouse' | 'parent' | 'child' | 'sibling' | 'coworker' | 'friend'; affinity: number }

export interface Memory { tick: number; text: string; importance: number }

export type ActivityState = 'inside' | 'walking' | 'outside';

export interface Resident {
  id: number;
  firstName: string;
  lastName: string;
  age: number;
  ageGroup: AgeGroup;
  appearance: Appearance;
  homeId: number;
  workId: number | null;
  occupation: string;
  shift: [number, number] | null;
  traits: { bravery: number; sociability: number; diligence: number; empathy: number; curiosity: number };
  needs: { health: number; hunger: number; energy: number; fear: number; social: number };
  relationships: Relationship[];
  inventory: { item: string; qty: number }[];
  memories: Memory[];
  /** Continuous tile-space position; prevX/prevZ are last tick's for interpolation. */
  x: number; z: number; prevX: number; prevZ: number;
  heading: number;
  /** Small personal sidewalk offset so crowds don't walk single-file. */
  lane: number;
  state: ActivityState;
  insideId: number | null;
  action: ActionId;
  targetBuilding: number | null;
  targetTile: { x: number; z: number } | null;
  path: { x: number; z: number }[];
  pathIndex: number;
  nextDecisionTick: number;
  activityUntil: number;
  /** Distance walked (tiles) — drives walk-cycle animation deterministically. */
  stride: number;
  lastDecision: DecisionRecord | null;
}

export interface SimEvent { tick: number; kind: string; text: string; actors: number[] }

export interface SimConfig { seed: string; population: number; size: number }

export interface SimState {
  version: 1;
  config: SimConfig;
  tick: number;
  rng: RngState;
  world: World;
  residents: Resident[];
  events: SimEvent[];
}
