# Progress

## Phase 1 — Living diorama ✅ (complete, verified)

### Delivered
- **Scaffold**: Vite 8 + React 19 + TypeScript + Three.js r187; Vitest for headless tests. No other runtime deps.
- **Simulation core** (`src/sim`, zero DOM/Three imports): seeded sfc32 RNG stored in state, fixed 6-game-second ticks,
  command queue at tick boundaries, capped event log, JSON save/load (`toJSON`/`fromJSON`), state hash.
- **Procedural town**: variable-size road grid with named streets, sidewalks, zebra crossings, a country road leaving
  town, lake with beach, noise-driven forests. Blocks become: park(s) with fountain/pond/benches, commercial rows
  (cafés, diners, shops, office towers), hospital, school + playground, supermarket + parking, police + fire station,
  warehouse + loading docks, apartment blocks and houses with yards, mailboxes, parked cars.
- **Validation**: every door walkable, adjacent to its building and in one connected walk component; footprints intact;
  required building kinds present. Shown live in the World panel.
- **Navigation**: A* (octile, no corner cutting, per-terrain costs so people prefer sidewalks and crossings).
- **Residents**: households with spouses/children/siblings, coworkers, jobs with day/night shifts, students, retirees,
  traits, needs, inventory, memories, explainable utility AI (sleep / work / school / eat / shop / leisure / stay home).
- **Renderer**: one-draw-call merged voxel geometry for terrain and buildings, a distinct architecture per building
  type (gable roofs, clock tower, helipad, light bar, garage doors, awnings, balconies, water towers…), instanced
  props (≈1.5–2.4k), instanced 8-part animated characters, glowing windows driven by *actual occupancy*, street-lamp
  light pools and halos, day/night sky dome with sun, moon, stars and drifting voxel clouds that cast shadows,
  animated water, floating-island diorama slab.
- **Camera**: orbit / right-drag pan / zoom-to-cursor, WASD/arrows pan, Q/E rotate, Z/X zoom, smooth follow.
- **UI**: clock, pause + 6 speeds, population counts, world generator (seed, population, size, random seed, URL
  params), resident inspector (needs, live decision scores & factors, personality, relationships, inventory,
  memories, follow), building inspector (hours, occupancy, staff, residents, resources), event log, perf readout.

### Acceptance results
| Criterion | Result |
|---|---|
| `npm run build` / `npm test` pass | ✅ 8/8 tests, clean typecheck & build |
| Same seed ⇒ identical world & hash after 2 000 ticks | ✅ test |
| 1× vs 8× (and 32× vs 1×, different frame rates) ⇒ identical hash | ✅ test (pure `advance()` stepping) |
| Save → load → continue matches uninterrupted run | ✅ test |
| All doors walkable & mutually reachable | ✅ 30 seed/size combinations tested |
| Required building kinds, parks, trees, water | ✅ validator |
| Camera orbit/zoom/pan/keyboard; click to select & follow | ✅ verified in headless Chromium with real mouse/keyboard input |
| Full simulated day: needs in bounds, no stuck agents, people sleep/work/eat | ✅ test (120 residents) |
| 200 residents sim cost | ✅ ≈0.5 ms/tick in browser; test asserts < 2 ms |
| ≥ 50 FPS with 200 residents on a mid-range laptop | ⚠ **not yet measured on real GPU hardware.** Rendering is 37 draw calls / ≈300–425k triangles. Headless CI uses a software rasteriser (≈10 fps), which is not representative. |

### Known limitations / notes
- Bloom post-processing was tried and removed: `UnrealBloomPass` produced blank frames in the verification
  environment; night glow is done with emissive windows, additive halos and light pools instead (cheaper, robust).
- Residents pass through each other (lane offsets only); paths can zig-zag slightly on diagonals.
- Bundle is ≈890 kB (mostly Three.js); code-splitting not yet configured.
- `?capture` URL flag enables `preserveDrawingBuffer` for automated screenshots only.

## Next: Phase 2 — Daily life (see ROADMAP.md)

## Outbreak Lab (god-mode outbreak sandbox) — complete

Built on user request ahead of the Phase 2 roadmap order.

