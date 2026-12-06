import * as THREE from 'three';
import { hash2 } from '../sim/core/rng';

interface Key { h: number; top: number; hor: number; sun: number; sunI: number; hemiI: number; ground: number; exposure: number }

/** Sky/light keyframes over a 24h day. */
const KEYS: Key[] = [
  { h: 0, top: 0x070b1f, hor: 0x1a2648, sun: 0x8fa8ff, sunI: 0.45, hemiI: 0.55, ground: 0x1b1f33, exposure: 1.0 },
  { h: 4.8, top: 0x0d1330, hor: 0x2c2f58, sun: 0x8fa8ff, sunI: 0.4, hemiI: 0.55, ground: 0x1b1f33, exposure: 1.0 },
  { h: 6.0, top: 0x5068ab, hor: 0xf4b08a, sun: 0xffa566, sunI: 1.1, hemiI: 0.8, ground: 0x5a4a44, exposure: 1.0 },
  { h: 7.5, top: 0x5c9ee6, hor: 0xffd6a8, sun: 0xffd9a8, sunI: 2.2, hemiI: 1.0, ground: 0x6d6450, exposure: 1.0 },
  { h: 10, top: 0x4fa3f0, hor: 0xc8e6ff, sun: 0xfff3df, sunI: 2.8, hemiI: 1.15, ground: 0x7a7360, exposure: 1.0 },
  { h: 15.5, top: 0x4fa3f0, hor: 0xd2ebff, sun: 0xfff0d6, sunI: 2.7, hemiI: 1.1, ground: 0x7a7360, exposure: 1.0 },
  { h: 17.6, top: 0x5f86cf, hor: 0xffcf9e, sun: 0xffbf80, sunI: 2.0, hemiI: 1.0, ground: 0x6d5a4a, exposure: 1.0 },
  { h: 18.8, top: 0x4a5592, hor: 0xf29a74, sun: 0xff9a66, sunI: 1.0, hemiI: 0.8, ground: 0x4a3a40, exposure: 1.0 },
  { h: 20, top: 0x111633, hor: 0x3a2d5a, sun: 0x8fa8ff, sunI: 0.4, hemiI: 0.55, ground: 0x1b1f33, exposure: 1.0 },
  { h: 24, top: 0x070b1f, hor: 0x1a2648, sun: 0x8fa8ff, sunI: 0.45, hemiI: 0.55, ground: 0x1b1f33, exposure: 1.0 },
];

