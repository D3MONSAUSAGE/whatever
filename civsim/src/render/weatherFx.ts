import * as THREE from 'three';
import type { WeatherKind } from '../sim/core/types';

const RAIN_MAX = 3200;
const TARGETS: Record<WeatherKind, { overcast: number; rain: number; fog: number }> = {
  clear: { overcast: 0, rain: 0, fog: 0 },
  cloudy: { overcast: 0.45, rain: 0, fog: 0 },
  rain: { overcast: 0.7, rain: 0.6, fog: 0.15 },
  storm: { overcast: 0.92, rain: 1, fog: 0.3 },
  fog: { overcast: 0.5, rain: 0, fog: 1 },
};

/**
 * Visual weather: smoothly blends overcast, fog and rain toward the current
 * weather, and fires lightning during storms. Rain is one instanced mesh of
 * streaks that follows the camera, so it costs the same anywhere in town.
 */
export class WeatherFx {
  group = new THREE.Group();
  overcast = 0; rain = 0; fog = 0; flash = 0;
  /** Increments on each lightning strike (audio listens for thunder). */
  strikes = 0;
  /** Seconds until the next strike. */
  private nextStrike = 1.5;
  private drops: THREE.InstancedMesh;
  private seeds: Float32Array;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);

  constructor() {
    const geo = new THREE.BoxGeometry(0.025, 0.7, 0.025);
    const mat = new THREE.MeshBasicMaterial({ color: 0xb8cce6, transparent: true, opacity: 0.5, depthWrite: false, fog: true });
    this.drops = new THREE.InstancedMesh(geo, mat, RAIN_MAX);
    this.drops.frustumCulled = false;
    this.drops.count = 0;
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.seeds = new Float32Array(RAIN_MAX * 3);
    for (let i = 0; i < this.seeds.length; i++) this.seeds[i] = Math.random();
    this.group.add(this.drops);
  }

  private camY = 30;
  update(kind: WeatherKind, dt: number, time: number, target: THREE.Vector3, camDist: number, paused: boolean, camY = 30) {
    this.camY = camY;
    const goal = TARGETS[kind];
    const k = Math.min(1, dt * 0.6);
    this.overcast += (goal.overcast - this.overcast) * k;
    this.rain += (goal.rain - this.rain) * k;
    this.fog += (goal.fog - this.fog) * k;

    // Lightning: a double flicker every few seconds in a storm.
    this.flash = Math.max(0, this.flash - dt * 3.5);
    if (kind === 'storm' && this.rain > 0.45 && !paused) {
      this.nextStrike -= dt;
      if (this.nextStrike <= 0) {
        this.nextStrike = 3 + Math.random() * 9;
        this.flash = 1;
        this.strikes++;
        setTimeout(() => { this.flash = Math.max(this.flash, 0.7); }, 120);
      }
    }

    const n = Math.round(RAIN_MAX * this.rain);
    this.drops.count = n;
    if (!n) return;
    const R = THREE.MathUtils.clamp(camDist * 0.8, 18, 75);
    const H = THREE.MathUtils.clamp(this.camY * 0.7, 8, 32); // keep streaks below the camera
    const speed = paused ? 0 : 26;
    const windX = 0.18 + this.rain * 0.12;
    this.q.setFromAxisAngle(this.v.set(0, 0, 1), windX * 0.6);
    for (let i = 0; i < n; i++) {
      const a = this.seeds[i * 3], b = this.seeds[i * 3 + 1], c = this.seeds[i * 3 + 2];
      const y = H - ((c * H + time * speed) % H);
      const x = target.x + (a * 2 - 1) * R - (H - y) * windX * 0.6;
      const z = target.z + (b * 2 - 1) * R;
      this.m.compose(this.v.set(x, y, z), this.q, this.s);
      this.drops.setMatrixAt(i, this.m);
    }
    this.drops.instanceMatrix.needsUpdate = true;
    (this.drops.material as THREE.MeshBasicMaterial).opacity = 0.35 + this.rain * 0.25;
  }
}
