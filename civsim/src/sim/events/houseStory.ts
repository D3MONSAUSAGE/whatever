import { TICKS_PER_HOUR } from '../core/constants';
import { formatClock, hourOfDay } from '../core/clock';
import type { Building, Resident, SimEvent, SimState } from '../core/types';
import { currentWeather, powerOut } from './weather';
import { isBurning } from './fires';

/**
 * "What's going on inside": a short, live narrative for one building, written
 * from the actual simulation state. Read-only and RNG-free (variety comes from
 * a hash of who and what hour it is, so the text is stable within an hour).
 */
export type Tone = 'calm' | 'warn' | 'danger' | 'sad';
export interface StoryLine { text: string; tone: Tone; who: number[] }
export interface BuildingStory { mood: string; moodTone: Tone; title: string; lines: StoryLine[]; away: StoryLine[]; recent: SimEvent[] }

const pick = <T,>(list: T[], seed: number): T => list[Math.abs(Math.floor(seed)) % list.length];
const clock = (tick: number) => formatClock(tick).split('· ')[1];

const WORK: Partial<Record<Building['kind'], string[]>> = {
  cafe: ['is making coffees behind the counter', 'is wiping down tables', 'is chatting with a regular over the counter'],
  diner: ['is flipping burgers on the grill', 'is pouring refills of coffee', 'is carrying plates out of the kitchen'],
  hospital: ['is doing the rounds', 'is checking on a patient', 'is restocking the medicine cabinet'],
  police: ['is filing reports', 'is on the radio with dispatch', 'is cleaning their gear'],
  firestation: ['is polishing the fire engine', 'is checking the hoses', 'is cooking a big pot of chili for the crew'],
  school: ['is teaching a class', 'is marking homework', 'is on hallway duty'],
  supermarket: ['is stacking shelves', 'is at the checkout', 'is unloading a delivery'],
  office: ['is typing away at a desk', 'is stuck in a meeting', 'is staring at a spreadsheet'],
  shop: ['is behind the till', 'is arranging the window display', 'is helping a customer'],
  warehouse: ['is moving crates with a forklift', 'is counting stock', 'is taping up boxes'],
};
const HOME_ADULT = ['is reading a book on the couch', 'is cooking something that smells great', 'is doing the laundry', 'is on the phone with a friend',
  'is fixing a leaky tap', 'is watering the plants', 'is watching TV', 'is paying bills at the kitchen table'];
const HOME_CHILD = ['is playing video games', 'is doing homework (sort of)', 'is building a pillow fort', 'is drawing at the kitchen table', 'is bouncing a ball against the wall'];
const HOME_ELDER = ['is knitting by the window', 'is doing a crossword', 'is listening to the radio', 'is napping in the armchair', 'is sorting old photographs'];
const NO_POWER = ['is playing cards by candlelight', 'is reading by torchlight', 'is listening for news on a wind-up radio', 'is sitting in the dark, waiting for the lights'];
const HIDE = ['is hiding in the bathroom', 'is crouched behind the sofa', 'is hiding under the stairs', 'is peeking through the curtains, shaking'];
const SYMPTOM = ['coughing', 'burning up with a fever', 'shivering under three blankets', 'too weak to sit up'];

function timeOfDay(h: number) {
  return h < 5 ? 'Late at night' : h < 8 ? 'Early morning' : h < 12 ? 'Morning' : h < 14 ? 'Midday' : h < 18 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
}

function familyName(st: SimState, b: Building): string | null {
  const counts = new Map<string, number>();
  for (const r of st.residents) if (r.homeId === b.id) counts.set(r.lastName, (counts.get(r.lastName) ?? 0) + 1);
  let best: string | null = null, n = 0;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}

function meal(h: number) { return h < 10.5 ? 'breakfast' : h < 16 ? 'lunch' : 'dinner'; }

