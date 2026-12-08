import { TICKS_PER_HOUR, TICKS_PER_DAY } from '../core/constants';
import { hourOfDay } from '../core/clock';
import type { Building, Resident, SimState, Zombie } from '../core/types';
import type { OutbreakCtx } from '../outbreak/outbreak';
import { applyOutbreakCommand, fightChance, infect, isAlive, killZombie, recover } from '../outbreak/outbreak';
import { barricadeCap, nearestOpen, orderResident, safeBuilding } from '../agents/brain';
import { growStat, s01, stat, STAT_INFO, type StatId, type Stats } from '../agents/stats';
import { onStopped } from '../events/stories';
import { isBurning } from '../events/fires';

/**
 * Survivor mode: the player is one resident of a living town. The simulation
 * runs as usual and stops at the moments that matter (a zombie at arm's
 * length, someone pounding on the door, an empty fridge, a bite) to ask what
 * to do. Every option shows its odds, which come from the player's stats.
 * Choices are commands, so a game replays exactly.
 */

export type Background = 'nurse' | 'cop' | 'runner' | 'handy' | 'talker' | 'lucky';
export type Flaw = 'none' | 'asthma' | 'squeamish' | 'clumsy';
export type Household = 'alone' | 'couple' | 'family';
export type SvDifficulty = 'slow' | 'outbreak' | 'overrun';

export const BACKGROUNDS: Record<Background, { icon: string; name: string; job: string; desc: string }> = {
  nurse: { icon: '🩺', name: 'Nurse', job: 'Nurse', desc: 'Can try to clean out a bite before it takes hold.' },
  cop: { icon: '👮', name: 'Police officer', job: 'Police Officer', desc: 'Trained: much better odds in a fight, never too scared to try.' },
  runner: { icon: '🏃', name: 'Runner', job: 'Courier', desc: 'Faster when running, and better odds of getting away.' },
  handy: { icon: '🔧', name: 'Handyman', job: 'Carpenter', desc: 'Boards up doors twice as fast.' },
  talker: { icon: '🗣', name: 'Smooth talker', job: 'Salesperson', desc: 'Strangers open their doors for you; family listens.' },
  lucky: { icon: '🍀', name: 'Lucky', job: 'Unemployed', desc: 'Once a day, a roll that went wrong is rolled again.' },
};
export const FLAWS: Record<Flaw, { icon: string; name: string; desc: string; points: number }> = {
  none: { icon: '—', name: 'No flaw', desc: 'Nothing holding you back.', points: 0 },
  asthma: { icon: '😮‍💨', name: 'Asthmatic', desc: 'Slower when running, worse odds of getting away.', points: 10 },
  squeamish: { icon: '🤢', name: 'Squeamish', desc: 'More likely to freeze, worse in a fight.', points: 10 },
  clumsy: { icon: '🫨', name: 'Clumsy', desc: 'Bad at hiding and sneaking.', points: 10 },
};
export const SV_DIFFICULTY: Record<SvDifficulty, { label: string; zombies: number; desc: string }> = {
  slow: { label: 'Slow burn', zombies: 1, desc: 'One zombie. Time to prepare.' },
  outbreak: { label: 'Outbreak', zombies: 3, desc: 'Three zombies across town.' },
  overrun: { label: 'Overrun', zombies: 8, desc: 'Eight zombies. Good luck.' },
};
/** Character creation: every stat starts here, then points are spent on top. */
export const STAT_BASE = 30, STAT_MAX = 90, STAT_POINTS = 100;
/** Survive this long after the first zombie appears and the army arrives. */
export const RESCUE_HOURS = 72;

export interface SurvivorSetup {
  name: string; age: number; household: Household; background: Background; flaw: Flaw;
  stats: Stats; difficulty: SvDifficulty;
}

export type ChoiceKind = 'threat' | 'freeze' | 'inside' | 'knock' | 'look' | 'bitten' | 'fever' | 'hunger' | 'alarm' | 'siege' | 'family' | 'neighbour' | 'outing';

export interface ChoiceOption {
  id: string; icon: string; label: string; detail: string;
  /** Odds of it working (0..1), if it's a gamble. */
  chance?: number;
  /** The stats the odds come from. */
  stats?: StatId[];
  /** Why it can't be picked. */
  locked?: string;
  /** Picked for you if the pressure timer runs out. */
  fallback?: boolean;
}
export interface Choice {
  id: number; kind: ChoiceKind; tick: number; icon: string; title: string; text: string;
  options: ChoiceOption[];
  data: { zombie?: number; building?: number; resident?: number; knock?: number };
}
export interface JournalEntry { tick: number; icon: string; title: string; picked: string; outcome: string; good: boolean | null }
export type SvEnding = 'died' | 'turned' | 'walked' | 'rescued' | 'cleared';
export interface SvOutcome { tick: number; ending: SvEnding; title: string; text: string; score: number; badges: string[] }

export interface SurvivorState {
  playerId: number;
  setup: SurvivorSetup;
  family: number[];
  startTick: number;
  spawnAt: number;
  spawned: boolean;
  pending: Choice | null;
  nextChoice: number;
  journal: JournalEntry[];
  /** Last result, shown briefly in the HUD. */
  last: { tick: number; text: string; good: boolean | null } | null;
  /** Keys (kind or kind:id) → tick before which that prompt won't come up again. */
  cooldown: Record<string, number>;
  hiddenUntil: number;
  /** Heading to hospital to get a bite treated. */
  hospital: boolean;
  /** Told the family about the bite. */
  told: boolean;
  /** Family members being watched over after a bite (they get no surprise attack when they turn). */
  watching: number[];
  /** Family members being taken to hospital for a bite. */
  treating: number[];
  fever: boolean;
  /** The player's own knock on someone's door, to report how it went. */
  myKnock: { building: number; start: number } | null;
  /** When the last prompt came up (quiet spells get a story beat). */
  lastPrompt: number;
  bitten: boolean;
  alarmed: boolean;
  luckDay: number;
  tally: { saved: number; turnedAway: number; kills: number; escapes: number; hid: number; warned: number; bites: number };
  outcome: SvOutcome | null;
}

export type SurvivorCommand =
  | { type: 'svStart'; setup: SurvivorSetup }
  | { type: 'svChoose'; option: string }
  | { type: 'svOrder'; order: SvOrder }
  | { type: 'svQuit' };
export const isSurvivorCommand = (c: { type: string }): c is SurvivorCommand => c.type.startsWith('sv');

export type SvOrder = 'home' | 'board' | 'shop' | 'hospital' | 'police' | 'family';
export const ORDERS: Record<SvOrder, { icon: string; label: string; desc: string }> = {
  home: { icon: '🏠', label: 'Go home', desc: 'Head home and stay there.' },
  board: { icon: '🪚', label: 'Board up', desc: 'Go home and nail boards over the door.' },
  shop: { icon: '🛒', label: 'Supply run', desc: 'Get groceries for the house.' },
  family: { icon: '👨‍👩‍👧', label: 'Gather family', desc: 'Call everyone home.' },
  police: { icon: '🚓', label: 'Police station', desc: 'Shelter with the police.' },
  hospital: { icon: '🏥', label: 'Hospital', desc: 'Get checked out.' },
};

const clamp01 = (v: number) => Math.max(0.03, Math.min(0.97, v));
const fullName = (r: Resident) => `${r.firstName} ${r.lastName}`;
const pct = (c: number) => `${Math.round(c * 100)}%`;

export function player(st: SimState): Resident | null {
  const sv = st.survivor;
  return sv ? st.residents[sv.playerId] ?? null : null;
}

// ------------------------------------------------------------------ starting

function pickHousehold(st: SimState, want: Household): number {
  const homes = new Map<number, Resident[]>();
  for (const r of st.residents) { const h = homes.get(r.homeId) ?? []; h.push(r); homes.set(r.homeId, h); }
  const fits = (rs: Resident[]) => {
    const adults = rs.filter((r) => r.ageGroup !== 'child').length, kids = rs.length - adults;
    if (!rs.some((r) => r.ageGroup === 'adult')) return 0;
    if (want === 'alone') return rs.length === 1 ? 3 : rs.length === 2 ? 1 : 0;
    if (want === 'couple') return adults === 2 && !kids ? 3 : adults >= 2 && kids <= 1 ? 1 : 0;
    return kids >= 1 && adults >= 1 ? 2 + Math.min(kids, 2) : rs.length >= 3 ? 1 : 0;
  };
  let best = -1, bs = 0;
  for (const [home, rs] of [...homes].sort((a, b) => a[0] - b[0])) {
    const b = st.world.buildings[home];
    const sc = fits(rs) + (b.kind === 'house' ? 0.5 : 0);
    if (sc > bs) { bs = sc; best = home; }
  }
  return best >= 0 ? best : st.residents[0].homeId;
}