- **Diseases** (`sim/outbreak/pathogens.ts`): presets Zombie Virus, Rage Virus, Swift Flu, Grey Plague, Custom Strain. Each has 12 editable traits: spread mode, infectiousness, incubation, illness length, severity, visibility, lethality, zombify, zombie speed/senses/aggression, and mutation rate. Several diseases can run at once.
- **Simulation** (`sim/outbreak/outbreak.ts`): incubation → sickness → death, zombification or recovery (with immunity). Contact, airborne and bite transmission. Residents perceive threats, become afraid, flee, shelter, seek hospital care or fight back. Zombies chase, besiege and break into buildings. Diseases mutate. A cure reverts zombies.
- **Commands**: all go through `Simulation.dispatch` and are recorded in `state.commandLog`. Available: addPathogen, updatePathogen, infect, spawnZombies, cure.
- **UI** (`ui/OutbreakPanel.tsx`, toggled with ☣ or O):
  - Quick scenarios, plus disease tabs with live stats.
  - Release tools: random infection, click-a-person, click-to-drop zombies, a horde at the edge, and a cure.
  - Trait sliders and a town-health chart.
  - Topbar counts; the inspector shows health status; outbreak events are coloured in the log.
- **Verified**: 15 tests pass, including outbreak determinism, save/load, and flu-vs-plague balance. A Playwright run showed no page errors, and the drop tool, sliders, cure and Esc all work.

## Sound — complete

`src/audio/AudioEngine.ts` builds a procedural Web Audio soundscape with no audio files. It only reads sim state and events, so determinism is unaffected.

- **Ambience:** wind, a town hum that scales with how many people are outdoors, birds by day, crickets and owls at night, and a clock-tower bell on the hour (at 4× speed and below).
- **World:** zombie groans (rage zombies sound faster and higher), coughing from sick residents, and a tension drone that swells as zombies near the camera. A heartbeat plays while following a frightened resident.
- **Events:** screams on panic and bites, banging and splintering on break-ins, thuds when a door is held, fight hits, an ambulance siren on hospital trips, a toll on deaths, a chime on recovery, an eerie warble on mutation, an ominous sting when a disease is released, and a cure chime.
- **Mixing:** sounds are panned and attenuated by position relative to the camera; zooming in brings you closer. Each sound type is rate-limited at high speed, with a 28-voice cap and a compressor on the master. Audio suspends while the tab is hidden.
- **Controls:** speaker button and volume slider in the top bar, and M to mute. Settings persist in localStorage. Audio starts on the first click or key press, as browsers require.
- **Verified:** headless measurement of the master output:

  | Scene | RMS level | Peak |
  |---|---|---|
  | Calm morning | ≈ 0.011 | |
  | Zombies near camera | ≈ 0.065 | ≤ 0.28 (no clipping) |
  | Muted | 0 | 0 |

  No console errors.

## Save / load / reset — complete

- **Game menu** (💾 or G):
  - Start over:
    - **Rewind outbreak**: back to the snapshot taken automatically just before the first disease was released. It can be replayed again and again.
    - **Restart town**: same seed, day 1.
    - **New random town**.
    - **Build a custom town**: the seed, population and size controls moved here from the old top-right World panel.
  - Saves: Quick save plus Slots 1–3 (Ctrl/⌘+S quick saves), and an **Autosave** every 60 s of unpaused play. On page load, a toast offers to continue the autosave.
  - Files: **Export to file** and **Load from file** (plain JSON).
- **Undo**: every reset and load shows a toast with Undo, which restores the previous state.
- **Storage** (`src/app/saves.ts`): localStorage with gzip via CompressionStream; a 96² town mid-outbreak takes ~64 KB instead of ~310 KB. If storage is blocked by a sandboxed embed, slots fall back to memory and the menu warns that saves won't survive a reload.
- **Hardening**:
  - `Simulation.fromJSON` rejects non-save JSON with a clear message.
  - Overlapping save requests are queued, not dropped.
  - Panels remount on world replacement via `ctl.generation`.
- **Verified**:
  - 17 tests pass, including a compressed round-trip that resumes bit-identically and rejection of junk files.
  - Playwright run (no page errors): outbreak → save to slot → rewind (0 zombies, 0 diseases) → undo (5 zombies back) → restart → load slot → quick save → export → restart → import → junk file shows an error toast → reload → Continue restores the session.

## Infection view + bigger towns — complete

- **Infection view** (👁 button or V):
  - Everyone is recoloured by health: healthy green, infected red, zombies purple, recovered blue, dead grey. The rest of the town is dimmed.
  - An unlit beacon floats over each head; it scales with camera distance so it stays visible when zoomed out.
  - A legend strip shows live counts.