/** One sentence about what a person inside is up to. */
/** What someone is doing while a zombie is loose in the same building. */
function trapped(st: SimState, b: Building, r: Resident, seed: number): StoryLine {
  const n = r.firstName;
  const leaving = r.targetBuilding !== null && r.targetBuilding !== b.id;
  if (r.infection && r.infection.since > st.tick - TICKS_PER_HOUR) return { text: `${n} has been bitten and is pressing a towel to the wound.`, tone: 'danger', who: [r.id] };
  if (leaving) return { text: pick([`${n} is running for the front door.`, `${n} is scrambling out of a window.`, `${n} is shoving past the furniture to get out.`], seed), tone: 'danger', who: [r.id] };
  if (r.ageGroup === 'child') return { text: pick([`${n} is hiding under a bed, trying not to cry.`, `${n} is locked in the bathroom, shaking.`, `${n} is curled up in a wardrobe.`], seed), tone: 'danger', who: [r.id] };
  if (r.ageGroup === 'adult' && (r.traits.bravery > 0.55 || r.occupation === 'Police Officer' || r.occupation === 'Firefighter' || r.armed))
    return { text: pick([`${n} has grabbed a frying pan and is facing it down.`, `${n} is holding a chair between themselves and it.`, `${n} is yelling at everyone to get behind them.`], seed), tone: 'danger', who: [r.id] };
  return { text: pick([`${n} is screaming.`, `${n} has barricaded themselves in a bedroom.`, `${n} is backed into a corner of the kitchen.`, `${n} is frozen in the hallway.`], seed), tone: 'danger', who: [r.id] };
}

function describe(st: SimState, b: Building, r: Resident, seed: number, dark: boolean): StoryLine {
  const h = hourOfDay(st.tick);
  const who = [r.id];
  const n = r.firstName;
  const atHome = r.homeId === b.id;
  if (r.condition === 'sick' && r.infection) {
    const p = st.pathogens[r.infection.pathogen];
    if (b.kind === 'hospital') return { text: `${n} is in a hospital bed with ${p?.name ?? 'a fever'}, ${pick(SYMPTOM, seed)}.`, tone: 'warn', who };
    return { text: `${n} is curled up in bed with ${p?.name ?? 'something nasty'}, ${pick(SYMPTOM, seed)}.`, tone: 'warn', who };
  }
  const secret = r.condition === 'incubating' ? ' (They\'re infected and don\'t know it yet.)' : '';
  const tone: Tone = secret ? 'warn' : 'calm';
  if (r.action === 'barricade') {
    const t = (b.resources.supplies > 0 ? `${n} is nailing planks across the windows.` : `${n} is dragging furniture against the door.`);
    return { text: t + secret, tone: 'warn', who };
  }
  if (r.needs.fear > 70) return { text: `${n} ${pick(HIDE, seed)}.${secret}`, tone: 'danger', who };
  if (r.action === 'sleep') {
    const t = r.ageGroup === 'child' ? `${n} is fast asleep, clutching a teddy bear.` : r.ageGroup === 'elder' ? `${n} is snoring in the armchair.` : `${n} is asleep.`;
    return { text: t + secret, tone, who };
  }
  if (r.action === 'eat') {
    const t = atHome ? `${n} is having ${meal(h)}.` : `${n} is eating ${meal(h)} at a corner table.`;
    return { text: t + secret, tone, who };
  }
  if ((r.action === 'work' || r.action === 'school') && r.workId === b.id) {
    if (r.occupation === 'Student') return { text: `${n} is in class${pick(['', ', passing notes', ', staring out the window', ', actually paying attention'], seed)}.${secret}`, tone, who };
    const list = WORK[b.kind];
    return { text: `${n} ${list ? pick(list, seed) : 'is at work'}.${secret}`, tone, who };
  }
  if (r.action === 'shop') return { text: `${n} is filling a shopping cart${r.needs.fear > 15 ? ' as fast as possible' : ''}.${secret}`, tone, who };
  if (r.action === 'seekCare') return { text: `${n} is waiting to see a doctor.${secret}`, tone: 'warn', who };
  if (r.action === 'shelter' || r.action === 'flee') {
    const t = atHome ? `${n} is keeping away from the windows.` : `${n} ran in here to shelter${r.needs.fear > 40 ? ' and is still catching their breath' : ''}.`;
    return { text: t + secret, tone: 'warn', who };
  }
  const list = dark ? NO_POWER : r.ageGroup === 'child' ? HOME_CHILD : r.ageGroup === 'elder' ? HOME_ELDER : HOME_ADULT;
  return { text: `${n} ${atHome ? pick(list, seed) : 'is hanging around'}.${secret}`, tone, who };
}