function startSurvivor(ctx: OutbreakCtx, setup: SurvivorSetup) {
  const st = ctx.state;
  const home = pickHousehold(st, setup.household);
  const household = st.residents.filter((r) => r.homeId === home);
  const me = household.filter((r) => r.ageGroup === 'adult').sort((a, b) => a.id - b.id)[0] ?? household[0];
  me.firstName = setup.name.trim().slice(0, 18) || 'Alex';
  me.age = Math.max(18, Math.min(80, Math.round(setup.age)));
  me.ageGroup = me.age >= 65 ? 'elder' : 'adult';
  const bg = BACKGROUNDS[setup.background];
  me.occupation = bg.job;
  me.stats = { ...setup.stats };
  me.growth = [];
  me.memories.push({ tick: st.tick, text: 'An ordinary morning. For now.', importance: 0.5 });
  // Family members recognise you under your new name.
  const family = household.filter((r) => r !== me).map((r) => r.id);
  // Pick the zombies' starting point far from home.
  const hb = st.world.buildings[home];
  applyOutbreakCommand(ctx, { type: 'addPathogen', preset: 'zombie' });
  st.survivor = {
    playerId: me.id, setup: { ...setup, stats: { ...setup.stats } }, family, startTick: st.tick,
    spawnAt: st.tick + Math.round(TICKS_PER_HOUR * 1.5), spawned: false,
    pending: null, nextChoice: 1, journal: [], last: null, cooldown: {}, hiddenUntil: -1,
    hospital: false, told: false, watching: [], treating: [], fever: false, myKnock: null, lastPrompt: 0, bitten: false, alarmed: false, luckDay: -1,
    tally: { saved: 0, turnedAway: 0, kills: 0, escapes: 0, hid: 0, warned: 0, bites: 0 },
    outcome: null,
  };
  ctx.log('story', `📖 ${fullName(me)}, ${me.age}, ${bg.name.toLowerCase()}, wakes up in ${hb.name}. Nobody knows yet what today will bring.`, [me.id]);
}

function spawnOutbreak(ctx: OutbreakCtx, sv: SurvivorState) {
  const st = ctx.state, me = st.residents[sv.playerId];
  const hb = st.world.buildings[me.homeId];
  const hx = hb.x + hb.w / 2, hz = hb.z + hb.d / 2;
  const n = SV_DIFFICULTY[sv.setup.difficulty].zombies;
  const pid = st.pathogens.length - 1;
  // Far from home: the walkable street tile farthest away, from a few random tries.
  for (let i = 0; i < n; i++) {
    let bx = -1, bz = -1, bd = -1;
    for (let k = 0; k < 40; k++) {
      const x = ctx.rng.int(1, st.world.width - 2), z = ctx.rng.int(1, st.world.height - 2);
      if (!ctx.nav.walkable(x, z)) continue;
      const d = Math.hypot(x - hx, z - hz) * (0.8 + ctx.rng.next() * 0.4);
      if (d > bd) { bd = d; bx = x; bz = z; }
    }
    if (bx >= 0) applyOutbreakCommand(ctx, { type: 'spawnZombies', pathogen: pid, count: 1, x: bx, z: bz });
  }
  sv.spawned = true;
}

// ------------------------------------------------------------------ rolls

function roll(ctx: OutbreakCtx, sv: SurvivorState, chance: number): { ok: boolean; lucky: boolean } {
  if (ctx.rng.chance(chance)) return { ok: true, lucky: false };
  const day = Math.floor(ctx.state.tick / TICKS_PER_DAY);
  if (sv.setup.background === 'lucky' && sv.luckDay !== day) {
    sv.luckDay = day;
    if (ctx.rng.chance(chance)) return { ok: true, lucky: true };
  }
  return { ok: false, lucky: false };
}

function escapeChance(sv: SurvivorState, r: Resident) {
  return clamp01(0.3 + s01(r, 'physical') * 0.45 + s01(r, 'nerve') * 0.15 + (sv.setup.background === 'runner' ? 0.15 : 0) - (sv.setup.flaw === 'asthma' ? 0.15 : 0));
}
function fightOdds(sv: SurvivorState, r: Resident) {
  return clamp01(fightChance(r) - (sv.setup.flaw === 'squeamish' ? 0.1 : 0));
}
function hideChance(sv: SurvivorState, r: Resident) {
  return clamp01(0.2 + s01(r, 'wits') * 0.6 - (sv.setup.flaw === 'clumsy' ? 0.15 : 0));
}
function fightLock(sv: SurvivorState, r: Resident): string | undefined {
  if (sv.setup.background === 'cop') return undefined;
  return stat(r, 'nerve') < 30 ? `Your hands won't stop shaking (needs 🧊 Nerve 30, you have ${Math.round(stat(r, 'nerve'))})` : undefined;
}

// ------------------------------------------------------------------ prompts

function ask(sv: SurvivorState, st: SimState, c: Omit<Choice, 'id' | 'tick'>) {
  sv.pending = { ...c, id: sv.nextChoice++, tick: st.tick };
  sv.lastPrompt = st.tick;
}

function zombieName(st: SimState, zb: Zombie) {
  const was = zb.fromResident !== null ? st.residents[zb.fromResident] : null;
  return was ? `the zombie that was ${was.firstName} ${was.lastName}` : 'a zombie';
}

function threatOptions(st: SimState, sv: SurvivorState, me: Resident, _zb: Zombie): ChoiceOption[] {
  const door = occupiedNearby(st, me);
  return [
    { id: 'run', icon: '🏃', label: 'Run for it', detail: 'Turn and sprint. If it catches you, it bites.', chance: escapeChance(sv, me), stats: ['physical', 'nerve'], fallback: true },
    { id: 'fight', icon: '👊', label: 'Fight it', detail: 'Grab something heavy and put it down. Lose, and you may be bitten.', chance: fightOdds(sv, me), stats: ['valor', 'physical'], locked: fightLock(sv, me) },
    { id: 'hide', icon: '🫥', label: 'Hide', detail: 'Duck behind a car or a hedge, hold your breath and hope it walks past.', chance: hideChance(sv, me), stats: ['wits'] },
    door
      ? { id: 'door', icon: '🚪', label: `Bang on the door of ${door.name}`, detail: `${door.occupants.length} ${door.occupants.length === 1 ? 'person is' : 'people are'} inside. They'll argue about it. ${sv.setup.background === 'talker' ? 'You can be very persuasive.' : 'Cooperation and who you know matter.'}`, stats: ['cooperation'] }
      : { id: 'door', icon: '🚪', label: 'Bang on a door', detail: 'Find somewhere with people inside.', locked: 'Nobody is inside any building close enough' },
  ];
}

