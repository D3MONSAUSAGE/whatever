# Roadmap

Each phase ends with: app runs, tests pass, a browser screenshot check, PROGRESS.md updated.

## Phase 1 — Living diorama (current)
Seeded voxel town, camera, lighting/shadows, day/night, small animated population,
sim foundation.
**Acceptance**
- `npm run build` and `npm test` pass with zero errors.
- Same seed ⇒ identical world and identical state hash after 2 000 ticks.
- Running at 1× vs 8× for the same tick count yields the identical state hash.
- 100 % of building doors walkable and mutually reachable (validator).
- Town contains houses, roads, sidewalks, hospital, police, supermarket, warehouse,
  school, park(s), businesses, trees, water.
- Orbit/zoom/pan + keyboard pan; click a resident to select & follow.
- ≥ 50 FPS with 200 residents on a mid-range laptop (measured via on-screen FPS).

## Phase 2 — Daily life
Full utility AI (sleep/work/eat/shop/socialise), occupancy, opening hours, building
resources, relationships & memories, event log, resident & building inspectors.
**Acceptance**: inspector rationale equals recorded scores; 3 simulated days without
stuck agents (stuck-detector = 0); needs stay in bounds.

## Phase 3 — Perception & social
Line-of-sight/hearing perception, knowledge maps, rumours, family behaviour, helping.
Optional Web Worker sim. **Acceptance**: residents only act on perceived/known info
(test fixtures); 200 residents at ≥ 50 FPS, tick ≤ 4 ms.

## Phase 4 — Fictional outbreak
Spawn zombies, transformation states, fear, fleeing, sheltering, barricades, supply
runs, survivor groups. **Acceptance**: outcomes differ across seeds; no scripted events.

## Phase 5 — God mode & persistence
World config UI, world events, statistics charts, history log, save/load (JSON),
replays from seed + command log. **Acceptance**: save → load → continue matches an
uninterrupted run hash.

## Phase 6 — Optional advisor (LLM) interface, polish & performance.