- **Building labels** (`render/labels.ts`): an HTML overlay projected from 3D, refreshed at 4 Hz and drawn beneath the UI panels. Each label shows:
  - who's inside, by status;
  - zombies besieging the door;
  - break-ins in the last 24 game hours, flashing for the first hour.
- **Break-in tracking**: new `SimState.breaches` (building id → last tick and count). It is recorded on every successful break-in, and older saves load with `{}`.
- **Town size**: the 🏙 Town menu (T; formerly 💾 Game) opens with "Build a new town" expanded.
  - Presets: Small 80²/40, Medium 96²/80, Large 128²/180, Huge 160²/350.
  - Residents slider 10–400; map size 80–160.
  - Verified 144² and 160² × 400 residents generate valid towns across 5 seeds each, at ≤0.5 ms/tick mid-outbreak.
- **Verified**: 18 tests pass. Playwright screenshots of close and far infection views and of a Huge town, with no page errors.

## Stories + drama (ideas 3 & 4) — complete

**Stories** (`sim/events/stories.ts`). Read-only and RNG-free, so the simulation plays out exactly the same with or without it.
- Milestones are logged once each as `story` events, stored with their position:
  - patient zero, first death, first zombie;
  - a disease reaching 25%, 50% or 75% of the town; death-toll milestones;
  - zombies outnumbering the living; the last person alive; the town falling; the outbreak ending;
  - the last survivors on a street; the last member of a household;
  - heroes (zombies stopped, doors held), super-spreaders and the zombies with the most bites.
- New per-character stats: `Resident.feats`, `Zombie.bites` and `Pathogen.patientZero`.
- `state.story.feed` keeps the 250 most recent highlight events, so they survive log trimming.
- Each midnight produces a `DaySummary` (totals, deltas, weather, top stories, the dead, hero of the day) and a `paper` event.

**UI**
- 📖 Stories panel (N) with three tabs:
  - Highlights, each with a 📍 button that flies the camera there and follows the person;
  - Heroes: stoppers, door holders, super-spreaders, deadliest zombies, patient zero;
  - Papers: the archive of daily editions.
- The Gazette newspaper is generated from the day summary: masthead, rule-based headline, lead stories, hero box, by-the-numbers table, obituaries, classifieds, and previous/next edition navigation. A toast offers each new edition.
- Event-log rows with a position now fly the camera there.

**Weather** (`sim/events/weather.ts`)
- A seeded forecast in 3-hour blocks, derived from a hash so it doesn't consume RNG. God mode can override it.
- Rain and storms keep people indoors through the utility AI. Fog, storms and night blackouts cut how far residents and zombies can see.

**Fires** (`sim/events/fires.ts`)
- A fire evacuates the building (with smoke damage) and makes it inaccessible; people won't go back in.
- Fires last 3–6 hours, spread to neighbouring buildings hourly (more in dry weather), and burn out faster in rain.

**Blackouts**
- `powerUniform` dims windows, street lamps, halos and light pools.

**God mode**
- New commands: weather, power and fire.
- The Outbreak Lab has a World events section (weather picker, blackout, random fire, click-to-burn) and new scenarios: Night of the dead, Fog of fear.

**Rendering**
- `render/weatherFx.ts`: overcast blend, fog distance, camera-following rain streaks, lightning flashes.
- `render/fx.ts`: additive flames, smoke that lingers after a fire is out, blood decals from events (fading over 2 game days), and flashing door rings plus red/blue beacons for 1 game hour after a break-in.

**Director** (F)
- The camera picks the most interesting recent story, fire, chase or person every 7–12 s, glides there with `CameraRig.flyTo`, follows the subject and slowly orbits.
- Shown with letterbox bars and a caption, and the side panels hide. Any drag, scroll or camera key hands control back.

**Audio**
- Rain bed, rolling thunder synced to lightning, a fire roar plus crackles at the nearest fire, a blackout power-down, a fire whoosh and a newspaper chime.

**Verified**
- 23 tests pass, including new ones for weather, rain keeping people in, fires, stories and the daily paper, and determinism plus save/load with every new system active.
- Playwright: fire in the rain, storm and blackout night, Stories, Heroes, the newspaper, jump-to and the Director all work with no page errors.
- Audio measurements: storm RMS 0.056 vs a clear day at 0.030; peaks ≤ 0.2.
- The top bar fits on one line from 1280 px up.