function occupiedNearby(st: SimState, me: Resident): Building | null {
  let best: Building | null = null, bd = 12;
  for (const b of st.world.buildings) {
    if (!b.occupants.length || !b.accessible || isBurning(st, b.id) || st.zombies.some((z) => z.insideId === b.id)) continue;
    const d = Math.hypot(b.door.x + 0.5 - me.x, b.door.z + 0.5 - me.z);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function promptThreat(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, zb: Zombie) {
  const st = ctx.state;
  const zn = zombieName(st, zb);
  const freeze = clamp01((1 - s01(me, 'nerve')) * 0.35 + (sv.setup.flaw === 'squeamish' ? 0.12 : 0) - (sv.setup.background === 'cop' ? 0.2 : 0));
  if (ctx.rng.chance(freeze)) {
    ask(sv, st, {
      kind: 'freeze', icon: '🧊', title: 'You freeze',
      text: `${cap(zn)} is coming straight at you and your legs won't move. Your heart is hammering. (🧊 Nerve ${Math.round(stat(me, 'nerve'))}: ${pct(freeze)} chance of freezing.)`,
      options: [{ id: 'snap', icon: '😤', label: 'Snap out of it!', detail: 'It gets one lunge at you before you can move.', fallback: true }],
      data: { zombie: zb.id },
    });
    return;
  }
  ask(sv, st, {
    kind: 'threat', icon: '🧟', title: 'A zombie is coming for you',
    text: `${cap(zn)} has seen you and is ${Math.round(Math.hypot(zb.x - me.x, zb.z - me.z))} steps away.`,
    options: threatOptions(st, sv, me, zb), data: { zombie: zb.id },
  });
}

function promptInside(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, zb: Zombie, b: Building) {
  const st = ctx.state;
  const others = b.occupants.filter((id) => id !== me.id && isAlive(st.residents[id])).length;
  ask(sv, st, {
    kind: 'inside', icon: '🩸', title: `A zombie is inside ${b.name}!`,
    text: `${cap(zombieName(st, zb))} is loose in here${others ? ` with you and ${others} other${others === 1 ? '' : 's'}` : ''}. Screams from the next room.`,
    options: [
      { id: 'fight', icon: '👊', label: 'Fight it', detail: 'Stop it here, before it gets anyone else.', chance: fightOdds(sv, me), stats: ['valor', 'physical'], locked: fightLock(sv, me) },
      { id: 'evacuate', icon: '📣', label: 'Get everyone out', detail: others ? 'Shout, grab the kids, herd everyone to the door. You go last.' : 'Nobody else is here.', chance: clamp01(0.35 + s01(me, 'cooperation') * 0.3 + s01(me, 'nerve') * 0.25), stats: ['cooperation', 'nerve'], locked: others ? undefined : 'Nobody else is in here' },
      { id: 'run', icon: '🏃', label: 'Save yourself', detail: 'Out the back door, alone.', chance: clamp01(escapeChance(sv, me) + 0.15), stats: ['physical'], fallback: true },
      { id: 'hide', icon: '🚪', label: 'Lock yourself in a room', detail: 'Hide in the bathroom and wait for it to go.', chance: hideChance(sv, me), stats: ['wits'] },
    ],
    data: { zombie: zb.id, building: b.id },
  });
}

function promptKnock(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, ki: number, looked: boolean) {
  const st = ctx.state, k = st.knocks[ki], r = st.residents[k.resident], b = st.world.buildings[k.building];
  const rel = me.relationships.find((x) => x.id === r.id);
  const who = rel ? `${r.firstName}, your ${rel.kind}` : fullName(r);
  const door = { x: b.door.x + 0.5, z: b.door.z + 0.5 };
  let zNear = Infinity;
  for (const z of st.zombies) if (z.insideId == null) zNear = Math.min(zNear, Math.hypot(z.x - door.x, z.z - door.z));
  const voices = k.voices.filter((v) => v.id !== me.id).slice(0, 2).map((v) => `${st.residents[v.id].firstName}: "${v.why}"`).join(' ');
  const bitten = !!r.infection && !!st.pathogens[r.infection.pathogen]?.traits.zombify;
  const holdOdds = zNear < 3 ? clamp01(0.4 + s01(me, 'physical') * 0.35 + s01(me, 'nerve') * 0.2) : 1;
  ask(sv, st, {
    kind: looked ? 'look' : 'knock', icon: '🚪', title: `${who} is pounding on the door`,
    text: looked
      ? `Through the window: ${bitten ? `there's blood on ${r.firstName}'s sleeve. A bite.` : `${r.firstName} looks terrified, but you can't see a bite.`} ${zNear < 3 ? 'A zombie is right behind them.' : zNear < 8 ? 'A zombie is closing in.' : 'No zombie close yet.'}`
      : `"Please! Let me in!" ${zNear < 3 ? 'A zombie is right on their heels.' : zNear < 8 ? 'Something is shambling up the street behind them.' : ''} ${voices}`,
    options: [
      { id: 'open', icon: '🫴', label: 'Open the door and pull them in', detail: zNear < 3 ? 'Slam it before the zombie gets through.' : 'Quick, while the street is clear.', chance: holdOdds < 1 ? holdOdds : undefined, stats: holdOdds < 1 ? ['physical', 'nerve'] : undefined },
      { id: 'shut', icon: '🔒', label: 'Keep the door shut', detail: `${r.firstName} will have to keep running.`, fallback: true },
      ...(looked ? [] : [{ id: 'look', icon: '👁', label: 'Look through the window first', detail: 'Check for a bite and how close the zombie is. It costs a few seconds.', stats: ['wits'] as StatId[], locked: stat(me, 'wits') < 40 ? `Too panicked to think straight (needs 🧠 Wits 40, you have ${Math.round(stat(me, 'wits'))})` : undefined }]),
    ],
    data: { knock: k.start, resident: r.id, building: b.id },
  });
}

function promptBitten(ctx: OutbreakCtx, sv: SurvivorState, me: Resident) {
  const st = ctx.state;
  const fam = sv.family.filter((id) => isAlive(st.residents[id]));
  const hosp = st.world.buildings.filter((b) => b.kind === 'hospital' && b.accessible);
  ask(sv, st, {
    kind: 'bitten', icon: '🩸', title: "You've been bitten",
    text: 'Teeth marks in your arm. You know what happens to people who get bitten. You have hours, not days.',
    options: [
      { id: 'treat', icon: '🩺', label: 'Clean and burn the wound', detail: 'Cut it out, burn it clean, pray.', chance: clamp01(0.2 + s01(me, 'wits') * 0.25 + s01(me, 'nerve') * 0.1), stats: ['wits', 'nerve'], locked: sv.setup.background === 'nurse' ? undefined : 'Only a nurse would know how (🩺 Nurse background)' },
      { id: 'hospital', icon: '🏥', label: 'Get to the hospital', detail: hosp.length ? 'If you make it there before the fever starts, the doctors might stop it.' : 'There is no hospital in town.', locked: hosp.length ? undefined : 'No hospital', chance: hosp.length ? clamp01(0.4 + s01(me, 'wits') * 0.2) : undefined, stats: ['wits'] },
      { id: 'tell', icon: '🗣', label: 'Tell your family', detail: fam.length ? "They'll be ready when it happens. It will hurt them to hear it." : 'There is nobody to tell.', locked: fam.length ? undefined : 'Nobody to tell', stats: ['cooperation'] },
      { id: 'hide', icon: '🤐', label: 'Keep it to yourself', detail: 'Roll down your sleeve. Maybe it will be fine.', fallback: true },
      { id: 'walk', icon: '🚶', label: 'Walk away from everyone', detail: 'Leave town alone, so that when it happens you hurt nobody. This ends your story.' },
    ],
    data: {},
  });
}

function promptHunger(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, home: Building) {
  const st = ctx.state, h = hourOfDay(st.tick);
  const market = nearestOpen(ctx, me, ['supermarket', 'diner', 'cafe'], h);
  const helpers = sv.family.map((id) => st.residents[id]).filter((r) => isAlive(r) && r.ageGroup === 'adult' && r.insideId === home.id);
  const helper = helpers.sort((a, b) => stat(b, 'valor') - stat(a, 'valor') || a.id - b.id)[0];
  const starving = [me, ...sv.family.map((id) => st.residents[id])].filter((r) => r && isAlive(r) && r.needs.hunger >= 70).length;
  ask(sv, st, {
    kind: 'hunger', icon: '🍞', title: 'The cupboards are empty',
    text: `There's nothing left to eat in ${home.name}. ${starving > 1 ? `${starving} of you are going hungry.` : 'Your stomach is growling.'} Hungry people heal slower and tire faster.`,
    options: [
      { id: 'run', icon: '🛒', label: 'Make a supply run', detail: market ? `${market.name} is open. Out there, in the open.` : 'Everything is closed until morning.', locked: market ? undefined : 'Nothing is open right now', stats: ['valor'] },
      { id: 'send', icon: '🫵', label: helper ? `Send ${helper.firstName}` : 'Send someone else', detail: helper ? `Ask ${helper.firstName} to go. They might refuse.` : 'Nobody else here can go.', locked: helper && market ? undefined : !market ? 'Nothing is open right now' : 'Nobody here to send', chance: helper ? clamp01(0.25 + s01(helper, 'cooperation') * 0.4 + s01(me, 'cooperation') * 0.25 + (sv.setup.background === 'talker' ? 0.2 : 0)) : undefined, stats: ['cooperation'] },
      { id: 'raid', icon: '🥷', label: "Raid a neighbour's pantry", detail: "Slip into the house next door and take what you can. If they catch you, they won't forget.", chance: clamp01(0.3 + s01(me, 'wits') * 0.45 - (sv.setup.flaw === 'clumsy' ? 0.15 : 0)), stats: ['wits'] },
      { id: 'ration', icon: '🥄', label: 'Ration what crumbs are left', detail: 'Scrape together a thin meal for everyone. It buys a few hours.', fallback: true },
    ],
    data: { building: home.id, resident: helper?.id },
  });
}

function promptAlarm(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, zb: Zombie) {
  const st = ctx.state;
  const kidsAway = sv.family.map((id) => st.residents[id]).filter((r) => isAlive(r) && r.insideId !== me.homeId);
  ask(sv, st, {
    kind: 'alarm', icon: '📻', title: 'Something is wrong in town',
    text: `Screaming a few streets away. Someone on the radio says people are attacking each other, biting. It's ${Math.round(Math.hypot(zb.x - me.x, zb.z - me.z))} steps from you and coming this way.`,
    options: [
      { id: 'board', icon: '🪚', label: 'Go home and board up the door', detail: sv.setup.background === 'handy' ? 'You can do this fast.' : 'Hammer, nails, the old table.', stats: ['physical'] },
      { id: 'family', icon: '👨‍👩‍👧', label: 'Get your family home', detail: kidsAway.length ? `${kidsAway.map((r) => r.firstName).join(', ')} ${kidsAway.length === 1 ? 'is' : 'are'} out.` : 'Everyone is already home: you go too.', stats: ['cooperation'] },
      { id: 'warn', icon: '📣', label: 'Warn the neighbours', detail: 'Knock on doors up and down the street. It takes time, out in the open.', stats: ['cooperation', 'valor'] },
      { id: 'police', icon: '🚓', label: 'Head for the police station', detail: 'Strength in numbers, and guns.', fallback: true },
    ],
    data: { zombie: zb.id },
  });
}

function promptFever(ctx: OutbreakCtx, sv: SurvivorState, me: Resident) {
  const st = ctx.state;
  const others = me.insideId !== null ? st.world.buildings[me.insideId].occupants.filter((id) => id !== me.id).length : 0;
  ask(sv, st, {
    kind: 'fever', icon: '🤒', title: 'The fever starts',
    text: `You're burning up. Your vision swims. ${others ? `${others} ${others === 1 ? 'person is' : 'people are'} in here with you.` : "You're alone."} You don't have long.`,
    options: [
      { id: 'fight', icon: '💪', label: 'Fight it', detail: "Some people's bodies beat it. Maybe yours will.", chance: clamp01(0.04 + s01(me, 'nerve') * 0.1 + s01(me, 'physical') * 0.08), stats: ['nerve', 'physical'], fallback: true },
      { id: 'lock', icon: '🔐', label: 'Lock yourself in', detail: 'Tell them to bolt the door behind you. Whatever comes out, they will be ready for it.' },
      { id: 'walk', icon: '🚶', label: 'Walk away while you still can', detail: 'Out of town, alone. This ends your story.' },
    ],
    data: {},
  });
}

function promptFamily(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, o: Resident) {
  const st = ctx.state;
  const rel = me.relationships.find((x) => x.id === o.id);
  const hosp = st.world.buildings.some((b) => b.kind === 'hospital' && b.accessible);
  ask(sv, st, {
    kind: 'family', icon: '🩸', title: `${o.firstName} has been bitten`,
    text: `${o.firstName}${rel ? `, your ${rel.kind},` : ''} is holding a bloody arm and won't meet your eyes. You both know what it means.`,
    options: [
      { id: 'hospital', icon: '🏥', label: 'Take them to the hospital', detail: 'Both of you, out on the streets. The doctors might stop it if you get there in time.', chance: hosp ? clamp01(0.35 + s01(me, 'wits') * 0.2) : undefined, stats: ['wits'], locked: hosp ? undefined : 'No hospital' },
      { id: 'watch', icon: '🕯', label: 'Stay with them', detail: "Sit with them and watch. If they turn, you'll see it coming." },
      { id: 'out', icon: '🚪', label: 'Make them leave', detail: 'For everyone else\'s sake. They will never forgive you.', stats: ['nerve'] },
      { id: 'ignore', icon: '🤐', label: 'Pretend everything is fine', detail: 'Maybe it will pass.', fallback: true },
    ],
    data: { resident: o.id },
  });
}

function promptSiege(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, zb: Zombie, b: Building) {
  const st = ctx.state;
  const boards = Math.round(b.barricade ?? 0);
  ask(sv, st, {
    kind: 'siege', icon: '🚪', title: `A zombie is at the door of ${b.name}`,
    text: `Scratching. Thumping. ${cap(zombieName(st, zb))} knows someone is in here. ${boards ? `The boards are at ${boards}%.` : 'The door isn\'t boarded.'}`,
    options: [
      { id: 'quiet', icon: '🤫', label: 'Lights off, not a sound', detail: 'Make it lose interest.', chance: clamp01(0.25 + s01(me, 'wits') * 0.45 + s01(me, 'nerve') * 0.15), stats: ['wits', 'nerve'], fallback: true },
      { id: 'reinforce', icon: '🪚', label: 'Nail more boards over it', detail: b.resources.supplies > 0 ? 'Noisy, but it will hold.' : 'Nothing left to nail up.', stats: ['physical'], locked: b.resources.supplies > 0 ? undefined : 'No supplies left in here' },
      { id: 'fight', icon: '👊', label: 'Open up and fight it', detail: 'You have the doorway. Put it down before more come.', chance: clamp01(fightOdds(sv, me) + 0.1), stats: ['valor', 'physical'], locked: fightLock(sv, me) },
    ],
    data: { zombie: zb.id, building: b.id },
  });
}

/** Story beats for quiet stretches: a neighbour in trouble, or family who want to go out. */
function beat(ctx: OutbreakCtx, sv: SurvivorState, me: Resident): boolean {
  const st = ctx.state, t = st.tick;
  // Someone nearby being chased, or trapped with a zombie inside.
  let victim: Resident | null = null, where: Building | null = null, vd = 40;
  for (const [id, th] of ctx.threats) {
    const o = st.residents[id];
    if (!o || o === me || sv.family.includes(id) || th.d > 6 || o.state === 'inside') continue;
    const d = Math.hypot(o.x - me.x, o.z - me.z);
    if (d < vd) { vd = d; victim = o; where = null; }
  }
  for (const z of st.zombies) {
    if (z.insideId == null) continue;
    const b = st.world.buildings[z.insideId];
    const o = b.occupants.map((id) => st.residents[id]).find((x) => x && isAlive(x) && x !== me);
    if (!o || b.id === me.insideId) continue;
    const d = Math.hypot(b.x + b.w / 2 - me.x, b.z + b.d / 2 - me.z);
    if (d < vd) { vd = d; victim = o; where = b; }
  }
  if (victim) {
    const rel = me.relationships.find((x) => x.id === victim!.id);
    const who = rel ? `${victim.firstName}, your ${rel.kind}` : fullName(victim);
    ask(sv, st, {
      kind: 'neighbour', icon: '😱', title: 'Someone is screaming for help',
      text: where ? `${who} is trapped inside ${where.name} with a zombie, ${Math.round(vd)} steps from you.` : `${who} is being chased down the street, ${Math.round(vd)} steps from you.`,
      options: [
        { id: 'help', icon: '🦸', label: 'Go and help', detail: "Grab something heavy and run towards the screaming. You'll have to face it.", stats: ['valor', 'cooperation'] },
        { id: 'distract', icon: '📢', label: 'Make a racket to draw it off', detail: 'Bang pots, shout from where you are. It may come for you instead.', chance: clamp01(0.3 + s01(me, 'wits') * 0.4 + s01(me, 'valor') * 0.2), stats: ['wits', 'valor'], locked: where ? 'It is inside a building: it will not hear you' : undefined },
        { id: 'stay', icon: '🙈', label: 'Stay where you are', detail: "It's not your fight.", fallback: true },
      ],
      data: { resident: victim.id, building: where?.id, zombie: where ? st.zombies.find((z) => z.insideId === where!.id)?.id : ctx.threats.get(victim.id)?.zombieId },
    });
    return true;
  }
  // Family who want to go out.
  if (me.insideId !== null && t % (TICKS_PER_HOUR * 2) === 0) {
    const o = sv.family.map((id) => st.residents[id]).find((x) => isAlive(x) && x.insideId === me.insideId && x.ageGroup !== 'child' && !x.infection);
    if (!o) return false;
    const friend = o.relationships.filter((x) => !sv.family.includes(x.id) && x.id !== me.id && isAlive(st.residents[x.id]) && (x.kind === 'friend' || x.kind === 'parent' || x.kind === 'sibling'))
      .sort((a, b) => b.affinity - a.affinity || a.id - b.id)[0];
    if (!friend) return false;
    const f = st.residents[friend.id];
    const fb = st.world.buildings[f.homeId];
    ask(sv, st, {
      kind: 'outing', icon: '🧥', title: `${o.firstName} wants to go out`,
      text: `${o.firstName} is pulling on a coat. "${f.firstName} isn't answering the phone. I have to go to ${fb.name} and check on ${f.ageGroup === 'elder' ? 'them, they\'re old' : 'them'}."`,
      options: [
        { id: 'let', icon: '👋', label: 'Let them go', detail: 'Be careful.', fallback: true },
        { id: 'with', icon: '🤝', label: 'Go with them', detail: 'Safer in pairs. Riskier for you.', stats: ['valor', 'cooperation'] },
        { id: 'forbid', icon: '✋', label: 'Talk them out of it', detail: 'They might not listen.', chance: clamp01(0.25 + s01(me, 'cooperation') * 0.3 + s01(o, 'cooperation') * 0.25 + (sv.setup.background === 'talker' ? 0.25 : 0)), stats: ['cooperation'] },
      ],
      data: { resident: o.id, building: fb.id },
    });
    return true;
  }
  return false;
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ the loop

export function stepSurvivor(ctx: OutbreakCtx) {
  const st = ctx.state, sv = st.survivor;
  if (!sv || sv.outcome || sv.pending) return;
  const t = st.tick, me = st.residents[sv.playerId];
  if (!sv.spawned && t >= sv.spawnAt) spawnOutbreak(ctx, sv);
  if (end(ctx, sv, me)) return;
  if (!isAlive(me)) return;
  const cool = (k: string) => (sv.cooldown[k] ?? -1) > t;

  // Getting a bite seen to at the hospital.
  if (sv.hospital && me.infection && me.insideId !== null && st.world.buildings[me.insideId].kind === 'hospital') {
    sv.hospital = false;
    const c = clamp01(0.4 + s01(me, 'wits') * 0.2);
    if (me.infection.stage === 'incubating' && roll(ctx, sv, c).ok) {
      recover(ctx, me, st.pathogens[me.infection.pathogen], true);
      result(sv, t, '🏥', 'The hospital', 'Doctors', 'The doctors cut out the bite and pump you full of something. The fever never comes. You are going to live.', true);
      ctx.log('story', `🏥 Doctors at the hospital stop ${fullName(me)}'s bite from taking hold`, [me.id]);
    } else result(sv, t, '🏥', 'The hospital', 'Doctors', "The doctors look at the bite and shake their heads. It's too late.", false);
  }

  // How did banging on that door go?
  const mk = st.knocks.find((k) => k.resident === me.id);
  if (mk && !sv.myKnock) sv.myKnock = { building: mk.building, start: mk.start };
  if (!mk && sv.myKnock) {
    const b = st.world.buildings[sv.myKnock.building];
    sv.myKnock = null;
    if (me.insideId === b.id) { result(sv, t, '🚪', `The door of ${b.name}`, 'Knocked', `The door flies open and hands pull you inside ${b.name}.`, true); sv.tally.escapes++; }
    else result(sv, t, '🚪', `The door of ${b.name}`, 'Knocked', `Nobody at ${b.name} opens the door. You hear them arguing inside. You have to keep running.`, false);
  }
  // Family being treated at the hospital.
  for (const id of [...sv.treating]) {
    const o = st.residents[id];
    if (!isAlive(o) || !o.infection) { sv.treating.splice(sv.treating.indexOf(id), 1); continue; }
    if (o.insideId !== null && st.world.buildings[o.insideId].kind === 'hospital') {
      sv.treating.splice(sv.treating.indexOf(id), 1);
      if (o.infection.stage === 'incubating' && roll(ctx, sv, clamp01(0.35 + s01(me, 'wits') * 0.2)).ok) {
        recover(ctx, o, st.pathogens[o.infection.pathogen], true);
        result(sv, t, '🏥', 'The hospital', `${o.firstName}`, `The doctors save ${o.firstName}. The bite heals into an ugly scar.`, true);
        ctx.log('story', `🏥 Doctors stop ${fullName(o)}'s bite from taking hold`, [o.id]);
      } else result(sv, t, '🏥', 'The hospital', `${o.firstName}`, `The doctors can't help ${o.firstName}. It's too late.`, false);
    }
  }

  // 1. A zombie loose in the building you're in.
  if (me.insideId !== null && !cool('inside')) {
    const zb = st.zombies.find((z) => z.insideId === me.insideId);
    if (zb && sv.hiddenUntil <= t) { sv.cooldown.inside = t + 40; promptInside(ctx, sv, me, zb, st.world.buildings[me.insideId]); return; }
  }
  // 2. A zombie closing in outside.
  const th = ctx.threats.get(me.id);
  if (th && th.d < 7 && me.state !== 'inside' && sv.hiddenUntil <= t && !cool('threat') && !cool(`threat:${th.zombieId}`)) {
    const zb = st.zombies.find((z) => z.id === th.zombieId);
    if (zb) { sv.cooldown.threat = t + 45; sv.cooldown[`threat:${zb.id}`] = t + 100; sv.alarmed = true; promptThreat(ctx, sv, me, zb); return; }
  }
  // 3. Someone at your door.
  if (me.insideId !== null) {
    const ki = st.knocks.findIndex((k) => k.building === me.insideId && k.resident !== me.id && !cool(`knock:${k.resident}:${k.start}`));
    if (ki >= 0) {
      const k = st.knocks[ki];
      sv.cooldown[`knock:${k.resident}:${k.start}`] = t + TICKS_PER_HOUR;
      k.decideAt = Math.max(k.decideAt, t + 1);
      promptKnock(ctx, sv, me, ki, false);
      return;
    }
  }
  // 4. Just bitten.
  if (me.infection && st.pathogens[me.infection.pathogen]?.traits.zombify && !sv.bitten) {
    sv.bitten = true; sv.tally.bites++;
    promptBitten(ctx, sv, me);
    return;
  }
  if (!me.infection) { sv.bitten = false; sv.fever = false; }
  // 4b. The fever starts.
  if (me.infection && me.infection.stage === 'sick' && st.pathogens[me.infection.pathogen]?.traits.zombify && !sv.fever) {
    sv.fever = true;
    promptFever(ctx, sv, me);
    return;
  }
  // 4c. Someone in the family has been bitten.
  if (me.insideId !== null) {
    const o = sv.family.map((id) => st.residents[id]).find((x) => isAlive(x) && x.insideId === me.insideId && x.infection && st.pathogens[x.infection.pathogen]?.traits.zombify && !cool(`fam:${x.id}`));
    if (o) { sv.cooldown[`fam:${o.id}`] = Number.MAX_SAFE_INTEGER; promptFamily(ctx, sv, me, o); return; }
  }
  // 4d. A zombie scratching at the door.
  if (me.insideId !== null && !cool('siege')) {
    const b = st.world.buildings[me.insideId];
    const dx = b.door.x + 0.5, dz = b.door.z + 0.5;
    const zb = st.zombies.find((z) => z.insideId == null && z.siegeId === b.id && Math.hypot(z.x - dx, z.z - dz) < 2.5);
    if (zb) { sv.cooldown.siege = t + 3 * TICKS_PER_HOUR; promptSiege(ctx, sv, me, zb, b); return; }
  }
  // 5. Nothing to eat at home.
  if (me.insideId === me.homeId && !cool('hunger')) {
    const home = st.world.buildings[me.homeId];
    const hungry = me.needs.hunger >= 60 || sv.family.some((id) => { const r = st.residents[id]; return isAlive(r) && r.insideId === home.id && r.needs.hunger >= 75; });
    if (home.resources.food <= 0 && hungry) { sv.cooldown.hunger = t + 6 * TICKS_PER_HOUR; promptHunger(ctx, sv, me, home); return; }
  }
  // 6. A quiet spell: something happens nearby.
  if (sv.spawned && sv.alarmed && t - sv.lastPrompt > 7 * TICKS_PER_HOUR && t % 30 === 0) {
    if (beat(ctx, sv, me)) return;
  }
  // 7. The first sign of trouble.
  if (sv.spawned && !sv.alarmed) {
    let near: Zombie | null = null, nd = 28;
    for (const z of st.zombies) { const d = Math.hypot(z.x - me.x, z.z - me.z); if (d < nd) { nd = d; near = z; } }
    if (near || t > sv.spawnAt + 3 * TICKS_PER_HOUR) {
      sv.alarmed = true;
      const zb = near ?? st.zombies[0];
      if (zb) promptAlarm(ctx, sv, me, zb);
    }
  }
}

function result(sv: SurvivorState, t: number, icon: string, title: string, picked: string, outcome: string, good: boolean | null) {
  sv.journal.push({ tick: t, icon, title, picked, outcome, good });
  if (sv.journal.length > 80) sv.journal.splice(0, sv.journal.length - 80);
  sv.last = { tick: t, text: outcome, good };
}

// ------------------------------------------------------------------ choosing

function bite(ctx: OutbreakCtx, me: Resident, zb: Zombie | undefined, chance: number, why: string): boolean {
  if (!zb) return false;
  if (!ctx.rng.chance(chance)) return false;
  return infect(ctx, me, zb.pathogen, why, { zombie: zb });
}

function putDown(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, zb: Zombie) {
  const was = zb.fromResident !== null ? ctx.state.residents[zb.fromResident] : null;
  killZombie(ctx, zb);
  onStopped(ctx, me);
  sv.tally.kills++;
  me.memories.push({ tick: ctx.state.tick, text: `Stopped a zombie${was ? ` that used to be ${was.firstName}` : ''}`, importance: 1 });
  ctx.log('outbreak', `${fullName(me)} stopped a zombie${was ? ` (formerly ${was.firstName} ${was.lastName})` : ''}`, [me.id]);
  growStat(ctx, me, 'valor', 5, 'stopped a zombie');
  growStat(ctx, me, 'nerve', 3, 'stared one down and won');
}

function flee(ctx: OutbreakCtx, me: Resident, from?: { x: number; z: number }) {
  const b = from ? safeBuilding(ctx, me, from) : null;
  orderResident(ctx, me, b ? 'flee' : 'flee', b ? b.id : null, 40);
  me.running = true;
}

function choose(ctx: OutbreakCtx, optionId: string) {
  const st = ctx.state, sv = st.survivor, c = sv?.pending;
  if (!sv || !c) return;
  const opt = c.options.find((o) => o.id === optionId);
  if (!opt || opt.locked) return;
  sv.pending = null;
  const t = st.tick, me = st.residents[sv.playerId];
  const zb = c.data.zombie !== undefined ? st.zombies.find((z) => z.id === c.data.zombie) : undefined;
  const say = (text: string, good: boolean | null) => result(sv, t, c.icon, c.title, `${opt.icon} ${opt.label}`, text, good);
  const luck = (l: boolean) => (l ? ' 🍀 (Lucky: second chance.)' : '');

  switch (c.kind) {
    case 'freeze': {
      const bit = bite(ctx, me, zb, 0.25, 'Bitten while frozen in terror');
      growStat(ctx, me, 'nerve', 2, 'froze, and learned from it');
      say(bit ? 'It lunges while you stand there. Teeth sink into your arm.' : 'It lunges, and misses by an inch. You can move again.', bit ? false : null);
      if (zb && isAlive(me)) { sv.cooldown.threat = t; sv.cooldown[`threat:${zb.id}`] = t; ask(sv, st, { kind: 'threat', icon: '🧟', title: 'Now move!', text: `${cap(zombieName(st, zb))} is right there.`, options: threatOptions(st, sv, me, zb), data: { zombie: zb.id } }); }
      return;
    }
    case 'threat':
    case 'inside': {
      const b = c.data.building !== undefined ? st.world.buildings[c.data.building] : null;
      if (!zb) { say('It is already gone.', null); return; }
      if (opt.id === 'fight') {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) { putDown(ctx, sv, me, zb); say(`You put it down.${luck(r.lucky)}`, true); }
        else {
          const bit = bite(ctx, me, zb, 0.5, 'Bitten fighting a zombie');
          if (!bit) me.needs.health = Math.max(5, me.needs.health - 25);
          say(bit ? 'It overpowers you and bites down before you shove it off.' : 'You lose your grip and take a beating, but get away unbitten.', false);
          if (!b) flee(ctx, me, zb);
          else if (me.insideId !== null) ctx.evacuate(me);
        }
      } else if (opt.id === 'run') {
        const r = roll(ctx, sv, opt.chance!);
        if (b && me.insideId === b.id) ctx.evacuate(me);
        if (r.ok) {
          sv.tally.escapes++;
          if (zb.targetId === me.id) zb.targetId = null;
          zb.nextThink = t + 60;
          sv.hiddenUntil = t + 25;
          if (!b) flee(ctx, me, zb);
          if (b) for (const id of b.occupants) { const o = st.residents[id]; o?.memories.push({ tick: t, text: `${me.firstName} ran and left us with the zombie`, importance: 0.9 }); const rel = o?.relationships.find((x) => x.id === me.id); if (rel) rel.affinity = Math.max(-1, rel.affinity - 0.4); }
          say(b ? `You bolt out the back door.${luck(r.lucky)} Behind you, someone is screaming.` : `You outrun it.${luck(r.lucky)}`, b ? null : true);
          growStat(ctx, me, 'physical', 1, 'ran for their life');
        } else {
          const bit = bite(ctx, me, zb, 0.55, 'Bitten trying to run');
          if (!bit) me.needs.health = Math.max(5, me.needs.health - 15);
          if (!b) flee(ctx, me, zb);
          say(bit ? 'It grabs your jacket and bites before you tear free.' : 'It catches your arm, but you wrench free and keep running.', false);
        }
      } else if (opt.id === 'hide') {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) {
          sv.tally.hid++;
          sv.hiddenUntil = t + (b ? 90 : 60);
          if (zb.targetId === me.id) zb.targetId = null;
          zb.nextThink = t + 40;
          me.path = []; me.pathIndex = 0; me.running = false;
          if (me.state !== 'inside') me.state = 'outside';
          me.nextDecisionTick = t + 60;
          growStat(ctx, me, 'wits', 2, 'hid from a zombie');
          say(`You hold your breath. It shuffles right past you.${luck(r.lucky)}`, true);
        } else {
          const bit = bite(ctx, me, zb, 0.45, 'Found hiding by a zombie');
          if (!b) flee(ctx, me, zb); else ctx.evacuate(me);
          say(bit ? 'It finds you. You never stood a chance in that corner.' : "It finds you, but you squeeze past and run.", false);
        }
      } else if (opt.id === 'door') {
        const d = occupiedNearby(st, me);
        if (d) { orderResident(ctx, me, 'shelter', d.id, 40); me.running = true; me.refused = null; say(`You sprint for ${d.name} and start pounding on the door.`, null); }
      } else if (opt.id === 'evacuate' && b) {
        const r = roll(ctx, sv, opt.chance!);
        const out = b.occupants.map((id) => st.residents[id]).filter((o) => o && isAlive(o));
        for (const o of out) { ctx.evacuate(o); o.needs.fear = 100; }
        sv.hiddenUntil = t + 20;
        if (r.ok) {
          sv.tally.saved += out.length - 1;
          for (const o of out) if (o !== me) { o.memories.push({ tick: t, text: `${me.firstName} got everyone out when the zombie got in`, importance: 0.95 }); const rel = o.relationships.find((x) => x.id === me.id); if (rel) rel.affinity = Math.min(1, rel.affinity + 0.3); }
          zb.biteReadyTick = t + 30;
          growStat(ctx, me, 'cooperation', 3, 'got everyone out');
          growStat(ctx, me, 'valor', 2, 'went last');
          say(`Everyone makes it out.${luck(r.lucky)} You slam the door behind you.`, true);
        } else {
          const victims = out.filter((o) => o !== me);
          const v = victims.length ? ctx.rng.pick(victims) : null;
          if (v) infect(ctx, v, zb.pathogen, `Bitten inside ${b.name} while ${me.firstName} tried to get everyone out`, { zombie: zb });
          say(v ? `In the crush at the door, it gets ${v.firstName}.` : 'You get out, barely.', false);
        }
      }
      return;
    }
    case 'knock':
    case 'look': {
      const k = st.knocks.find((x) => x.start === c.data.knock && x.resident === c.data.resident);
      const r = st.residents[c.data.resident!];
      if (!k) { say(`${r.firstName} is gone from the door.`, null); return; }
      if (opt.id === 'look') { k.decideAt = t + 3; promptKnock(ctx, sv, me, st.knocks.indexOf(k), true); return; }
      k.decideAt = t;
      if (opt.id === 'open') {
        k.open = true;
        const voice = k.voices.find((v) => v.id === me.id);
        if (voice) voice.open = true; else k.voices.unshift({ id: me.id, open: true, why: 'Open the door!' });
        k.voices.sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : 0));
        if (opt.chance !== undefined) {
          const rr = roll(ctx, sv, opt.chance);
          k.safe = rr.ok; k.forced = !rr.ok;
          say(rr.ok ? `You haul ${r.firstName} in and slam the door on the zombie's fingers.${luck(rr.lucky)}` : `You pull ${r.firstName} in, but the zombie shoulders through the gap!`, rr.ok);
        } else { k.safe = true; say(`You pull ${r.firstName} inside.`, true); }
        sv.tally.saved++;
        growStat(ctx, me, 'cooperation', 3, `opened the door for ${r.firstName}`);
        me.feats.held++;
      } else {
        k.open = false;
        const voice = k.voices.find((v) => v.id === me.id);
        if (voice) voice.open = false; else k.voices.unshift({ id: me.id, open: false, why: 'Keep it shut!' });
        k.voices.sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : 0));
        sv.tally.turnedAway++;
        growStat(ctx, me, 'cooperation', -3, `kept the door shut on ${r.firstName}`);
        say(`You keep the door shut. ${r.firstName}'s fists pound on it, then stop. Footsteps, running.`, null);
      }
      return;
    }
    case 'bitten': {
      if (opt.id === 'treat' && me.infection) {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) { recover(ctx, me, st.pathogens[me.infection.pathogen], true); say(`You cut it out and burn it clean. It hurts like hell. The fever never comes.${luck(r.lucky)}`, true); growStat(ctx, me, 'nerve', 4, 'treated their own bite'); }
        else { me.needs.health = Math.max(10, me.needs.health - 15); say("You do everything right. It doesn't matter. You can feel it spreading.", false); }
      } else if (opt.id === 'hospital') {
        const h = st.world.buildings.filter((b) => b.kind === 'hospital' && b.accessible).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
        if (h) { sv.hospital = true; orderResident(ctx, me, 'seekCare', h.id, 4 * TICKS_PER_HOUR); say(`You set off for ${h.name}. Get there before the fever does.`, null); }
      } else if (opt.id === 'tell') {
        sv.told = true;
        for (const id of sv.family) {
          const o = st.residents[id];
          if (!isAlive(o)) continue;
          o.memories.push({ tick: t, text: `${me.firstName} told us they were bitten`, importance: 1 });
          o.needs.fear = Math.max(o.needs.fear, 60);
        }
        growStat(ctx, me, 'cooperation', 3, 'told the family the truth');
        say('You show them. Nobody speaks for a long time. Then they hold you. They will be ready.', null);
      } else if (opt.id === 'walk') {
        me.memories.push({ tick: t, text: 'Walked away so nobody would get hurt', importance: 1 });
        ctx.log('story', `🚶 ${fullName(me)} was bitten, and walked out of town alone so nobody else would get hurt`, [me.id]);
        say('You leave a note on the kitchen table and walk out of town. You do not look back.', null);
        finish(ctx, sv, me, 'walked');
      } else say('You roll down your sleeve and tell no one.', null);
      return;
    }
    case 'fever': {
      if (opt.id === 'fight' && me.infection) {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) { recover(ctx, me, st.pathogens[me.infection.pathogen], true); growStat(ctx, me, 'nerve', 6, 'beat the fever'); ctx.log('story', `✨ ${fullName(me)} fought off the fever. Against all odds, they're immune.`, [me.id]); say(`The fever breaks in the night. You wake up soaked, weak, and human.${luck(r.lucky)}`, true); }
        else say('You grit your teeth and hold on. It is not enough.', false);
      } else if (opt.id === 'lock') {
        sv.told = true;
        for (const id of me.insideId !== null ? st.world.buildings[me.insideId].occupants : []) { const o = st.residents[id]; if (o && o !== me) o.memories.push({ tick: t, text: `${me.firstName} locked themselves away when the fever came`, importance: 1 }); }
        say("You lock the door and slide the key underneath. 'Don't open it. Whatever you hear.'", null);
      } else if (opt.id === 'walk') {
        ctx.log('story', `🚶 ${fullName(me)} felt the fever coming and walked out of town alone`, [me.id]);
        say('You walk until the town lights are behind you.', null);
        finish(ctx, sv, me, 'walked');
      }
      return;
    }
    case 'family': {
      const o = st.residents[c.data.resident!];
      if (!isAlive(o)) { say(`It's too late for ${o.firstName}.`, false); return; }
      if (opt.id === 'hospital') {
        const h = st.world.buildings.filter((b) => b.kind === 'hospital' && b.accessible).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
        if (h) { sv.treating.push(o.id); orderResident(ctx, o, 'seekCare', h.id, 6 * TICKS_PER_HOUR); orderResident(ctx, me, 'seekCare', h.id, 4 * TICKS_PER_HOUR); say(`You put ${o.firstName}'s arm over your shoulder and head for ${h.name}.`, null); }
      } else if (opt.id === 'watch') {
        sv.watching.push(o.id);
        o.memories.push({ tick: t, text: `${me.firstName} stayed with me after I was bitten`, importance: 1 });
        say(`You sit with ${o.firstName} and hold their hand. You keep the hammer close.`, null);
      } else if (opt.id === 'out') {
        const away = st.world.buildings.filter((b) => b.id !== o.homeId && b.accessible && !isBurning(st, b.id) && b.kind !== 'hospital')
          .sort((a, b) => a.occupants.length - b.occupants.length || Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
        if (away) orderResident(ctx, o, 'shelter', away.id, 12 * TICKS_PER_HOUR);
        const rel = o.relationships.find((x) => x.id === me.id); if (rel) rel.affinity = -0.8;
        o.memories.push({ tick: t, text: `${me.firstName} threw me out after I was bitten`, importance: 1 });
        for (const id of sv.family) if (id !== o.id) st.residents[id].memories.push({ tick: t, text: `${me.firstName} made ${o.firstName} leave`, importance: 0.95 });
        growStat(ctx, me, 'cooperation', -4, `made ${o.firstName} leave`);
        growStat(ctx, me, 'nerve', 3, 'made the hardest choice');
        ctx.log('story', `🚪 ${fullName(me)} makes ${o.firstName}, bitten, leave the house`, [me.id, o.id]);
        say(`${o.firstName} looks at you for a long moment, then walks out without a word.`, null);
      } else say('Nobody says anything. Dinner is very quiet.', null);
      return;
    }
    case 'siege': {
      const b = st.world.buildings[c.data.building!];
      if (!zb) { say('It has already gone.', null); return; }
      if (opt.id === 'quiet') {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) { zb.siegeUntil = t; growStat(ctx, me, 'wits', 1, 'kept quiet with a zombie at the door'); say(`Silence. After a while, the scratching stops.${luck(r.lucky)}`, true); }
        else say("It doesn't give up. The thumping goes on into the night.", false);
      } else if (opt.id === 'reinforce') {
        const add = 15 + s01(me, 'physical') * 25 + (sv.setup.background === 'handy' ? 20 : 0);
        b.barricade = Math.min(barricadeCap(b), (b.barricade ?? 0) + add);
        b.resources.supplies = Math.max(0, b.resources.supplies - 1);
        say(`Bang, bang, bang. The boards are at ${Math.round(b.barricade)}% now. The zombie hears every nail.`, true);
      } else if (opt.id === 'fight') {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) { putDown(ctx, sv, me, zb); say(`You yank the door open and bring it down on the step.${luck(r.lucky)}`, true); }
        else {
          const bit = bite(ctx, me, zb, 0.4, 'Bitten at their own front door');
          if (ctx.rng.chance(0.5)) { zb.insideId = b.id; zb.insideSince = t; zb.biteReadyTick = t + 5; zb.siegeId = null; zb.path = []; }
          say(bit ? 'It gets its teeth into you before you can slam the door.' : zb.insideId === b.id ? 'You miss, and it shoves past you into the house!' : 'You miss and slam the door just in time.', false);
        }
      }
      return;
    }
    case 'neighbour': {
      const v = st.residents[c.data.resident!];
      if (opt.id === 'help') {
        const b = c.data.building !== undefined ? st.world.buildings[c.data.building] : st.world.buildings.filter((x) => x.accessible).sort((a, b2) => Math.hypot(a.door.x - v.x, a.door.z - v.z) - Math.hypot(b2.door.x - v.x, b2.door.z - v.z))[0];
        if (b) { orderResident(ctx, me, 'shelter', b.id, TICKS_PER_HOUR); me.running = true; }
        sv.cooldown.threat = t; if (zb) sv.cooldown[`threat:${zb.id}`] = t;
        growStat(ctx, me, 'valor', 2, `ran to help ${v.firstName}`);
        say(`You run towards the screaming.`, null);
      } else if (opt.id === 'distract' && zb) {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) {
          zb.targetId = null; zb.nextThink = t + 30;
          if (me.insideId !== null) { zb.siegeId = me.insideId; zb.siegeUntil = null; } else { zb.targetId = me.id; }
          sv.tally.saved++;
          v.memories.push({ tick: t, text: `${me.firstName} drew the zombie away from me`, importance: 1 });
          const rel = v.relationships.find((x) => x.id === me.id); if (rel) rel.affinity = Math.min(1, rel.affinity + 0.4); else v.relationships.push({ id: me.id, kind: 'friend', affinity: 0.6 });
          growStat(ctx, me, 'cooperation', 3, `saved ${v.firstName}`);
          say(`It turns its head toward the noise, and comes for you instead. ${v.firstName} gets away.${luck(r.lucky)}`, true);
        } else say('It doesn\'t even look up.', false);
      } else {
        growStat(ctx, me, 'cooperation', -1, `ignored ${v.firstName}'s screams`);
        me.memories.push({ tick: t, text: `Heard ${v.firstName} screaming and did nothing`, importance: 0.8 });
        say('You close the curtains. After a while, the screaming stops.', null);
      }
      return;
    }
    case 'outing': {
      const o = st.residents[c.data.resident!], b = st.world.buildings[c.data.building!];
      if (opt.id === 'let') { orderResident(ctx, o, 'shelter', b.id, 3 * TICKS_PER_HOUR); say(`${o.firstName} slips out the door.`, null); }
      else if (opt.id === 'with') { orderResident(ctx, o, 'shelter', b.id, 3 * TICKS_PER_HOUR); orderResident(ctx, me, 'shelter', b.id, 3 * TICKS_PER_HOUR); say(`You grab your coat too. "Stay close to me."`, null); }
      else {
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok) say(`${o.firstName} sits back down. "Fine. But we call again in an hour."${luck(r.lucky)}`, true);
        else { orderResident(ctx, o, 'shelter', b.id, 3 * TICKS_PER_HOUR); const rel = o.relationships.find((x) => x.id === me.id); if (rel) rel.affinity = Math.max(-1, rel.affinity - 0.15); say(`"I'm going whether you like it or not." The door slams.`, false); }
      }
      return;
    }
    case 'hunger': {
      const home = st.world.buildings[c.data.building!];
      const market = nearestOpen(ctx, me, ['supermarket', 'diner', 'cafe'], hourOfDay(t));
      if (opt.id === 'run' && market) {
        orderResident(ctx, me, 'shop', market.id, 2 * TICKS_PER_HOUR);
        growStat(ctx, me, 'valor', 2, 'went out for food');
        say(`You grab a bag and head for ${market.name}.`, null);
      } else if (opt.id === 'send') {
        const h = st.residents[c.data.resident!];
        const r = roll(ctx, sv, opt.chance!);
        if (r.ok && market) { orderResident(ctx, h, 'shop', market.id, 2 * TICKS_PER_HOUR); say(`${h.firstName} takes a deep breath and goes.${luck(r.lucky)}`, true); }
        else {
          const rel = h.relationships.find((x) => x.id === me.id); if (rel) rel.affinity = Math.max(-1, rel.affinity - 0.2);
          say(`${h.firstName} refuses: "Are you insane? You go!"`, false);
        }
      } else if (opt.id === 'raid') {
        const r = roll(ctx, sv, opt.chance!);
        const victim = st.world.buildings.filter((b) => b.id !== home.id && (b.kind === 'house' || b.kind === 'apartment') && b.resources.food > 0)
          .sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z) || a.id - b.id)[0];
        if (!victim) { say('Every house nearby is already picked clean.', false); return; }
        const take = Math.min(15, victim.resources.food);
        if (r.ok) {
          victim.resources.food -= take; home.resources.food += take;
          growStat(ctx, me, 'wits', 2, 'raided a pantry');
          say(`You slip into ${victim.name} and out again with ${take} days' worth of tins. Nobody saw.${luck(r.lucky)}`, true);
        } else {
          const owners = st.residents.filter((o) => o.homeId === victim.id && isAlive(o));
          for (const o of owners) {
            o.memories.push({ tick: t, text: `Caught ${me.firstName} stealing our food`, importance: 0.95 });
            const rel = o.relationships.find((x) => x.id === me.id);
            if (rel) rel.affinity = Math.max(-1, rel.affinity - 0.6); else o.relationships.push({ id: me.id, kind: 'friend', affinity: -0.6 });
            growStat(ctx, o, 'cooperation', -2, `${me.firstName} stole from them`);
          }
          growStat(ctx, me, 'cooperation', -3, 'got caught stealing');
          ctx.log('story', `🥷 ${fullName(me)} is caught stealing food from ${victim.name}`, [me.id]);
          say(owners.length ? `${owners[0].firstName} catches you with your hands in their cupboard. They won't open their door for you again.` : 'You trip over a bucket in the dark and run home with nothing.', false);
        }
      } else {
        for (const o of [me, ...sv.family.map((id) => st.residents[id])]) {
          if (!o || !isAlive(o) || o.insideId !== home.id) continue;
          o.needs.hunger = Math.max(0, o.needs.hunger - 30);
          o.needs.health = Math.max(15, o.needs.health - 5);
        }
        growStat(ctx, me, 'nerve', 2, 'held the family together');
        say('Half a packet of crackers each. It will have to do.', null);
      }
      return;
    }
    case 'alarm': {
      const home = st.world.buildings[me.homeId];
      if (opt.id === 'board') { orderResident(ctx, me, 'barricade', home.id, 3 * TICKS_PER_HOUR); say('You run home for the hammer.', null); }
      else if (opt.id === 'family') {
        callFamily(ctx, sv);
        const kid = sv.family.map((id) => st.residents[id]).find((o) => isAlive(o) && o.ageGroup === 'child' && o.insideId !== null && o.insideId !== home.id);
        if (kid) { orderResident(ctx, me, 'fetchKids', kid.insideId!, 3 * TICKS_PER_HOUR); say(`You call everyone home, then run to get ${kid.firstName} from ${st.world.buildings[kid.insideId!].name}.`, null); }
        else { orderResident(ctx, me, 'shelter', home.id, 2 * TICKS_PER_HOUR); say('You call everyone: "Come home. Now. Don\'t stop for anything."', null); }
      }
      else if (opt.id === 'warn') {
        let n = 0;
        for (const o of st.residents) {
          if (o === me || !isAlive(o) || Math.hypot(o.x - me.x, o.z - me.z) > 22) continue;
          o.needs.fear = Math.max(o.needs.fear, 60); o.lastScareTick = t; o.nextDecisionTick = Math.min(o.nextDecisionTick, t + 5);
          o.memories.push({ tick: t, text: `${me.firstName} came round warning everyone about the zombies`, importance: 0.85 });
          n++;
        }
        sv.tally.warned += n;
        growStat(ctx, me, 'cooperation', 3, 'warned the neighbours');
        ctx.log('warn', `📣 ${fullName(me)} runs down the street warning ${n} people about the zombies`, [me.id]);
        say(`You bang on doors and shout. ${n} people hear you and run for cover.`, true);
      } else {
        const p = st.world.buildings.filter((b) => b.kind === 'police' && b.accessible).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
        if (p) { orderResident(ctx, me, 'shelter', p.id, 4 * TICKS_PER_HOUR); say(`You head for ${p.name}.`, null); }
        else { orderResident(ctx, me, 'shelter', home.id, 2 * TICKS_PER_HOUR); say('There is no police station. You go home instead.', null); }
      }
      return;
    }
  }
}

