import * as THREE from 'three';
import type { SimState, World } from '../sim/core/types';
import { buildTerrain } from './terrain';
import { buildBuildings, updateWindowLights, type BuildingMeshes } from './buildings';
import { buildProps } from './props';
import { makeGlowMesh, makeHalos, nightUniform } from './glow';
import { ResidentMeshes } from './residents';
import { Sky } from './sky';
import { CameraRig } from './cameraRig';
import { BuildingLabels } from './labels';
import { WeatherFx } from './weatherFx';
import { EffectsFx } from './fx';
import { DefenseFx, type Preview } from './defenseFx';
import { TdFx, type TdGhost } from './tdFx';
import { powerUniform } from './glow';
import { currentWeather, powerOut } from '../sim/events/weather';

/**
 * Three.js view of a SimState. Reads state only; never mutates it.
 */
export class WorldRenderer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  rig!: CameraRig;
  private sky!: Sky;
  /** 0 by day, 1 at night (for audio). */
  get night() { return this.sky?.night ?? 0; }
  private staticGroup = new THREE.Group();
  private buildings: BuildingMeshes | null = null;
  private residents = new ResidentMeshes();
  private waterUniforms: { uTime: { value: number } } | null = null;
  private world: World | null = null;
  private windowTimer = 0;
  private time = 0;
  private labels: BuildingLabels;
  weather = new WeatherFx();
  fx = new EffectsFx();
  defense = new DefenseFx();
  td = new TdFx();
  /** Tower-defence: selected piece id and the placement ghost under the cursor. */
  selectedPiece: number | null = null;
  tdGhost: TdGhost | null = null;
  /** Set by the controller: building to show a range ring for, and the tool preview under the cursor. */
  selectedBuilding: number | null = null;
  preview: Preview | null = null;
  stats = { fps: 0, drawCalls: 0, triangles: 0 };
  private fpsAcc = 0; private fpsFrames = 0;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: location.search.includes('capture') });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.labels = new BuildingLabels(container);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.3, 1500);
    this.scene.fog = new THREE.Fog(0xcde6ff, 120, 420);
    this.scene.add(this.staticGroup, this.residents.group, this.weather.group, this.fx.group, this.defense.group, this.td.group);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  resize = () => {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  };

  /** Build all static geometry for a world. */
  setWorld(world: World) {
    this.world = world;
    this.labels.reset();
    this.fx.reset();
    this.defense.reset();
    this.td.reset();
    this.staticGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    });
    this.staticGroup.clear();
    if (this.sky) this.scene.remove(this.sky.group);
    this.sky = new Sky(world.width);
    this.scene.add(this.sky.group);

    const t = buildTerrain(world);
    this.waterUniforms = t.waterUniforms;
    const props = buildProps(world);
    this.buildings = buildBuildings(world, props.lights);
    const lights = makeGlowMesh(this.buildings.lights, 'light');
    this.staticGroup.add(t.ground, t.water, this.buildings.group, props.group, lights, props.pools, makeHalos(this.buildings.lights));
    updateWindowLights(this.buildings, world);
    if (!this.rig) this.rig = new CameraRig(this.camera, this.renderer.domElement, world.width);
    else this.rig.reset(world.width);
  }

  render(state: SimState, alpha: number, dt: number, hour: number, selected: number | null, follow: boolean, infectionView = false, followOverride: number | null = null, paused = false) {
    if (!this.world) return;
    this.time += dt;
    this.sky.update(hour, this.time, this.scene, this.renderer, this.camera.position.y);
    nightUniform.value = this.sky.night;
    const camDist0 = this.rig ? this.camera.position.distanceTo(this.rig.controls.target) : 60;
    this.weather.update(currentWeather(state), dt, this.time, this.rig ? this.rig.controls.target : new THREE.Vector3(), camDist0, paused, this.camera.position.y);
    this.sky.applyWeather(this.scene, this.weather.overcast, this.weather.fog, this.weather.flash);
    const power = powerOut(state) ? 0 : 1;
    powerUniform.value += (power - powerUniform.value) * Math.min(1, dt * (power ? 1.5 : 8));
    this.fx.update(state, this.time);
    this.defense.update(state, this.time, this.selectedBuilding, this.preview);
    if (this.waterUniforms) this.waterUniforms.uTime.value = this.time;
    if (infectionView) this.renderer.toneMappingExposure *= 0.72; // dim the town so status colours pop
    const camDist = this.rig ? this.camera.position.distanceTo(this.rig.controls.target) : 60;
    this.residents.update(this.world, state.residents, state.zombies, state.pathogens, alpha, this.time, selected, { on: infectionView, camDist });
    this.td.update(state, this.time, alpha, this.camera, (k) => this.residents.positions.get(k), this.selectedPiece, this.tdGhost);
    this.windowTimer -= dt;
    if (this.windowTimer <= 0 && this.buildings) { updateWindowLights(this.buildings, state.world); this.windowTimer = 0.5; }
    const fid = followOverride ?? (follow ? selected : null);
    const fp = fid !== null ? this.residentPosition(fid, state) : null;
    this.rig.update(dt, fp);
    this.renderer.render(this.scene, this.camera);
    this.labels.setVisible(infectionView);
    this.labels.update(state, this.camera, this.container.clientWidth, this.container.clientHeight, dt);
    const info = this.renderer.info.render;
    this.stats.drawCalls = info.calls; this.stats.triangles = info.triangles;
    this.fpsAcc += dt; this.fpsFrames++;
    if (this.fpsAcc >= 0.5) { this.stats.fps = Math.round(this.fpsFrames / this.fpsAcc); this.fpsAcc = 0; this.fpsFrames = 0; }
  }

  /** Visible position, or the door of the building the resident is inside. */
  residentPosition(id: number, state: SimState): THREE.Vector3 | null {
    const p = this.residents.positions.get(id);
    if (p) return p;
    if (id < 0) {
      const zs = state.zombies.find((z) => z.id === -id - 1);
      return zs ? new THREE.Vector3(zs.x - state.world.width / 2, 0.1, zs.z - state.world.height / 2) : null;
    }
    const r = state.residents[id];
    if (!r) return null;
    const zb = state.zombies.find((z) => z.fromResident === id);
    if (zb) return new THREE.Vector3(zb.x - state.world.width / 2, 0.1, zb.z - state.world.height / 2);
    const b = r.insideId !== null ? state.world.buildings[r.insideId] : null;
    const x = b ? b.x + b.w / 2 : r.x, z = b ? b.z + b.d / 2 : r.z;
    return new THREE.Vector3(x - state.world.width / 2, 0.1, z - state.world.height / 2);
  }

  private ndc(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  /** Screen-space nearest visible resident within a small radius. */
  pickResident(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    let best: number | null = null, bd = 26 * 26;
    const v = new THREE.Vector3();
    for (const [id, p] of this.residents.positions) {
      v.set(p.x, p.y + 0.35, p.z).project(this.camera);
      if (v.z > 1) continue;
      const sx = (v.x + 1) / 2 * rect.width + rect.left, sy = (1 - v.y) / 2 * rect.height + rect.top;
      const d = (sx - clientX) ** 2 + (sy - clientY) ** 2;
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  /** Tile under the cursor (ground plane), or null. */
  pickTile(clientX: number, clientY: number): { x: number; z: number } | null {
    if (!this.world) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05), hit)) return null;
    const x = Math.floor(hit.x + this.world.width / 2), z = Math.floor(hit.z + this.world.height / 2);
    if (x < 0 || z < 0 || x >= this.world.width || z >= this.world.height) return null;
    return { x, z };
  }

  /** Tile under the cursor, landing on rooftops when the cursor is over a building. */
  pickSurfaceTile(clientX: number, clientY: number): { x: number; z: number } | null {
    if (!this.world || !this.buildings) return this.pickTile(clientX, clientY);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const h = ray.intersectObject(this.buildings.group.children[0], false)[0];
    if (!h) return this.pickTile(clientX, clientY);
    const n = h.face ? h.face.normal : new THREE.Vector3(0, 1, 0);
    const x = Math.floor(h.point.x - n.x * 0.05 + this.world.width / 2), z = Math.floor(h.point.z - n.z * 0.05 + this.world.height / 2);
    if (x < 0 || z < 0 || x >= this.world.width || z >= this.world.height) return null;
    return { x, z };
  }

  pickBuilding(clientX: number, clientY: number): number | null {
    if (!this.world || !this.buildings) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    const hits = ray.intersectObject(this.buildings.group.children[0], false);
    if (!hits.length) return null;
    const h = hits[0];
    const n = h.face ? h.face.normal : new THREE.Vector3();
    const px = h.point.x - n.x * 0.1 + this.world.width / 2, pz = h.point.z - n.z * 0.1 + this.world.height / 2;
    let best: number | null = null, bd = Infinity;
    for (const b of this.world.buildings) {
      const dx = Math.max(b.x - px, 0, px - (b.x + b.w)), dz = Math.max(b.z - pz, 0, pz - (b.z + b.d));
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = b.id; }
    }
    return bd < 2.5 ? best : null;
  }

  dispose() {
    this.labels.dispose();
    window.removeEventListener('resize', this.resize);
    this.rig?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
