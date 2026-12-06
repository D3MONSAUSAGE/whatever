import type { Rng } from '../core/rng';
import type { AgeGroup, Building, Resident, World } from '../core/types';
import { FIRST_NAMES, LAST_NAMES } from './names';

export const SKIN = [0xf6d7b8, 0xeac09b, 0xd9a47c, 0xb97f57, 0x8d5a3b, 0x5e3b26];
export const HAIR = [0x2a1d15, 0x4a2f1c, 0x7a4b25, 0xc58b3b, 0xe2c27a, 0x9a9a9a, 0xd9d9d9, 0xa2341f, 0x111111];
export const SHIRTS = [0xe4572e, 0x2e86ab, 0xf3a712, 0x29bf12, 0x9b5de5, 0xf15bb5, 0x00bbf9, 0xfee440, 0xffffff, 0x3d405b, 0xe07a5f, 0x81b29a];
export const PANTS = [0x2b2d42, 0x3c4f76, 0x5c4033, 0x6b705c, 0x1d3557, 0x8d99ae, 0x22223b];

interface JobSlot { building: Building; title: string; shift: [number, number] }

function jobSlots(world: World, rng: Rng): JobSlot[] {
  const slots: JobSlot[] = [];
  const add = (b: Building, title: string, n: number, shifts: [number, number][]) => {
    for (let i = 0; i < n; i++) slots.push({ building: b, title, shift: shifts[i % shifts.length] });
  };
  for (const b of world.buildings) {
    switch (b.kind) {
      case 'hospital': add(b, 'Doctor', 3, [[7, 19], [19, 7]]); add(b, 'Nurse', 5, [[7, 19], [19, 7], [7, 19]]); break;
      case 'police': add(b, 'Police Officer', 5, [[7, 19], [19, 7]]); break;
      case 'firestation': add(b, 'Firefighter', 4, [[8, 20], [20, 8]]); break;
      case 'school': add(b, 'Teacher', 5, [[7, 16]]); add(b, 'Janitor', 1, [[12, 21]]); break;
      case 'supermarket': add(b, 'Cashier', 4, [[7, 15], [14, 22]]); add(b, 'Store Manager', 1, [[9, 18]]); break;
      case 'warehouse': add(b, 'Warehouse Worker', 4, [[6, 15]]); add(b, 'Forklift Driver', 1, [[6, 15]]); break;
      case 'cafe': add(b, 'Barista', 2, [[6, 14], [10, 18]]); break;
      case 'diner': add(b, 'Cook', 2, [[11, 22], [7, 15]]); add(b, 'Waiter', 2, [[11, 22]]); break;
      case 'shop': add(b, 'Shopkeeper', 2, [[9, 19]]); break;
      case 'office': add(b, rng.pick(['Accountant', 'Engineer', 'Designer', 'Lawyer', 'Analyst', 'Journalist']), 6, [[9, 17]]); break;
      default: break;
    }
  }
  return rng.shuffle(slots);
}

function ageGroupOf(age: number): AgeGroup { return age < 18 ? 'child' : age >= 66 ? 'elder' : 'adult'; }

