import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Orbit/zoom/pan camera with keyboard panning (WASD/arrows), Q/E rotation and
 * smooth follow of a moving target.
 */
const rotKeys = (k: Set<string>) => k.has('q') || k.has('e') || k.has('z') || k.has('x');

export class CameraRig {
  controls: OrbitControls;
  private keys = new Set<string>();
  private followPrev: THREE.Vector3 | null = null;
  private bound: number;
  private fly: { fromT: THREE.Vector3; fromP: THREE.Vector3; toT: THREE.Vector3; toP: THREE.Vector3; t: number; dur: number } | null = null;
  /** Called when the person grabs the camera (used to hand control back from the Director). */
  onUserInput: (() => void) | null = null;

  constructor(public camera: THREE.PerspectiveCamera, dom: HTMLElement, worldSize: number) {
    this.bound = worldSize / 2;
    this.controls = new OrbitControls(camera, dom);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.screenSpacePanning = false;
    c.minDistance = 5;
    c.maxDistance = worldSize * 1.6;
    c.maxPolarAngle = Math.PI * 0.46;
    c.minPolarAngle = 0.15;
    c.zoomToCursor = true;
    c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.reset(worldSize);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    const grab = () => { this.fly = null; this.onUserInput?.(); };
    dom.addEventListener('pointerdown', grab);
    dom.addEventListener('wheel', grab, { passive: true });
  }

  get flying() { return this.fly !== null; }

  /**
   * Glide the camera to look at a point. dist: camera distance (default: a
   * comfortable close-up); angle: optional new orbit angle around the target.
   */
  flyTo(target: THREE.Vector3, dist = 26, angle?: number, dur = 1.6) {
    const c = this.controls;
    const off = new THREE.Vector3().subVectors(this.camera.position, c.target);
    if (angle !== undefined) off.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    const pitch = Math.max(0.45, Math.min(1.05, Math.asin(off.clone().normalize().y)));
    const flat = off.setY(0).normalize();
    const dir = flat.multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch)).normalize();
    const toT = target.clone().setY(Math.max(0, Math.min(2, target.y)));
    this.fly = { fromT: c.target.clone(), fromP: this.camera.position.clone(), toT, toP: toT.clone().add(dir.multiplyScalar(dist)), t: 0, dur };
  }

  set autoOrbit(on: boolean) { this.controls.autoRotate = on; this.controls.autoRotateSpeed = 0.45; }

  reset(worldSize: number) {
    this.bound = worldSize / 2;
    this.controls.maxDistance = worldSize * 1.6;
    this.camera.position.set(worldSize * 0.3, worldSize * 0.33, worldSize * 0.42);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    this.keys.add(e.key.toLowerCase());
  };
  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.key.toLowerCase()); };

  /** follow: world position to track, or null. */
  update(dt: number, follow: THREE.Vector3 | null) {
    const c = this.controls;
    const k = this.keys;
    const dist = this.camera.position.distanceTo(c.target);
    const speed = dist * 0.9 * dt;
    const fwd = new THREE.Vector3().subVectors(c.target, this.camera.position).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    const move = new THREE.Vector3();
    if (k.has('w') || k.has('arrowup')) move.add(fwd);
    if (k.has('s') || k.has('arrowdown')) move.sub(fwd);
    if (k.has('d') || k.has('arrowright')) move.add(right);
    if (k.has('a') || k.has('arrowleft')) move.sub(right);
    if (move.lengthSq() > 0 || rotKeys(k)) { if (this.fly || this.controls.autoRotate) this.onUserInput?.(); this.fly = null; }
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / f.dur);
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      c.target.lerpVectors(f.fromT, f.toT, e);
      this.camera.position.lerpVectors(f.fromP, f.toP, e);
      // Arc up a little mid-flight for long trips.
      this.camera.position.y += Math.sin(e * Math.PI) * Math.min(25, f.fromT.distanceTo(f.toT) * 0.25);
      if (f.t >= 1) this.fly = null;
      c.update();
      return;
    }
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed);
      c.target.add(move); this.camera.position.add(move);
      this.followPrev = null;
    }
    const rot = (k.has('q') ? 1 : 0) - (k.has('e') ? 1 : 0);
    if (rot) {
      const off = new THREE.Vector3().subVectors(this.camera.position, c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot * dt * 1.2);
      this.camera.position.copy(c.target).add(off);
    }
    if (k.has('z') || k.has('x')) {
      const z = k.has('z') ? 1 - dt * 1.5 : 1 + dt * 1.5;
      const off = new THREE.Vector3().subVectors(this.camera.position, c.target).multiplyScalar(z);
      if (off.length() > c.minDistance && off.length() < c.maxDistance) this.camera.position.copy(c.target).add(off);
    }
    if (follow) {
      const goal = follow.clone().setY(follow.y + 0.3);
      if (!this.followPrev) this.followPrev = c.target.clone();
      const delta = goal.sub(c.target).multiplyScalar(Math.min(1, dt * 4));
      c.target.add(delta); this.camera.position.add(delta);
    } else this.followPrev = null;
    // Keep the focus over the island.
    const b = this.bound;
    const clamped = new THREE.Vector3(Math.max(-b, Math.min(b, c.target.x)), Math.max(-1, Math.min(4, c.target.y)), Math.max(-b, Math.min(b, c.target.z)));
    const corr = clamped.sub(c.target);
    c.target.add(corr); this.camera.position.add(corr);
    c.update();
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    this.controls.dispose();
  }
}
