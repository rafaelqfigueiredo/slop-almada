import * as THREE from 'three/webgpu';
import { Fn, float, vec3, sin, mix, smoothstep, time, positionWorld, positionView, normalView } from 'three/tsl';
import { WORLD_BOUNDS } from './world-config.js';
import { WATER_LEVEL } from './terrain.js';

// The Tagus: one lit plane at sea level, rippled by a few crossing waves. The terrain dips below it where the elevation
// data is at sea level.

const WATER_MARGIN = 6000;

const WAVES = [
  { dir: [0.92, 0.39], length: 38, amplitude: 0.16, speed: 0.55 },
  { dir: [-0.41, 0.91], length: 17, amplitude: 0.08, speed: 0.8 },
  { dir: [0.68, -0.73], length: 7.5, amplitude: 0.035, speed: 1.2 },
  { dir: [-0.97, -0.24], length: 3.1, amplitude: 0.014, speed: 1.7 }
];

const rippleHeight = Fn(([p, fade]) => {
  const h = float(0).toVar();
  WAVES.forEach((w, i) => {
    const k = (Math.PI * 2) / w.length;
    const detail = i < 2 ? float(1) : fade;
    h.addAssign(sin(p.x.mul(w.dir[0] * k).add(p.y.mul(w.dir[1] * k)).add(time.mul(w.speed * Math.sqrt(k * 9.8))).add(i * 1.7)).mul(w.amplitude).mul(detail));
  });
  return h;
});

const waterDistance = () => positionView.z.negate();
const detailFadeWithDistance = () => float(1).sub(smoothstep(60.0, 260.0, waterDistance()));

const rippledNormal = Fn(() => {
  const h = float(rippleHeight(positionWorld.xz, detailFadeWithDistance())).toVar();
  const dpdx = positionView.dFdx();
  const dpdy = positionView.dFdy();
  const r1 = dpdy.cross(normalView);
  const r2 = normalView.cross(dpdx);
  const det = dpdx.dot(r1);
  const grad = det.sign().mul(h.dFdx().mul(r1).add(h.dFdy().mul(r2)));
  return det.abs().mul(normalView).sub(grad).normalize();
});

const WATER_DEEP = new THREE.Color(0x0d3a4d);
const WATER_SHALLOW = new THREE.Color(0x3d8a8f);

function createWaterMaterial() {
  const material = new THREE.MeshStandardNodeMaterial({ color: WATER_DEEP, roughness: 0.06, metalness: 0.001 });
  material.normalNode = rippledNormal();
  const facing = normalView.dot(positionView.normalize().negate()).clamp(0, 1);
  const tint = mix(vec3(WATER_SHALLOW.r, WATER_SHALLOW.g, WATER_SHALLOW.b), vec3(WATER_DEEP.r, WATER_DEEP.g, WATER_DEEP.b), smoothstep(0.25, 0.9, facing));
  material.colorNode = tint;
  material.roughnessNode = mix(float(0.05), float(0.22), smoothstep(150.0, 900.0, waterDistance()));
  return material;
}

function buildWater(scene) {
  const width = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + WATER_MARGIN * 2;
  const depth = WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ + WATER_MARGIN * 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), createWaterMaterial());
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) / 2, WATER_LEVEL, (WORLD_BOUNDS.minZ + WORLD_BOUNDS.maxZ) / 2);
  mesh.receiveShadow = true;
  mesh.name = 'Tagus';
  scene.add(mesh);
  return mesh;
}

export { buildWater };