## Zombie follow, building stories, smarter residents
- **Zombies are selectable and followable**: out-of-town zombies (new `zombie` selection kind) and residents who turned (same figure, keyed by resident id). Zombie inspector shows who they were, what they're doing (hunting / clawing at a door), bites, family left behind, last memories. Toasts when the person you're watching gets infected, shows symptoms, turns, dies or goes inside. Director can now film zombies hunting. "Most dangerous zombies" rows follow the zombie.
- **What's going on inside** (`sim/events/houseStory.ts`): a live, RNG-free narrative for any building built from sim state: scene (time, weather, power), danger (fire, zombies at the door, break-ins, boards), what each person is doing, couples talking/arguing, grief, empty fridge, where the rest of the family is, and a per-building "Recently here" log (`state.buildingLog`). Mood chip.
- **Smarter residents** (`sim/agents/brain.ts`, `knowledge.ts`):
  - Board up the building they're hiding in (`barricade` 0–100, planks need supplies, furniture caps at 45%); boards cut break-in odds by up to 85%; zombies claw them down; a break-in knocks 50 off. Planks drawn on the door.
  - Parents fetch children from school/elsewhere and bring them home together.
  - Someone bursting in terrified warns everyone inside; panic spreads on the street to people near someone fleeing.
  - Town remembers where zombies were seen (3 game hours) and avoids going there.
  - Supply runs: braver people go for food when the pantry runs out mid-outbreak.
- Tests: `smart.test.ts` (4 tests). 27 passing.