function callFamily(ctx: OutbreakCtx, sv: SurvivorState) {
  const st = ctx.state;
  for (const id of sv.family) {
    const o = st.residents[id];
    if (!isAlive(o)) continue;
    const listens = o.ageGroup === 'child' || sv.setup.background === 'talker' || ctx.rng.chance(0.5 + s01(o, 'cooperation') * 0.5);
    if (listens) orderResident(ctx, o, 'shelter', o.homeId, 3 * TICKS_PER_HOUR);
  }
}

function order(ctx: OutbreakCtx, o: SvOrder) {
  const st = ctx.state, sv = st.survivor;
  if (!sv || sv.outcome || sv.pending) return;
  const me = st.residents[sv.playerId];
  if (!isAlive(me)) return;
  const near = (kind: Building['kind']) => st.world.buildings.filter((b) => b.kind === kind && b.accessible && !isBurning(st, b.id))
    .sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z) || a.id - b.id)[0];
  const H = TICKS_PER_HOUR;
  switch (o) {
    case 'home': orderResident(ctx, me, 'shelter', me.homeId, 3 * H); break;
    case 'board': orderResident(ctx, me, 'barricade', me.homeId, 3 * H); break;
    case 'shop': { const m = near('supermarket'); if (m) orderResident(ctx, me, 'shop', m.id, 2 * H); break; }
    case 'police': { const p = near('police'); if (p) orderResident(ctx, me, 'shelter', p.id, 4 * H); break; }
    case 'hospital': { const h = near('hospital'); if (h) { orderResident(ctx, me, 'seekCare', h.id, 4 * H); if (me.infection) sv.hospital = true; } break; }
    case 'family': callFamily(ctx, sv); orderResident(ctx, me, 'shelter', me.homeId, 3 * H); break;
  }
  sv.last = { tick: st.tick, text: `${ORDERS[o].icon} ${ORDERS[o].desc}`, good: null };
}

