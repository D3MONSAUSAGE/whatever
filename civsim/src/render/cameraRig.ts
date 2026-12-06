import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Orbit/zoom/pan camera with keyboard panning (WASD/arrows), Q/E rotation and
 * smooth follow of a moving target.
 */
export class CameraRig {
  controls: OrbitControls;
  private keys = new Set<string>();
  private followPrev: THREE.Vector3 | null = null;
  private bound: number;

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
  }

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
