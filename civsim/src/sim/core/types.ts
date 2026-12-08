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
  /** 0–100: how well the doors and windows are boarded up (missing in old saves = 0). */
  barricade?: number;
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

export type ActionId = 'sleep' | 'work' | 'school' | 'eat' | 'leisure' | 'stayHome' | 'shop' | 'flee' | 'shelter' | 'seekCare' | 'fight' | 'barricade' | 'fetchKids';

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

// ------------------------------------------------------------------ outbreak (fictional)
export type SpreadMode = 'contact' | 'airborne' | 'bite';
export type PresetId = 'zombie' | 'rage' | 'flu' | 'plague' | 'custom';

/** All numbers are game-design knobs, not real epidemiology. */
export interface PathogenTraits {
  spread: SpreadMode;
  infectiousness: number;   // 0..1
  incubationHours: number;  // 0.25..48
  illnessHours: number;     // 0.25..96
  severity: number;         // 0..1 health lost while sick
  lethality: number;        // 0..1 chance the illness ends badly
  visibility: number;       // 0..1 how obvious (and frightening) symptoms are
  zombify: boolean;         // a bad ending turns the victim into a zombie
  zombieSpeed: number;      // 0.3..1.6 × walking speed
  zombieSense: number;      // tiles
  aggression: number;       // 0..1 bite / break-in drive
  mutation: number;         // 0..1 chance to mutate every 6 game hours
}

export interface Pathogen {
  id: number;
  name: string;
  preset: PresetId;
  color: number;
  traits: PathogenTraits;
  createdTick: number;
  stats: { infected: number; deaths: number; turned: number; recovered: number; mutations: number };
  /** First person to catch it. */
  patientZero: number | null;
}

export type Condition = 'healthy' | 'incubating' | 'sick' | 'recovered' | 'dead' | 'zombie';

export interface Infection { pathogen: number; stage: 'incubating' | 'sick'; since: number; stageEnds: number }

export interface Zombie {
  id: number;
  fromResident: number | null;
  pathogen: number;
  appearance: Appearance;
  x: number; z: number; prevX: number; prevZ: number;
  heading: number;
  stride: number;
  path: { x: number; z: number }[];
  pathIndex: number;
  targetId: number | null;
  siegeId: number | null;
  nextThink: number;
  biteReadyTick: number;
  /** People this zombie has bitten. */
  bites: number;
  /** Defend mode: hit points (towers and traps wear them down). Missing = 2. */
  hp?: number;
  /** Defend mode: where a wave zombie is marching to (town centre) until it finds prey. */
  goal?: { x: number; z: number } | null;
  /** Tick until which the zombie is slowed (spike traps). */
  slowUntil?: number;
  /** Classic tower-defence zombie: type, max HP and burning (flamethrowers). */
  td?: { type: import('../game/td').ZType; maxHp: number; burn: number; burnUntil: number };
  /** Turned indoors and still in there (building id): not on the street until it gets out. */
  insideId?: number | null;
  /** Last tick it had someone to go after indoors (it wanders out after a while alone). */
  insideSince?: number;
  /** When it gives up on the door it's at (set on arrival). */
  siegeUntil?: number | null;
  /** A building it gave up on and leaves alone for a while. */
  ignore?: { building: number; until: number } | null;
}

export interface HistoryPoint { tick: number; healthy: number; infected: number; sick: number; zombies: number; dead: number; recovered: number }

export interface KnockVoice { id: number; open: boolean; why: string }
export interface Knock { resident: number; building: number; start: number; decideAt: number; open: boolean; voices: KnockVoice[];
  /** Survivor mode: the player held the door (nothing slips in) or fumbled it (something does). */
  safe?: boolean; forced?: boolean }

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
  /** Character stats 0–100 (cooperation, valor, physical, wits, nerve); see agents/stats.ts. */
  stats?: import('../agents/stats').Stats;
  /** Recent stat changes and why. */
  growth?: import('../agents/stats').Growth[];
  /** Frozen in terror until this tick. */
  frozenUntil?: number;
  /** Turned away at this building's door; won't try it again until then. */
  refused?: { building: number; until: number } | null;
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
  condition: Condition;
  infection: Infection | null;
  immune: number[];
  running: boolean;
  fightTarget: number | null;
  lastScareTick: number;
  /** Story stats: zombies stopped, doors held, people they passed a disease on to. */
  feats: { stopped: number; held: number; spread: number };
  /** Defend mode: handed a weapon by the player (fights like police). */
  armed?: boolean;
}

export interface SimEvent {
  tick: number; kind: string; text: string; actors: number[];
  /** Where it happened (tile coords), for jump-to-camera and effects. */
  x?: number; z?: number;
}

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog';

export interface Fire { building: number; started: number; ends: number; out: boolean; wasAccessible: boolean }

/** End-of-day summary, the raw material for the newspaper. */
export interface DaySummary {
  day: number;
  /** Totals at the end of the day. */
  alive: number; infected: number; zombies: number; dead: number; recovered: number; population: number;
  /** What happened during the day. */
  deaths: number; infections: number; turned: number; stopped: number; breakins: number; fires: number; recoveries: number;
  weather: WeatherKind[];
  stories: { text: string; weight: number; actor?: number }[];
  lost: string[];
  hero: { id: number; name: string; stopped: number } | null;
}

export interface StoryState {
  /** Milestones already reported (so each story is told once). */
  flags: Record<string, number>;
  /** Highlight-worthy events, kept longer than the main log. */
  feed: SimEvent[];
  days: DaySummary[];
  /** Running totals; day summaries are deltas of these. */
  totals: { deaths: number; infections: number; turned: number; stopped: number; breakins: number; fires: number; recoveries: number };
  dayStart: StoryState['totals'];
  today: { stories: DaySummary['stories']; lost: string[]; stoppedBy: Record<number, number>; weather: WeatherKind[] };
  /** Whether an outbreak is in progress (for the "outbreak over" story). */
  outbreakActive: boolean;
}

export interface SimConfig { seed: string; population: number; size: number }

export interface SimState {
  version: 2;
  config: SimConfig;
  tick: number;
  rng: RngState;
  world: World;
  residents: Resident[];
  events: SimEvent[];
  pathogens: Pathogen[];
  zombies: Zombie[];
  nextZombieId: number;
  history: HistoryPoint[];
  /** Every god-mode command with the tick it was applied at (for replays). */
  commandLog: { tick: number; cmd: unknown }[];
  /** Buildings zombies have broken into: building id → last break-in tick and how many times. */
  breaches: Record<number, { tick: number; count: number }>;
  /** God-mode weather override; otherwise weather follows a seeded forecast. */
  weather: { override: WeatherKind | null; until: number };
  power: { outUntil: number };
  fires: Fire[];
  story: StoryState;
  /** Places zombies were seen recently; word gets around and people avoid them. */
  danger: DangerSpot[];
  /** Recent happenings per building (building id → newest last), for the building story. */
  buildingLog: Record<number, SimEvent[]>;
  /** Someone being chased is banging on a door; the people inside are deciding. */
  knocks: Knock[];
  /** Defend-the-town game in progress (null in sandbox mode). */
  game: import('../game/defense').GameState | null;
  /** Classic tower-defence game in progress (null otherwise). */
  td: import('../game/td').TdState | null;
  /** Survivor mode (play as one resident). */
  survivor?: import('../game/survivor').SurvivorState | null;
}

export interface DangerSpot { x: number; z: number; tick: number }