// ------------------------------------------------------------------ endings

function end(ctx: OutbreakCtx, sv: SurvivorState, me: Resident): boolean {
  const st = ctx.state;
  if (me.condition === 'dead') return finish(ctx, sv, me, 'died'), true;
  if (me.condition === 'zombie') return finish(ctx, sv, me, 'turned'), true;
  if (!sv.spawned) return false;
  if (st.tick >= sv.spawnAt + RESCUE_HOURS * TICKS_PER_HOUR) return finish(ctx, sv, me, 'rescued'), true;
  const live = st.zombies.length > 0 || st.residents.some((r) => r.infection && st.pathogens[r.infection.pathogen]?.traits.zombify);
  if (!live && st.tick > sv.spawnAt + TICKS_PER_HOUR) return finish(ctx, sv, me, 'cleared'), true;
  return false;
}

export function survivorScore(st: SimState, sv: SurvivorState, ending: SvEnding | null): { score: number; parts: [string, number][] } {
  const hours = Math.max(0, (st.tick - sv.spawnAt) / TICKS_PER_HOUR);
  const famAlive = sv.family.filter((id) => isAlive(st.residents[id])).length;
  const tl = sv.tally;
  const parts: [string, number][] = [
    ['Hours survived', Math.round(hours) * 5],
    ['People saved', tl.saved * 60],
    ['Zombies stopped', tl.kills * 40],
    ['Neighbours warned', tl.warned * 5],
    ['Family alive', famAlive * 80],
    ['Turned away', -tl.turnedAway * 15],
  ];
  if (ending === 'rescued' || ending === 'cleared') parts.push(['You made it', 300]);
  if (ending === 'walked') parts.push(['Walked away', 150]);
  return { score: Math.max(0, parts.reduce((a, [, v]) => a + v, 0)), parts };
}

