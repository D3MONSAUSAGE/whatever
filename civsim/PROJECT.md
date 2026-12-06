# CivSim — 3D Autonomous Civilization & Outbreak Sandbox

## Vision
A browser-based, local-first 3D sandbox: a procedurally generated voxel town whose
residents live autonomous lives (work, sleep, eat, socialise) and react to a
fictional, game-style zombie outbreak that the observer can unleash. The user is a
god-mode observer, not a player character. Stories must **emerge** from interacting
systems, never from scripts.

## Requirements evaluation
| Requirement | Assessment |
|---|---|
| Three.js rendering | ✅ Right choice. Mature, no build magic, full control over instancing/shadows. Babylon.js is heavier and more engine-like; react-three-fiber would put React's reconciler between the sim and the GPU and blur the sim/render boundary — rejected. |
| TypeScript simulation | ✅ Pure TS modules with **no DOM / Three imports**, so the engine can later move into a Web Worker or run headless in tests. |
| React UI | ✅ Only for 2D panels (HUD, inspectors, stats). Reads sim snapshots via `useSyncExternalStore`; never owns sim state. No state library needed. |
| Vite | ✅ Fast dev server, zero-config TS. |
| Local-first, no paid APIs | ✅ Everything runs in the browser; saves go to `localStorage`/file download. |
| Procedural assets | ✅ All geometry is generated from code (voxel "box builder" + instanced meshes). |
| 100–200 residents | ✅ Instanced character parts (≈7 draw calls for all residents). A* on a ~100×100 grid is <1 ms. Sim may move to a Worker in Phase 3 if profiling demands it. |
| Optional LLM | Designed as an *advisor* behind an interface (see ARCHITECTURE.md); the utility AI is always the fallback and the default. Not implemented now. |

### Proposed alternatives / additions
* **Vitest** (dev-only) for headless determinism and navigation tests — cheap, Vite-native.
* **No physics engine, no ECS library**: a grid world with typed arrays and plain
  objects is simpler and fully deterministic.
* Sim runs on the main thread in Phase 1 (simpler debugging); the engine API is
  message-friendly so a Worker move is mechanical.

## Non-goals (for now)
Multiplayer, server backends, realistic disease modelling (the outbreak is purely
fictional and game-oriented), manual 3D assets.

## Running
```
cd civsim
npm install
npm run dev      # http://localhost:5173
npm test         # headless simulation tests
npm run build    # typecheck + production build
```