export function createPopulation(world: World, count: number, rng: Rng): Resident[] {
  const homes = world.buildings.filter((b) => b.kind === 'house' || b.kind === 'apartment');
  const school = world.buildings.find((b) => b.kind === 'school') ?? null;
  const slots = jobSlots(world, rng);
  const residents: Resident[] = [];
  const homeLoad = new Map<number, number>();
  const order = rng.shuffle([...homes]);
  let hi = 0;

  const make = (last: string, age: number, home: Building): Resident => {
    const ageGroup = ageGroupOf(age);
    const hairGrey = ageGroup === 'elder' && rng.chance(0.7);
    const r: Resident = {
      id: residents.length,
      firstName: rng.pick(FIRST_NAMES), lastName: last, age, ageGroup,
      appearance: {
        skin: rng.pick(SKIN), hair: hairGrey ? rng.pick([0x9a9a9a, 0xd9d9d9]) : rng.pick(HAIR),
        shirt: rng.pick(SHIRTS), pants: rng.pick(PANTS), shoes: rng.pick([0x222222, 0x5c3b1e, 0xeeeeee, 0x8b1e1e]),
        hairStyle: rng.int(0, 3),
        height: ageGroup === 'child' ? rng.range(0.62, 0.78) : rng.range(0.92, 1.06),
      },
      homeId: home.id, workId: null, occupation: ageGroup === 'elder' ? 'Retired' : 'Unemployed', shift: null,
      traits: { bravery: rng.next(), sociability: rng.next(), diligence: rng.next(), empathy: rng.next(), curiosity: rng.next() },
      needs: { health: 100, hunger: rng.range(10, 45), energy: rng.range(65, 95), fear: 0, social: rng.range(40, 80) },
      relationships: [], inventory: [{ item: 'Phone', qty: 1 }, { item: 'House keys', qty: 1 }],
      memories: [],
      x: home.door.x + 0.5, z: home.door.z + 0.5, prevX: home.door.x + 0.5, prevZ: home.door.z + 0.5,
      heading: 0, lane: rng.range(-0.22, 0.22),
      state: 'inside', insideId: home.id, action: 'stayHome',
      targetBuilding: home.id, targetTile: null, path: [], pathIndex: 0,
      nextDecisionTick: rng.int(0, 90), activityUntil: 0, stride: 0, lastDecision: null,
      condition: 'healthy', infection: null, immune: [], running: false, fightTarget: null, lastScareTick: -99999, feats: { stopped: 0, held: 0, spread: 0 },
    };
    if (ageGroup !== 'child') r.inventory.push({ item: 'Cash', qty: rng.int(5, 120) });
    r.memories.push({ tick: 0, text: `Lives at ${home.name}`, importance: 0.3 });
    home.occupants.push(r.id);
    residents.push(r);
    return r;
  };
  const relate = (a: Resident, b: Resident, ka: Resident['relationships'][0]['kind'], kb: Resident['relationships'][0]['kind'], aff: number) => {
    a.relationships.push({ id: b.id, kind: ka, affinity: aff });
    b.relationships.push({ id: a.id, kind: kb, affinity: aff });
  };

  while (residents.length < count && homes.length) {
    const home = order[hi++ % order.length];
    const load = homeLoad.get(home.id) ?? 0;
    const room = home.capacity - load;
    if (room <= 0) { if (hi > order.length * 4) break; continue; }
    const size = Math.min(room, count - residents.length, home.kind === 'apartment' ? rng.int(1, 3) : rng.int(1, 4));
    const last = rng.pick(LAST_NAMES);
    const fam: Resident[] = [];
    const elderHome = rng.chance(0.15);
    const a1 = make(last, elderHome ? rng.int(66, 88) : rng.int(22, 60), home);
    fam.push(a1);
    if (size >= 2) {
      const partner = rng.chance(size >= 3 ? 0.8 : 0.6);
      const a2 = make(partner ? last : rng.pick(LAST_NAMES), partner ? Math.max(19, a1.age + rng.int(-6, 6)) : rng.int(19, 35), home);
      if (partner) relate(a1, a2, 'spouse', 'spouse', rng.range(0.6, 1));
      else relate(a1, a2, 'friend', 'friend', rng.range(0.3, 0.8));
      fam.push(a2);
    }
    for (let k = 2; k < size; k++) {
      const parentAge = Math.min(...fam.slice(0, 2).map((p) => p.age));
      const kidAge = Math.max(4, Math.min(17, parentAge - rng.int(22, 36)));
      const kid = make(last, kidAge, home);
      for (const p of fam.slice(0, 2)) if (p.lastName === last) relate(p, kid, 'child', 'parent', rng.range(0.7, 1));
      for (const sib of fam.slice(2)) relate(sib, kid, 'sibling', 'sibling', rng.range(0.4, 0.9));
      fam.push(kid);
    }
    homeLoad.set(home.id, load + fam.length);
  }

  // Occupations.
  for (const r of residents) {
    if (r.ageGroup === 'child') {
      if (school && r.age >= 5) { r.workId = school.id; r.occupation = 'Student'; r.shift = [8, 15]; r.inventory.push({ item: 'Backpack', qty: 1 }); }
      continue;
    }
    if (r.ageGroup === 'elder' || rng.chance(0.12)) continue;
    const slot = slots.pop();
    if (!slot) continue;
    r.workId = slot.building.id; r.occupation = slot.title; r.shift = slot.shift;
    r.memories.push({ tick: 0, text: `Works as ${slot.title} at ${slot.building.name}`, importance: 0.4 });
    if (slot.title === 'Doctor' || slot.title === 'Nurse') r.inventory.push({ item: 'First-aid kit', qty: 1 });
    if (slot.title === 'Police Officer') r.inventory.push({ item: 'Radio', qty: 1 }, { item: 'Flashlight', qty: 1 });
  }
  // Coworkers know each other a little.
  const byWork = new Map<number, Resident[]>();
  for (const r of residents) if (r.workId !== null && r.occupation !== 'Student') { const l = byWork.get(r.workId) ?? []; l.push(r); byWork.set(r.workId, l); }
  for (const list of byWork.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (rng.chance(0.6)) relate(list[i], list[j], 'coworker', 'coworker', rng.range(0.1, 0.6));
  return residents;
}