function finish(ctx: OutbreakCtx, sv: SurvivorState, me: Resident, ending: SvEnding) {
  const st = ctx.state;
  if (sv.outcome) return;
  sv.pending = null;
  const famAlive = sv.family.filter((id) => isAlive(st.residents[id])).length;
  const tl = sv.tally;
  const badges: string[] = [];
  if (tl.saved >= 2) badges.push('🚪 Door holder');
  if (tl.kills >= 3) badges.push('🗡 Zombie slayer');
  else if (tl.kills >= 1) badges.push('👊 Fought back');
  if (tl.turnedAway >= 2) badges.push('🧊 Cold heart');
  if (sv.family.length && famAlive === sv.family.length && ending !== 'died' && ending !== 'turned') badges.push('👨‍👩‍👧 Family first');
  if (tl.hid >= 3) badges.push('🫥 Ghost');
  if (tl.escapes >= 3) badges.push('🏃 Untouchable');
  if (tl.warned >= 10) badges.push('📣 Town crier');
  if (!tl.bites && (ending === 'rescued' || ending === 'cleared')) badges.push('✨ Not a scratch');
  if (ending === 'walked') badges.push('🕯 Martyr');
  const days = Math.max(0, (st.tick - sv.spawnAt) / TICKS_PER_DAY);
  const span = days >= 1 ? `${days.toFixed(1)} days` : `${Math.max(0, Math.round(days * 24))} hours`;
  const titles: Record<SvEnding, string> = {
    died: 'You did not make it', turned: 'You turned', walked: 'You walked away',
    rescued: 'The army arrives. You made it.', cleared: 'The outbreak is over. You made it.',
  };
  const texts: Record<SvEnding, string> = {
    died: `${me.firstName} lasted ${span} after the first zombie appeared.`,
    turned: `${me.firstName} held on for ${span}, then the fever took them. Somewhere in town, a new zombie is walking.`,
    walked: `${me.firstName} chose to leave rather than risk the people they loved.`,
    rescued: `${RESCUE_HOURS / 24} days after the first bite, soldiers roll into town. ${me.firstName} walks out to meet them.`,
    cleared: 'The last zombie is down and nobody is sick any more. The town can start counting its dead.',
  };
  const { score } = survivorScore(st, sv, ending);
  sv.outcome = { tick: st.tick, ending, title: titles[ending], text: `${texts[ending]} ${famAlive}/${sv.family.length} of the family alive. Saved ${tl.saved}, turned away ${tl.turnedAway}, stopped ${tl.kills} zombies.`, score, badges };
  ctx.log('story', `📖 ${fullName(me)}'s story ends: ${titles[ending].toLowerCase()}`, [me.id]);
}

