# Architecture

```
            ┌──────────────── React UI (src/ui) ────────────────┐
            │ HUD · inspectors · stats · log   (reads snapshots) │
            └───────▲───────────────────────────────┬───────────┘
                    │ subscribe (≈5 Hz)              │ commands
            ┌───────┴──────── SimController (src/app) ┴──────────┐
            │ fixed-step loop · speed · pause · command queue     │
            └───────▲───────────────────────────────┬───────────┘
   read-only state  │                               │ tick()
   + interp alpha   │                    ┌──────────▼───────────┐
┌───────────────────┴──┐                 │ Simulation (src/sim)  │
│ WorldRenderer        │◀── SimState ────│ canonical SimState    │
│ (src/render, Three)  │   (read-only)   │ world · residents ·   │
└──────────────────────┘                 │ clock · rng · events  │
                                         └───────────────────────┘
```

## Principles
1. **One source of truth** — `SimState` (plain, JSON-serialisable). Renderer and UI
   only read it. Derived caches (nav grid) are rebuilt from it, never saved.
2. **Deterministic fixed ticks** — 1 tick = 6 game-seconds. Speed changes *how many
   ticks run per real second*, never the tick size, so behaviour is identical at
   every speed. All randomness comes from a seeded `sfc32` RNG whose state lives in
   `SimState`. No `Math.random`/`Date` inside `src/sim`.
3. **Commands, not mutation** — UI actions become commands queued and applied at the
   next tick boundary (replayable, future-proof for save/replay and Workers).
4. **Render interpolation** — residents store previous + current positions; the
   renderer interpolates with the loop's accumulator fraction for smooth motion at
   any tick rate.
5. **Explainable decisions** — the utility AI records every candidate action, its
   score and the contributing factors. The inspector shows exactly that record.

## Directory layout
```
civsim/
  src/
    sim/                 # NO three/react/DOM imports
      core/              # rng, types, constants, clock
      world/             # procedural town generation + validation
      nav/               # walk grid + A* pathfinding
      agents/            # resident creation, names, utility AI
      engine.ts          # Simulation: tick(), commands, events
      __tests__/         # vitest: determinism, navigation, generation
    render/              # Three.js only; reads SimState
      voxel.ts           # box/quad geometry builder with vertex colours + AO tint
      palette.ts         # tile heights/colours, building palettes
      terrain.ts         # ground tiles, road markings, water, floating slab
      buildings.ts       # per-type architecture (merged mesh) + window instances
      glow.ts            # night-driven emissive instances (windows, beacons) + halos
      props.ts           # instanced trees, cars, lamps, benches, fountain…
      residents.ts       # instanced 8-part characters with walk cycle
      sky.ts             # sky dome, sun/moon, stars, clouds, day/night keyframes
      cameraRig.ts       # orbit/pan/zoom, keyboard, follow
      WorldRenderer.ts   # owns scene; picking; reads SimState only
    app/SimController.ts # loop + bridge between sim, renderer and UI
    ui/                  # React components
```

## Simulation model (Phase 1 foundation)
* **World**: tile grid (`Uint8Array`) of terrain types; buildings with footprint,
  door tile, purpose, capacity, occupants, resources, opening hours; props (trees,
  lamps, benches, parked cars) generated from the seed.
* **Navigation**: 4/8-neighbour A* with per-terrain costs (sidewalks cheap, roads
  costly so people use sidewalks, buildings/water blocked). Generation is validated:
  every door must be walkable and in one connected component.
* **Residents**: identity, appearance, age group, home, workplace/occupation,
  traits, needs (health, hunger, energy, fear), relationships, inventory, current
  activity, memories, last decision record.
* **Decision making**: utility AI — each candidate action computes a score from
  needs, time of day, traits and knowledge, with hysteresis for the current action.

## Optional LLM integration (future)
An `Advisor` interface (`propose(resident, context) → ActionId | null`) can be
consulted for *rare, important* decisions (leadership, conversations, summaries).
Its output is validated against the same legal action set, logged as the rationale,
and the utility AI remains the fallback. Calls would be async and their results
applied as commands at tick boundaries so determinism is preserved for replays.

## Rendering budget (Phase 1, 96×96 town, 60 residents)
≈37 draw calls: 1 merged terrain mesh, 1 water mesh, 1 merged building mesh, 1 window instancing mesh,
4 prop shape instancers, 1 beacon mesh, light pools, halos, 8 character-part instancers, sky, stars, clouds.
Windows are lit from real occupancy every 0.5 s; everything else static is built once per world.

## Known limitations (Phase 1)
* Flat terrain inside the town; no elevation.
* Residents do not collide with each other (they use small lane offsets).
* Sim runs on the main thread.
* No post-processing (bloom was unreliable in the verification environment).

## Audio

`src/audio/AudioEngine.ts` is a read-only consumer of `SimState` and `state.events`, driven each frame by `SimController.frame()` with the camera as the listener. All sounds are synthesised with Web Audio (oscillators, a shared noise buffer, filters, envelopes and stereo panners), and there are no assets.