/** Lines about grief, couples talking, and how people feel. */
function feelings(st: SimState, inside: Resident[], seed: number): StoryLine[] {
  const out: StoryLine[] = [];
  const recent = st.tick - TICKS_PER_HOUR * 12;
  for (const r of inside) {
    const m = [...r.memories].reverse().find((x) => x.tick > recent && /^Heard that/.test(x.text));
    if (m) { out.push({ text: `${r.firstName} can't stop thinking about it: ${m.text.replace(/^Heard that /, '').replace(/^./, (c) => c.toLowerCase())}.`, tone: 'sad', who: [r.id] }); break; }
  }
  // Two awake adults who know each other: talking, or arguing if scared.
  const awake = inside.filter((r) => (r.action === 'stayHome' || r.action === 'eat' || r.action === 'shelter') && r.condition !== 'sick' && r.ageGroup !== 'child' && r.needs.fear <= 70);
  for (const a of awake) {
    const rel = a.relationships.find((x) => (x.kind === 'spouse' || x.kind === 'sibling' || x.kind === 'friend') && awake.some((o) => o.id === x.id));
    if (!rel) continue;
    const o = st.residents[rel.id];
    const scared = Math.max(a.needs.fear, o.needs.fear) > 45;
    const text = scared
      ? pick([`${a.firstName} and ${o.firstName} are arguing in whispers about whether to make a run for it.`, `${a.firstName} is trying to calm ${o.firstName} down.`, `${a.firstName} and ${o.firstName} are taking turns watching the street.`], seed)
      : pick([`${a.firstName} and ${o.firstName} are chatting in the kitchen.`, `${a.firstName} is telling ${o.firstName} a long story about work.`, `${a.firstName} and ${o.firstName} are laughing about something.`], seed);
    out.push({ text, tone: scared ? 'warn' : 'calm', who: [a.id, o.id] });
    break;
  }
  return out;
}