// ------------------------------------------------------------------ commands

export function applySurvivorCommand(ctx: OutbreakCtx, cmd: SurvivorCommand) {
  const st = ctx.state;
  switch (cmd.type) {
    case 'svStart': startSurvivor(ctx, cmd.setup); break;
    case 'svChoose': choose(ctx, cmd.option); break;
    case 'svOrder': order(ctx, cmd.order); break;
    case 'svQuit': st.survivor = null; break;
  }
}

/** The stats total a setup spends (for validating character creation). */
export function pointsSpent(s: Stats): number {
  return (Object.keys(STAT_INFO) as StatId[]).reduce((a, k) => a + (s[k] - STAT_BASE), 0);
}

/** Rough odds a character starts with, for the character creator. */
export function previewOdds(setup: Pick<SurvivorSetup, 'stats' | 'background' | 'flaw'>) {
  const s = (k: StatId) => setup.stats[k] / 100;
  return {
    fight: clamp01(0.12 + s('valor') * 0.25 + s('physical') * 0.3 + (setup.background === 'cop' ? 0.25 : 0) - (setup.flaw === 'squeamish' ? 0.1 : 0)),
    run: clamp01(0.3 + s('physical') * 0.45 + s('nerve') * 0.15 + (setup.background === 'runner' ? 0.15 : 0) - (setup.flaw === 'asthma' ? 0.15 : 0)),
    hide: clamp01(0.2 + s('wits') * 0.6 - (setup.flaw === 'clumsy' ? 0.15 : 0)),
    freeze: clamp01((1 - s('nerve')) * 0.35 + (setup.flaw === 'squeamish' ? 0.12 : 0) - (setup.background === 'cop' ? 0.2 : 0)),
  };
}