## 🛡 Defend the Town (tower-defence mode)
- `sim/game/defense.ts`: deterministic game state in `SimState.game`, driven by `game*` commands and `stepGame` in `tick()`.
  - Waves of zombies (with HP) march from a named side of town toward the centre; later waves come from two sides. After the last wave the army arrives on a timer (win), or finish the cure (win). Lose if alive share drops under the goal.
  - **Fortify any building** (the user's idea: homes are the towers): L1 boarded up, L2 rooftop shooter, L3 sniper nest + searchlight (ignores night/fog). The shooter is a real resident inside (armed > trained > bravest); empty building = empty roof. Kills credit the resident (hero stories).
  - Spike traps on streets (slow + damage). Abilities: arm residents, supply drop, emergency alert, airstrike (cooldown), fund the cure. Repair/sell.
  - Points: start budget, hourly income scaled by survivors, bounty per kill. Stars and score; best score per difficulty in localStorage.
  - Residents value a fortified home during a game (stay home → shooters on roofs).
- Balance (headless bot): idle loses all difficulties; simple fortify bot wins easy/normal, loses hard.
- UI: 🛡 Defend button / B key, setup modal, HUD (wave timer, alive bar with goal marker, cure bar, tools), building defence section, game-over modal. God tools disabled during a game.
- Render `render/defenseFx.ts`: rooftop riflemen with muzzle flashes + tracers, searchlight cones, spike traps, airstrike fireball + scorch, range rings and placement preview. Audio: gunshots, booms, wave siren, victory/defeat stings.
- Tests: `defense.test.ts` (6). 33 passing.

## 🧱 Classic Tower Defense (all map sizes)
- `sim/game/td.ts`: deterministic state in `SimState.td`, `td*` commands, `stepTd` in `tick()`. Starting one ends Defend the Town and vice versa.
  - Zombies enter on one map edge (west→east where the streets connect; any side, or any walkable ground, as fallback) and walk **streets only** to the far edge along a Dijkstra flow field (8-neighbour, no corner cutting, float64 distances). Each one that gets through costs lives (walker/runner 1, brute 2, boss 5).
  - **Walls** (💰5) go on street tiles. `canPlace` refuses anything that would seal the route, trap a zombie, or block the entrance/exit, so walls can only lengthen the path. The route is a cache keyed by `td.layout` (never saved).
  - **Towers** anywhere off water: on rooftops, gardens or streets (on a street they block like a wall). Rifleman, Flamethrower (burns everything in a short cone, sets on fire), Grenadier (lobbed splash, leads its target), Sniper (long range, big hits), Tesla coil (chains). Three levels each; sell for 60%.
  - Waves: walkers; runners from wave 3; brutes from wave 4; a boss every 5 waves. HP grows quadratically. Clear bonus, early-send bonus, bounties. Easy 15 / Normal 20 / Hard 25 waves.
  - Everyone is locked indoors for the game (teleported home, strong stay-home bias in the brain). Outbreak narration is muted during the game.
- Render `render/tdFx.ts`: barricade walls, turrets that turn to their target (on roofs when built on a building), level pips, tracers, flame jets and burning zombies, grenade arcs and explosions, tesla bolts, HP bars, pulsing route dots, entrance/exit glow, placement ghost (green/red) and range ring.
- Controller: build tools `wall` + 5 towers; wall tool drag-paints (left-drag no longer rotates while building); rooftop-aware tile picking; click a piece to inspect; route redrawn when the layout changes; best score per difficulty (`civsim.tdbest.*`). Audio: zaps, flame roars, leak blips.
- UI: the 🛡 button opens a setup with two modes (Tower Defense / Defend the Town), difficulty, and **map size (Small/Medium/Large/Huge)** for both. TD HUD (money, lives, wave, countdown + "Send now +bonus", next-wave preview, build grid), piece inspector (stats with upgrade preview, kills, damage, upgrade/sell), game-over modal.
- Balance (headless bot, no walls): easy won, normal lost on the last wave, hard lost by wave 10. Walls make it easier for a player who builds a maze.
- Tests: `td.test.ts` (11). 44 passing.

## 🏠 Turning indoors
- Someone who turns inside a building now stays inside as a zombie (`Zombie.insideId`) instead of appearing at the front door. `stepZombieInside` (outbreak.ts): it lunges at once, then every ~1–2 min; bites, near-misses, and the bravest adult may fight it (`resolveFight`). People inside take a moment to get out (waking, kids slower) and run to another building (brain: "A zombie is loose in here!", no barricading, refuges skip such buildings). Once nobody is left for 20 min it stumbles out into the street.
- Indoor zombies are hidden in the renderer, unseen by passers-by, and out of reach of rooftop shooters, traps and airstrikes.
- House story: "🧟 X has turned into a zombie in here, in their own home", each person's reaction (hiding in a wardrobe, running for the door, bitten, facing it with a frying pan), mood "A zombie is inside!". All events land in the building's "Recently here" log. Zombie inspector shows "Loose inside …".
- Tests: `indoors.test.ts` (3). 47 passing.

## 🎭 Character stats & the door dilemma
- `sim/agents/stats.ts`: five stats 0–100 per resident (`Resident.stats`): 🤝 cooperation, 🦁 valor, 💪 physical, 🧠 wits, 🧊 nerve. Starting values come from traits, age and job with an RNG-free hash (towns play out the same; old saves get them on load). `stat()` lowers physical when hurt, tired or sick. `growStat` records why (`Resident.growth`) and logs big changes. `personality()` gives a one-liner ("Timid, with a big heart").
- **Door dilemma** (brain.ts `needsToKnock` / `startKnock` / `stepKnocks`, `SimState.knocks`): someone being chased who reaches a building with people inside bangs on the door and stands there. Everyone inside votes: cooperation and nerve for, family/friends strongly for, a zombie right behind or a visible bite or heavy boards against; weight by valor and wits (kids count less). Arguing takes longer; family opens fast. Open → pulled inside (a zombie on their heels may force its way in, `insideId`); shut → keeps running, won't try that door for an hour, trust in the refusers drops. Memories both ways; cooperation rises for openers and the rescued, falls for the turned-away.
- **Freezing**: on a close scare, chance (1 − nerve) × 0.45, once an hour: stands still for 1–2 minutes of game time; learns from it (+nerve).
- Stats drive behaviour: running speed (physical), fight choice and odds (valor, physical, nerve), who holds the door / fights indoors (valor), how far away zombies are spotted (wits). Growth: stopping a zombie (+valor, +nerve), holding a door (+valor), losing family (−nerve), surviving the illness (+nerve).
- UI: resident card "Character" sheet (bars, ▲▼ for recent change, last 3 reasons), "Banging on the door…" / "Frozen in terror". House story: "🚪 X is pounding on the door…" plus each voice ("Kofi wants to open it: 'We can't leave Ines out there!'"), mood "Someone at the door!". Door outcomes are story highlights.
- Tests: `character.test.ts` (5). 52 passing.

## 🧟 Zombie patience at boarded doors
- Before: a zombie that found a house with people inside never gave up. Boards came down at 4%/h per zombie, and break-in odds were tiny while boarded, so a lone zombie spent ~85–93% of its life at one door.
- Now (outbreak.ts): on reaching a door it gets patience of roughly 15–45 min game time (shorter for heavily boarded doors, longer for aggressive strains). When it runs out it gives up ("The boards held"), ignores that building for 6 h, wanders off up to ~22 tiles and doesn't look for a new door for 15 min. Choosing a door prefers unboarded houses. `Zombie.siegeUntil`, `Zombie.ignore` (null, not undefined, so save/load stays byte-identical).
- One zombie, 48 h, three seeds: time at doors 85–93% → 30–57%, and single-zombie outbreaks now actually spread.

## 🍞 Food that matters
- People always ate (1 food per meal from the building), but nothing ever restocked and hunger had no effect, so food was decoration. Supermarkets sold out by day 2; by day 6 a quarter of homes were empty.
- Deliveries (`stepDeliveries`, 05:00 daily): supermarkets, warehouses, diners, cafés, schools etc. get half their starting stock back, capped at it. If zombies are within 14 tiles of the door the driver turns back and it's logged.
- Hunger ≥ 85 = starving: no healing, health −3/h (floored at 15, never fatal by itself), extra tiredness (so weaker in fights and slower), eating weighs much more, and a "Starving at home" push to go shopping. Eating somewhere with no food does nothing. Logged when someone's home has run out; house story "X is starving."
- Tests: `patience.test.ts` (3). 55 passing.

## 🧍 Survivor mode (choose your own adventure)
- `sim/game/survivor.ts`: `SimState.survivor`, `sv*` commands. The player takes over one adult of a household (alone / partner / family) with their own name, age, background, flaw and stats (5 stats start at 30, 100 points to spend, max 90; a flaw gives +10). Zombies appear 1.5 h in, far from home (1 / 3 / 8 by difficulty). Survive 72 h after that and the army arrives.
- **The world stops for decisions**: `tick()` does nothing while `survivor.pending` is set. Prompts (with cooldowns), in priority order: a zombie loose in your building; a zombie closing in (with a nerve roll to freeze first); someone knocking on your door (open / shut / look first, wits 40); you're bitten (nurse-only treatment, hospital, tell family, hide it, walk away); the fever starts (fight it, lock yourself in, walk away); a family member bitten (hospital, stay with them, make them leave, ignore); a zombie at your door (keep quiet, reinforce, open up and fight); empty cupboards (supply run, send someone, raid a neighbour, ration); the first alarm (board up, fetch family incl. kids from school, warn the street, police station). Quiet spells (7 h) bring a story beat: someone screaming for help nearby (help / draw it off / stay put) or family wanting to go out (let / go with / talk them out of it).
- Every gamble shows its odds from the stats (fight = the sim's own fight formula, run = physical + nerve, hide = wits…). Locked options show why (needs 🧊 Nerve 30, 🩺 Nurse only…). Backgrounds: nurse, cop (counts as trained), runner (+speed), handyman (2× boarding), smooth talker (neighbours open up, family listens), lucky (one reroll a day). Flaws: asthmatic, squeamish, clumsy.
- Consequences ride on the existing sim: knocks are overridden by your vote (and held/fumbled doors), hiding makes zombies skip you (`hiddenFromZombies`), telling the family or watching over a bitten one gives a head start when they turn, theft and refusals change relationships and stats, orders hold your plan for a while. Between prompts your character runs on autopilot (but never fights on their own, and stops going to work once alarmed). Free orders: go home, board up, supply run, gather family, police, hospital.
- Endings: died, turned, walked away, rescued, outbreak cleared. Score (hours, saved, kills, warned, family alive, −turned away, ending bonus) and badges (Door holder, Zombie slayer, Cold heart, Family first, Ghost, Untouchable, Town crier, Not a scratch, Martyr). Best per difficulty in localStorage.
- UI (`ui/SurvivorPanel.tsx`): 🧍 Survivor button / third tab in the game setup: character creator with point-buy, live odds preview (fight/run/hide/freeze); HUD (needs, stats, family status, orders, last result, journal, find me); choice card with odds pills, keys 1–4, optional ⏱ pressure mode (12 s or the worst option is picked); ending screen with breakdown, badges and key moments, Play again. Audio sting on every choice.
- Tests: `survivor.test.ts` (5). 60 passing.