export function buildingStory(st: SimState, b: Building): BuildingStory {
  const h = hourOfDay(st.tick);
  const hourSeed = Math.floor(st.tick / TICKS_PER_HOUR);
  const home = b.kind === 'house' || b.kind === 'apartment';
  const fam = home ? familyName(st, b) : null;
  const title = b.kind === 'house' && fam ? `The ${fam} house` : b.name;
  const lines: StoryLine[] = [];
  const dark = powerOut(st);
  const weather = currentWeather(st);
  const night = h < 6 || h >= 20;

  // Scene.
  const sky = weather === 'storm' ? 'Thunder rattles the windows.' : weather === 'rain' ? 'Rain drums on the roof.' : weather === 'fog' ? 'Fog presses against the glass.'
    : weather === 'cloudy' ? 'Grey skies outside.' : night ? 'The street outside is quiet.' : 'Sunlight slants through the windows.';
  lines.push({ text: `${timeOfDay(h)} at ${b.name}. ${sky}${dark ? ' The power is out.' : ''}`, tone: 'calm', who: [] });

  // Danger first.
  const burning = isBurning(st, b.id);
  if (burning) lines.push({ text: '🔥 The building is on fire! Smoke is pouring out of the windows.', tone: 'danger', who: [] });
  const besiegers = st.zombies.filter((z) => z.siegeId === b.id);
  const boards = b.barricade ?? 0;
  if (besiegers.length) {
    const was = besiegers.map((z) => (z.fromResident !== null ? st.residents[z.fromResident] : null)).find((r) => r && r.homeId === b.id);
    lines.push({
      text: `🧟 ${besiegers.length === 1 ? 'A zombie is' : `${besiegers.length} zombies are`} scratching at the front door.${was ? ` One of them is ${was.firstName}, who used to live here.` : ''}${b.occupants.length ? boards >= 50 ? ' The boards are holding, for now.' : ' Inside, everyone is holding their breath.' : ''}`,
      tone: 'danger', who: was ? [was.id] : [],
    });
  }
  // A zombie loose indoors: someone turned in here.
  const loose = st.zombies.filter((z) => z.insideId === b.id);
  const livingHere = b.occupants.some((id) => { const r = st.residents[id]; return r && r.condition !== 'dead' && r.condition !== 'zombie'; });
  for (const z of loose) {
    const was = z.fromResident !== null ? st.residents[z.fromResident] : null;
    const who = was ? `${was.firstName} ${was.lastName} has turned into a zombie in here${was.homeId === b.id ? ', in their own home' : ''}` : 'A zombie is loose in here';
    lines.push({
      text: `🧟 ${who}.${livingHere ? ' Everyone is screaming and trying to get away from it.' : ' It shuffles from room to room, looking for someone. Nobody is left inside.'}`,
      tone: 'danger', who: was ? [was.id] : [],
    });
  }
  // Someone being chased is at the door; the people inside are arguing about it.
  const knocks = (st.knocks ?? []).filter((k) => k.building === b.id);
  for (const k of knocks) {
    const r = st.residents[k.resident];
    const near = st.zombies.some((z) => z.insideId == null && Math.hypot(z.x - (b.door.x + 0.5), z.z - (b.door.z + 0.5)) < 4);
    lines.push({ text: `🚪 ${r.firstName} ${r.lastName} is pounding on the door, begging to be let in!${near ? ' A zombie is right behind them.' : ''}`, tone: 'danger', who: [r.id] });
    for (const v of k.voices.slice(0, 3)) {
      const o = st.residents[v.id];
      lines.push({ text: `${o.firstName} ${v.open ? 'wants to open it' : 'is holding the door shut'}: “${v.why}”`, tone: v.open ? 'warn' : 'danger', who: [o.id] });
    }
  }
  const br = st.breaches[b.id];
  if (br) {
    const ago = st.tick - br.tick;
    if (ago < TICKS_PER_HOUR * 2) lines.push({ text: `💥 The front door is splintered. Zombies broke in at ${clock(br.tick)}.`, tone: 'danger', who: [] });
    else if (ago < TICKS_PER_HOUR * 24) lines.push({ text: `The door is still broken from when zombies got in${br.count > 1 ? ` (${br.count} times now)` : ''}.`, tone: 'warn', who: [] });
  }
  if (boards >= 60) lines.push({ text: '🪵 The windows are boarded up with planks.', tone: 'warn', who: [] });
  else if (boards >= 15) lines.push({ text: '🪑 Furniture is piled up against the door.', tone: 'warn', who: [] });

  // Who's inside.
  const inside = b.occupants.map((id) => st.residents[id]).filter((r) => r && r.condition !== 'dead' && r.condition !== 'zombie');
  if (!inside.length && loose.length) {
    // Already said: the zombie has the place to itself.
  } else if (!inside.length) {
    const left = home ? st.residents.filter((r) => r.homeId === b.id) : [];
    if (home && left.length && left.every((r) => r.condition === 'dead' || r.condition === 'zombie')) lines.push({ text: 'The house is silent. Nobody who lived here is left.', tone: 'sad', who: [] });
    else lines.push({ text: home ? `Nobody's home${night ? ', and the lights are off' : ''}.` : b.hours && !(h >= b.hours[0] && h < b.hours[1]) ? 'Closed for the night. The lights are off.' : 'Nobody is here right now.', tone: 'calm', who: [] });
  } else {
    if (!home && inside.length > 1) {
      const staff = inside.filter((r) => r.workId === b.id).length;
      const guests = inside.length - staff;
      lines.push({ text: `${inside.length} people inside${staff && guests ? `: ${staff} working, ${guests} ${b.kind === 'hospital' ? 'patients and visitors' : b.kind === 'school' ? 'others' : 'customers'}` : ''}.`, tone: 'calm', who: [] });
    }
    const shown = inside.slice(0, 7);
    const minute = Math.floor(st.tick / (TICKS_PER_HOUR / 6));
    for (const r of shown) lines.push(loose.length ? trapped(st, b, r, r.id * 7 + minute) : describe(st, b, r, r.id * 7 + hourSeed, dark));
    if (inside.length > shown.length) lines.push({ text: `…and ${inside.length - shown.length} more.`, tone: 'calm', who: inside.slice(shown.length).map((r) => r.id) });
    if (!loose.length) lines.push(...feelings(st, inside, hourSeed + b.id));
  }
  { const hungry = b.occupants.map((id) => st.residents[id]).filter((o) => o && o.needs.hunger >= 85);
    if (hungry.length) lines.push({ text: hungry.length === 1 ? `${hungry[0].firstName} is starving.` : `${hungry.length} people in here are starving.`, tone: 'warn', who: hungry.map((o) => o.id) }); }
  if (home && b.resources.food < 5) lines.push({ text: b.resources.food <= 0 ? 'The fridge is empty.' : 'The fridge is almost empty.', tone: 'warn', who: [] });

  // Family members who aren't here (homes only).
  const away: StoryLine[] = [];
  if (home) {
    for (const r of st.residents) {
      if (r.homeId !== b.id || b.occupants.includes(r.id)) continue;
      const n = r.firstName;
      if (r.condition === 'dead') away.push({ text: `${n}'s chair sits empty.`, tone: 'sad', who: [r.id] });
      else if (r.condition === 'zombie' && loose.some((z) => z.fromResident === r.id)) continue;
      else if (r.condition === 'zombie') away.push({ text: `Nobody talks about what happened to ${n}.`, tone: 'sad', who: [r.id] });
      else if (r.state === 'inside' && r.insideId !== null) {
        const at = st.world.buildings[r.insideId];
        away.push({ text: `${n} is at ${at.name}${r.workId === at.id ? (r.occupation === 'Student' ? ' (school)' : ' (work)') : ''}.`, tone: r.needs.fear > 50 ? 'warn' : 'calm', who: [r.id] });
      } else away.push({ text: `${n} is out${r.running ? ', running' : ''}${r.targetBuilding !== null ? ` on the way to ${st.world.buildings[r.targetBuilding].name}` : r.action === 'leisure' ? ' in the park' : ''}.`, tone: r.running ? 'danger' : 'calm', who: [r.id] });
    }
  }

  // Overall mood.
  const lost = home && st.residents.some((r) => r.homeId === b.id && (r.condition === 'dead' || r.condition === 'zombie'));
  const sick = inside.some((r) => r.condition === 'sick');
  const scared = inside.some((r) => r.needs.fear > 50);
  const [mood, moodTone]: [string, Tone] = knocks.length ? ['Someone at the door!', 'danger'] : loose.length ? [livingHere ? 'A zombie is inside!' : 'Zombie inside', 'danger'] : burning ? ['On fire', 'danger'] : besiegers.length ? ['Under siege', 'danger']
    : br && st.tick - br.tick < TICKS_PER_HOUR * 2 ? ['Broken into', 'danger'] : inside.some((r) => r.action === 'barricade') ? ['Bracing for trouble', 'warn'] : scared ? ['Frightened', 'warn'] : sick ? ['Sickbed', 'warn']
    : lost ? ['Grieving', 'sad'] : !inside.length ? ['Empty', 'calm'] : night && inside.every((r) => r.action === 'sleep') ? ['Asleep', 'calm'] : ['Peaceful', 'calm'];

  const recent = [...(st.buildingLog[b.id] ?? [])].reverse();
  return { mood, moodTone, title, lines, away, recent };
}
