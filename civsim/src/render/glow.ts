import * as THREE from 'three';

export const nightUniform = { value: 0 };
/** 1 = power on, 0 = blackout (windows, street lights and their glow go dark). */
export const powerUniform = { value: 1 };

export interface GlowInstance { x: number; y: number; z: number; sx: number; sy: number; sz: number; rotY: number; color: number; building: number }

/**
 * Instanced boxes whose emission is driven by the shared night uniform and the
 * per-instance colour. Mode 'window': diffuse is glass, emission = instance colour
 * (black = unlit). Mode 'light': always faintly glowing in its own colour.
 */
export function makeGlowMesh(list: GlowInstance[], mode: 'window' | 'light'): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: mode === 'window' ? 0.2 : 0.5, metalness: mode === 'window' ? 0.3 : 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = nightUniform;
    sh.uniforms.uPower = powerUniform;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform float uPower;')
      .replace('#include <color_fragment>', mode === 'window'
        ? `#include <color_fragment>\nvec3 glowCol = vColor.rgb; diffuseColor.rgb = mix(vec3(0.58, 0.76, 0.86), vec3(0.10, 0.13, 0.2), uNight);`
        : `#include <color_fragment>\nvec3 glowCol = vColor.rgb;`)
      .replace('#include <emissivemap_fragment>', mode === 'window'
        ? `#include <emissivemap_fragment>\ntotalEmissiveRadiance = glowCol * uNight * 2.2 * uPower;`
        : `#include <emissivemap_fragment>\ntotalEmissiveRadiance = glowCol * (0.12 + uNight * 2.6) * mix(0.05, 1.0, uPower);`);
  };
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  mesh.count = list.length;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const c = new THREE.Color();
  list.forEach((g, i) => {
    q.setFromEuler(e.set(0, g.rotY, 0));
    m.compose(p.set(g.x, g.y, g.z), q, s.set(g.sx, g.sy, g.sz));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setHex(mode === 'window' ? 0x000000 : g.color));
  });
  if (!list.length) mesh.setColorAt(0, c.setHex(0));
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = mode === 'window';
  return mesh;
}

/** Additive billboard halos around light sources; fade in at night. */
export function makeHalos(list: GlowInstance[]): THREE.Points {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const pos: number[] = [], col: number[] = [];
  const cc = new THREE.Color();
  for (const l of list) { pos.push(l.x, l.y, l.z); cc.setHex(l.color); col.push(cc.r, cc.g, cc.b); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 1.4, map: new THREE.CanvasTexture(c), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, opacity: 1 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = nightUniform;
    sh.uniforms.uPower = powerUniform;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform float uPower;').replace('#include <opaque_fragment>', 'diffuseColor.a *= uNight * 0.85 * uPower;\n#include <opaque_fragment>');
  };
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = 3;
  return pts;
}