const ca = new THREE.Color(), cb = new THREE.Color();
function lerpHex(a: number, b: number, t: number, out: THREE.Color) { return out.copy(ca.setHex(a)).lerp(cb.setHex(b), t); }
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Sky {
  group = new THREE.Group();
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  private dome: THREE.Mesh;
  private domeU = { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, ground: { value: new THREE.Color(0x2a3550) } };
  private stars: THREE.Points;
  private clouds: THREE.InstancedMesh;
  private cloudData: { x: number; z: number; y: number; parts: { dx: number; dy: number; dz: number; s: [number, number, number] }[] }[] = [];
  private sunDisc: THREE.Mesh;
  private moonDisc: THREE.Mesh;
  private span: number;
  night = 0;
  private c = new THREE.Color();

  constructor(private worldSize: number) {
    this.span = worldSize;
    // Gradient dome
    const domeMat = new THREE.ShaderMaterial({
      uniforms: this.domeU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 ground; varying vec3 vP;
        void main(){ float h = vP.y; vec3 c = h > 0.0 ? mix(hor, top, pow(clamp(h,0.0,1.0), 0.55)) : mix(hor, ground, clamp(-h*3.0,0.0,1.0));
        gl_FragColor = vec4(c, 1.0); }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), domeMat);
    this.dome.renderOrder = -10;
    this.group.add(this.dome);

    // Stars
    const sp: number[] = [];
    for (let i = 0; i < 900; i++) {
      const u = hash2(i, 1, 99), v = hash2(i, 2, 99);
      const th = u * Math.PI * 2, ph = Math.acos(1 - v * 0.95);
      sp.push(Math.sin(ph) * Math.cos(th) * 450, Math.cos(ph) * 450, Math.sin(ph) * Math.sin(th) * 450);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.group.add(this.stars);

    this.sunDisc = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 8), new THREE.MeshBasicMaterial({ color: 0xfff1c4, fog: false }));
    this.moonDisc = new THREE.Mesh(new THREE.SphereGeometry(9, 16, 8), new THREE.MeshBasicMaterial({ color: 0xdfe6ff, fog: false }));
    this.group.add(this.sunDisc, this.moonDisc);

    // Lights
    this.hemi = new THREE.HemisphereLight(0xbfdcff, 0x6d6450, 1);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(4096, 4096);
    const ext = worldSize * 0.62;
    Object.assign(sh.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: worldSize * 3 });
    sh.bias = -0.0004;
    sh.normalBias = 0.03;
    this.group.add(this.hemi, this.sun, this.sun.target);

    // Voxel clouds
    const nClouds = Math.round(worldSize / 7);
    let parts = 0;
    for (let i = 0; i < nClouds; i++) {
      const k = 4 + Math.floor(hash2(i, 5, 3) * 5);
      const cl = { x: (hash2(i, 1, 3) - 0.5) * this.span * 1.6, z: (hash2(i, 2, 3) - 0.5) * this.span * 1.4, y: 26 + hash2(i, 3, 3) * 9, parts: [] as Sky['cloudData'][0]['parts'] };
      for (let j = 0; j < k; j++) {
        const r = (a: number) => hash2(i * 13 + j, a, 4);
        cl.parts.push({ dx: (r(1) - 0.5) * 4.5, dy: r(2) * 0.9, dz: (r(3) - 0.5) * 2.6, s: [1.6 + r(4) * 2.4, 0.7 + r(5) * 0.8, 1.4 + r(6) * 1.8] });
      }
      parts += k;
      this.cloudData.push(cl);
    }
    this.clouds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.92 }), parts);
    this.clouds.castShadow = true;
    this.clouds.frustumCulled = false;
    this.group.add(this.clouds);
  }

  /** hour: fractional hour of day; time: seconds of real time (cloud drift). */
  update(hour: number, time: number, scene: THREE.Scene, renderer: THREE.WebGLRenderer, camY = 0) {
    let i = 0;
    while (i < KEYS.length - 2 && hour >= KEYS[i + 1].h) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = smooth(0, 1, (hour - a.h) / (b.h - a.h));
    lerpHex(a.top, b.top, t, this.domeU.top.value);
    lerpHex(a.hor, b.hor, t, this.domeU.hor.value);
    this.domeU.ground.value.copy(this.domeU.hor.value).lerp(this.domeU.top.value, 0.55).multiplyScalar(0.92);
    this.sun.color.copy(lerpHex(a.sun, b.sun, t, this.c));
    this.sun.intensity = a.sunI + (b.sunI - a.sunI) * t;
    this.hemi.intensity = a.hemiI + (b.hemiI - a.hemiI) * t;
    this.hemi.color.copy(this.domeU.top.value).lerp(new THREE.Color(0xffffff), 0.45);
    this.hemi.groundColor.copy(lerpHex(a.ground, b.ground, t, this.c));
    renderer.toneMappingExposure = 1.0;

    // Sun path: rises in the east (+x) at 6h, sets in the west at 18h; the moon is opposite.
    const ang = ((hour - 6) / 12) * Math.PI;
    const sunDir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0.35).normalize();
    const day = sunDir.y > 0.02;
    const lightDir = day ? sunDir : sunDir.clone().multiplyScalar(-1);
    if (!day) lightDir.y = Math.max(lightDir.y, 0.35);
    lightDir.normalize();
    const R = this.worldSize * 1.2;
    this.sun.position.copy(lightDir).multiplyScalar(R);
    this.sun.target.position.set(0, 0, 0);
    this.sunDisc.position.copy(sunDir).multiplyScalar(420);
    this.moonDisc.position.copy(sunDir).multiplyScalar(-420);
    this.sunDisc.visible = sunDir.y > -0.1;
    this.moonDisc.visible = sunDir.y < 0.1;
    (this.sunDisc.material as THREE.MeshBasicMaterial).color.copy(this.sun.color).multiplyScalar(1.6);

    this.night = Math.min(1, Math.max(0, hour < 12 ? 1 - smooth(5.2, 6.6, hour) : smooth(18.3, 19.8, hour)));
    (this.stars.material as THREE.PointsMaterial).opacity = this.night * 0.9;
    this.stars.rotation.y = hour * 0.02;

    // Fog matches the horizon for depth.
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(this.domeU.hor.value).lerp(this.domeU.top.value, 0.25);
    // Clouds drift and tint with the sky.
    const cm = this.clouds.material as THREE.MeshStandardMaterial;
    cm.color.setHex(0xffffff).lerp(this.domeU.hor.value, 0.25).multiplyScalar(1 - this.night * 0.6);
    // Fade clouds when looking down from above them so they never hide the town.
    cm.opacity = 0.9 * Math.min(1, Math.max(0.12, (34 - camY) / 14));
    cm.depthWrite = cm.opacity > 0.5;
    const m = new THREE.Matrix4();
    let k = 0;
    const wrap = this.span * 0.9;
    for (const c of this.cloudData) {
      let x = c.x + time * 0.35;
      x = ((x + wrap) % (2 * wrap) + 2 * wrap) % (2 * wrap) - wrap;
      for (const p of c.parts) {
        m.makeScale(p.s[0], p.s[1], p.s[2]).setPosition(x + p.dx, c.y + p.dy, c.z + p.dz);
        this.clouds.setMatrixAt(k++, m);
      }
    }
    this.clouds.instanceMatrix.needsUpdate = true;
  }

  /**
   * Weather on top of the time-of-day look. overcast 0..1 greys the sky and
   * weakens the sun; fog 0..1 pulls the fog in; flash 0..1 is a lightning strike.
   */
  applyWeather(scene: THREE.Scene, overcast: number, fogAmt: number, flash: number) {
    const grey = this.c.setHex(0x7d8794).multiplyScalar(1 - this.night * 0.85);
    this.domeU.top.value.lerp(grey, overcast * 0.85);
    this.domeU.hor.value.lerp(grey, overcast * 0.7);
    if (flash > 0) { this.domeU.top.value.lerp(new THREE.Color(0xdfe6ff), flash * 0.7); this.domeU.hor.value.lerp(new THREE.Color(0xdfe6ff), flash * 0.5); }
    this.sun.intensity *= 1 - overcast * 0.75;
    this.hemi.intensity = this.hemi.intensity * (1 - overcast * 0.2) + flash * 3;
    (this.stars.material as THREE.PointsMaterial).opacity *= 1 - overcast;
    this.sunDisc.visible &&= overcast < 0.6;
    this.moonDisc.visible &&= overcast < 0.6;
    const cm = this.clouds.material as THREE.MeshStandardMaterial;
    cm.color.multiplyScalar(1 - overcast * 0.45);
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(this.domeU.hor.value).lerp(this.domeU.top.value, 0.25);
    if (fogAmt > 0) fog.color.lerp(this.c.setHex(0xb9c2cc).multiplyScalar(1 - this.night * 0.8), fogAmt * 0.8);
    fog.near = 120 + (8 - 120) * fogAmt;
    fog.far = 420 + (60 - 420) * fogAmt;
  }
}
